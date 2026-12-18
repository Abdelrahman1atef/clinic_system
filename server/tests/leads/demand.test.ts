import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { invalidateReads } from '../../src/modules/platform-tenant/platform-tenant.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 028 T100 (FR-060–FR-062, §26 G11–G12): the specialty demand view and the funnel. Counts equal raw counts, the 30-day and
 * total windows differ, qualified and design-partner counts, countries, trend, the score weights 35 / 25 / 20 / 10 / 10 with
 * measured factors scaled to the highest specialty, unrated factors counted as zero and marked, free-text mapping, the funnel
 * steps with conversions, the biggest drop and the filters.
 */
let owner: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let dentistryId: string;
let aId: string;
let bId: string;

const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day);

const sessionFor = async (role: 'platform_owner' | 'platform_viewer') => {
  const session = await platformSignIn(app, await createAdmin({ role }));
  await stepUp(app, session);
  return session;
};
const get = (session: PlatformSessionInfo, path: string) => request(app).get(`${PLATFORM_API}${path}`).set(platformBearer(session.token));
const post = (session: PlatformSessionInfo, path: string, body: object) => request(app).post(`${PLATFORM_API}${path}`).set(platformBearer(session.token)).send(body);

let counter = 0;
const lead = async (over: Record<string, unknown> = {}) => {
  counter += 1;
  return prisma.lead.create({
    data: { source: 'manual', lawful_basis: 'own_request', email: `lead${counter}@example.test`, email_normalized: `lead${counter}@example.test`, country: 'SA', language: 'en', ...over } as never,
  });
};
const ask = (lead_id: string, specialty_id: string | null, over: Record<string, unknown> = {}) =>
  prisma.specialtyRequest.create({ data: { lead_id, specialty_id, ...over } as never });
const demandRow = async (session: PlatformSessionInfo, slug: string, query = '') => {
  const res = await get(session, `/specialty-demand${query}`);
  expect(res.status).toBe(200);
  return { res, row: (res.body.data.specialties as { specialty: { slug: string } }[]).find((r) => r.specialty.slug === slug) as Record<string, any> };
};

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  dentistryId = (await prisma.specialty.findUniqueOrThrow({ where: { slug: 'dentistry' } })).id;
  [owner, viewer] = [await sessionFor('platform_owner'), await sessionFor('platform_viewer')];
});
beforeEach(async () => {
  await prisma.leadEvent.deleteMany({});
  await prisma.specialtyRequest.deleteMany({});
  await prisma.demoRequest.deleteMany({});
  await prisma.lead.deleteMany({});
  await prisma.specialty.deleteMany({ where: { slug: { in: ['demand-a', 'demand-b'] } } });
  aId = (await prisma.specialty.create({ data: { slug: 'demand-a', name: 'Demand A', name_ar: 'أ', status: 'requested', module_keys: [], fit_rating: 5, market_rating: 5, risk_rating: 0 } })).id;
  bId = (await prisma.specialty.create({ data: { slug: 'demand-b', name: 'Demand B', name_ar: 'ب', status: 'requested', module_keys: [] } })).id;
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('specialty demand', () => {
  it('counts distinct leads per specialty and equals the raw counts', async () => {
    const l1 = await lead({ country: 'SA' });
    const l2 = await lead({ country: 'AE' });
    const l3 = await lead({ country: 'SA' });
    await ask(l1.id, aId);
    await ask(l2.id, aId);
    await ask(l3.id, bId);
    await ask(l1.id, bId);
    for (const [slug, id] of [['demand-a', aId], ['demand-b', bId]] as const) {
      const { row } = await demandRow(viewer, slug);
      const raw = await prisma.specialtyRequest.count({ where: { specialty_id: id } });
      expect(row.requests_total).toBe(raw);
    }
    expect((await demandRow(owner, 'demand-a')).row.countries.sort()).toEqual(['AE', 'SA']);
  });

  it('separates the last 30 days from the total and reports the trend against the 30 days before', async () => {
    const recent = await lead();
    const mid = await lead();
    const old = await lead();
    await ask(recent.id, aId, { created_at: ago(5) });
    await ask(mid.id, aId, { created_at: ago(40) });
    await ask(old.id, aId, { created_at: ago(200) });
    const { row } = await demandRow(owner, 'demand-a');
    expect(row.requests_30d).toBe(1);
    expect(row.requests_total).toBe(3);
    expect(row.trend).toEqual({ last_30: 1, previous_30: 1, direction: 'flat' });

    const another = await lead();
    await ask(another.id, aId, { created_at: ago(2) });
    expect((await demandRow(owner, 'demand-a')).row.trend.direction).toBe('up');
  });

  it('counts qualified leads (qualified or later) and design-partner offers', async () => {
    const a = await lead({ status: 'qualified' });
    const b = await lead({ status: 'won' });
    const c = await lead({ status: 'new' });
    await ask(a.id, aId, { design_partner_interest: true });
    await ask(b.id, aId);
    await ask(c.id, aId, { design_partner_interest: true });
    const { row } = await demandRow(owner, 'demand-a');
    expect(row.qualified).toBe(2);
    expect(row.design_partners).toBe(2);
  });

  it('scores with the 35 / 25 / 20 / 10 / 10 weights, measured factors scaled to the highest specialty', async () => {
    const q1 = await lead({ status: 'qualified' });
    const q2 = await lead({ status: 'qualified' });
    const n1 = await lead({ status: 'qualified' });
    await ask(q1.id, aId, { design_partner_interest: true });
    await ask(q2.id, aId, { design_partner_interest: true });
    await ask(n1.id, bId, { design_partner_interest: true });
    const a = (await demandRow(owner, 'demand-a')).row;
    const b = (await demandRow(owner, 'demand-b')).row;
    // A: qualified 2/2 -> 35, fit 5/5 -> 25, partners 2/2 -> 20, market 5/5 -> 10, risk 0 (lowest) -> 10 = 100.
    expect(a.score).toBe(100);
    expect(a.unrated).toEqual([]);
    // B: qualified 1/2 -> 17.5, partners 1/2 -> 10, no ratings -> 0 = 27.5.
    expect(b.score).toBe(27.5);
    expect(b.unrated.sort()).toEqual(['fit', 'market', 'risk']);
  });

  it('mapping a free-text request moves the count to the chosen specialty', async () => {
    const l = await lead({ status: 'qualified' });
    const free = await ask(l.id, null, { free_text: 'Pediatric ENT' });
    const before = await get(owner, '/specialty-demand');
    expect(before.body.data.free_text_requests.map((r: { id: string }) => r.id)).toContain(free.id);
    expect((await demandRow(owner, 'demand-b')).row).toBeUndefined();

    const mapped = await post(owner, `/specialty-requests/${free.id}/map`, { specialty_id: bId });
    expect(mapped.status).toBe(200);
    const after = await get(owner, '/specialty-demand');
    expect(after.body.data.free_text_requests.map((r: { id: string }) => r.id)).not.toContain(free.id);
    expect((await demandRow(owner, 'demand-b')).row.requests_total).toBe(1);
    expect((await demandRow(owner, 'demand-b')).row.qualified).toBe(1);

    expect((await post(owner, `/specialty-requests/${free.id}/map`, { specialty_id: bId })).status).toBe(409);
    const another = await ask(l.id, null, { free_text: 'Another one' });
    expect((await post(owner, `/specialty-requests/${another.id}/map`, { specialty_id: '00000000-0000-4000-8000-00000000dead' })).status).toBe(404);
  });

  it('mapping onto a specialty the lead already asked for merges the two requests', async () => {
    const l = await lead();
    await ask(l.id, bId);
    const free = await ask(l.id, null, { free_text: 'same thing' });
    const mapped = await post(owner, `/specialty-requests/${free.id}/map`, { specialty_id: bId });
    expect(mapped.status).toBe(200);
    expect(await prisma.specialtyRequest.count({ where: { lead_id: l.id } })).toBe(1);
    expect((await demandRow(owner, 'demand-b')).row.requests_total).toBe(1);
  });

  it('filters by country and by period, and every role with demand:read can read', async () => {
    const sa = await lead({ country: 'SA' });
    const ae = await lead({ country: 'AE' });
    await ask(sa.id, aId);
    await ask(ae.id, aId, { created_at: ago(100) });
    expect((await demandRow(viewer, 'demand-a', '?country=AE')).row.requests_total).toBe(1);
    const from = ago(30).toISOString();
    expect((await demandRow(viewer, 'demand-a', `?from=${encodeURIComponent(from)}`)).row.requests_total).toBe(1);
    expect((await get(viewer, '/specialty-demand?from=not-a-date')).status).toBe(422);
  });

  it('does not count a lead that was merged into another', async () => {
    const survivor = await lead();
    const loser = await lead({ merged_into_id: survivor.id });
    await ask(survivor.id, aId);
    await ask(loser.id, aId);
    expect((await demandRow(owner, 'demand-a')).row.requests_total).toBe(1);
  });

  it('opens the leads behind a row through the lead list filter', async () => {
    const asked = await lead();
    const stated = await lead({ specialty_id: aId });
    await lead();
    await ask(asked.id, aId);
    const res = await get(owner, `/leads?specialty=${aId}`);
    expect(res.status).toBe(200);
    expect((res.body.data.items as { id: string }[]).map((r) => r.id).sort()).toEqual([asked.id, stated.id].sort());
  });

  it('keeps dentistry out of the list when nobody asked for it', async () => {
    const { res } = await demandRow(owner, 'demand-a');
    expect((res.body.data.specialties as { specialty: { id: string } }[]).some((r) => r.specialty.id === dentistryId)).toBe(false);
  });
});

describe('funnel', () => {
  const status = (lead_id: string, to: string) => prisma.leadEvent.create({ data: { lead_id, kind: 'status', payload: { to } } });
  const steps = (body: { data: { steps: { key: string; count: number; conversion: number | null }[] } }) =>
    Object.fromEntries(body.data.steps.map((s) => [s.key, s]));

  it('counts the leads that reached each status, from their history as well as their current status', async () => {
    const a = await lead();
    const b = await lead({ status: 'contacted' });
    const c = await lead({ status: 'lost' });
    await status(c.id, 'contacted');
    await status(c.id, 'qualified');
    const d = await lead({ status: 'won' });
    void a; void b; void d;
    const res = await get(owner, '/funnel');
    expect(res.status).toBe(200);
    const s = steps(res.body);
    expect(s.new.count).toBe(4);
    expect(s.contacted.count).toBe(3);
    expect(s.qualified.count).toBe(2);
    expect(s.demo_scheduled.count).toBe(1);
    expect(s.won.count).toBe(1);
    expect(s.contacted.conversion).toBeCloseTo(0.75, 2);
    expect(s.qualified.conversion).toBeCloseTo(2 / 3, 2);
    expect(s.new.conversion).toBeNull();
  });

  it('names the step with the biggest drop', async () => {
    for (let i = 0; i < 2; i += 1) await lead({ status: 'new' });
    for (let i = 0; i < 8; i += 1) await lead({ status: 'contacted' });
    await lead({ status: 'qualified' });
    const res = await get(owner, '/funnel');
    expect(res.body.data.biggest_drop).toMatchObject({ from: 'contacted', to: 'qualified' });
  });

  it('counts the clinic milestones of converted leads', async () => {
    const org = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Converted clinic', slug: 'converted-clinic' } as never });
    await prisma.organizationStatusChange.create({ data: { organization_id: org.id, to_status: 'trialing', reason: 'test' } });
    await prisma.organizationStatusChange.create({ data: { organization_id: org.id, from_status: 'trialing', to_status: 'active', reason: 'test' } });
    await lead({ status: 'won', organization_id: org.id });
    await lead({ status: 'trial' });
    const s = steps((await get(owner, '/funnel')).body as never);
    expect(s.trial_started.count).toBe(1);
    expect(s.activated.count).toBe(1);
    expect(s.first_appointment.count).toBe(0);
  });

  it('filters by country, source, language, specialty, campaign and period', async () => {
    await lead({ country: 'SA', source: 'trial', language: 'ar', specialty_id: aId, utm: { campaign: 'spring' } });
    await lead({ country: 'AE', source: 'manual', language: 'en', specialty_id: bId, utm: { campaign: 'summer' } });
    await lead({ country: 'SA', source: 'manual', language: 'en', created_at: ago(200) });
    const count = async (query: string) => steps((await get(viewer, `/funnel${query}`)).body as never).new.count;
    expect(await count('')).toBe(2);
    expect(await count(`?from=${encodeURIComponent(ago(365).toISOString())}`)).toBe(3);
    expect(await count('?country=SA')).toBe(1);
    expect(await count('?source=trial')).toBe(1);
    expect(await count('?language=ar')).toBe(1);
    expect(await count(`?specialty=${aId}`)).toBe(1);
    expect(await count('?campaign=summer')).toBe(1);
    expect(await count(`?from=${encodeURIComponent(ago(30).toISOString())}`)).toBe(2);
    expect((await get(viewer, '/funnel?source=nonsense')).status).toBe(422);
  });

  it('answers an empty funnel without dividing by zero', async () => {
    const res = await get(owner, '/funnel');
    expect(res.status).toBe(200);
    expect(res.body.data.biggest_drop).toBeNull();
    expect(res.body.data.steps.every((s: { count: number }) => s.count === 0)).toBe(true);
  });
});

describe('overview lead tiles', () => {
  it('counts new leads this week and leads due for anonymisation', async () => {
    await lead();
    await lead({ created_at: ago(30) });
    await lead({ last_activity_at: ago(715), created_at: ago(720) });
    await invalidateReads();
    const res = await get(viewer, '/overview');
    expect(res.status).toBe(200);
    expect(res.body.data.leads.new_7d).toBe(1);
    expect(res.body.data.leads.due_anonymisation).toBe(1);
  });
});
