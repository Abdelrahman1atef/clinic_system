import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { provisionRoles, loginAs, bearer, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, type PlatformSessionInfo } from '../setup/platform';

/**
 * 028 T103 (FR-063, FR-064, §25 P55-P56): announcements - the console CRUD and end with the window rules, audience matching
 * (all / plan / specialty / organisation), the role audience, bell items in the reader's language, dismissal (only a
 * dismissible, matching announcement), critical ones in `GET /auth/status`, and a clinic outside the audience seeing nothing.
 */
const hour = 3_600_000;
const iso = (offsetHours: number) => new Date(Date.now() + offsetHours * hour).toISOString();

let support: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let a: SeededContext;
let b: SeededContext;
let ownerA: string;
let receptionA: string;
let ownerB: string;
let planId: string;
let otherPlanId: string;
let specialtyId: string;

const seedOrg = async (slug: string, planFor?: string): Promise<{ ctx: SeededContext; ownerEmail: string; staffEmail: string }> => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Org ${slug}`, email: `${slug}@announce.test`, phone: '+966500000001', ...(planFor ? { plan_id: planFor } : {}) } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const hash = await bcrypt.hash(ADMIN_PASSWORD, 4);
  const make = (email: string, roleId: string) =>
    prisma.user.create({ data: { organization_id: organization.id, branch_id: branch.id, email, password_hash: hash, first_name: 'Staff', last_name: 'User', user_roles: { create: [{ role_id: roleId }] } } });
  const owner = await make(`owner@${slug}.test`, roles.owner);
  await make(`staff@${slug}.test`, roles.receptionist);
  return { ctx: { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: owner.id, roles }, ownerEmail: `owner@${slug}.test`, staffEmail: `staff@${slug}.test` };
};

const sessionFor = async (role: 'platform_support' | 'platform_viewer') => platformSignIn(app, await createAdmin({ role }));
const console_ = (method: 'get' | 'post' | 'patch', session: PlatformSessionInfo, path: string, body?: object) => {
  const r = request(app)[method](`${PLATFORM_API}${path}`).set(platformBearer(session.token));
  return body ? r.send(body) : r;
};
const base = {
  title: 'Maintenance tonight', title_ar: 'صيانة الليلة', body: 'The system is read-only from 02:00.', body_ar: 'يكون النظام للقراءة فقط من 02:00.',
  severity: 'warning', audience: { all: true }, roles: 'everyone', starts_at: iso(-1), ends_at: iso(5), dismissible: true,
};
const create = (over: Record<string, unknown> = {}) => console_('post', support, '/announcements', { ...base, ...over });
const bell = (token: string, lang = 'en') => request(app).get('/api/v1/users/me/alerts').set(bearer(token)).set('Accept-Language', lang);
const announcements = (res: { body: { data: { items: { kind: string }[] } } }) => res.body.data.items.filter((i) => i.kind === 'announcement') as Record<string, any>[];

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  [support, viewer] = [await sessionFor('platform_support'), await sessionFor('platform_viewer')];
  planId = (await prisma.plan.create({ data: { code: 'ann-plan', name: 'Ann plan', name_ar: 'خطة', module_keys: [], limits: {} } as never })).id;
  otherPlanId = (await prisma.plan.create({ data: { code: 'ann-other', name: 'Other plan', name_ar: 'أخرى', module_keys: [], limits: {} } as never })).id;
  specialtyId = (await prisma.specialty.create({ data: { slug: 'ann-spec', name: 'Ann spec', name_ar: 'تخصص', status: 'available', module_keys: [] } })).id;
  const oa = await seedOrg('a', planId);
  const ob = await seedOrg('b', otherPlanId);
  [a, b] = [oa.ctx, ob.ctx];
  await prisma.organizationSpecialty.create({ data: { organization_id: a.organizationId, specialty_id: specialtyId, is_primary: false } });
  [ownerA, receptionA, ownerB] = [await loginAs(app, oa.ownerEmail, ADMIN_PASSWORD), await loginAs(app, oa.staffEmail, ADMIN_PASSWORD), await loginAs(app, ob.ownerEmail, ADMIN_PASSWORD)];
});
beforeEach(async () => {
  await prisma.announcementDismissal.deleteMany({});
  await prisma.announcement.deleteMany({});
  await request(app).get('/health');
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('the console', () => {
  it('creates, lists, edits and ends an announcement', async () => {
    const made = await create();
    expect(made.status).toBe(201);
    const id = made.body.data.id as string;
    expect(made.body.data.state).toBe('live');

    const list = await console_('get', support, '/announcements');
    expect(list.status).toBe(200);
    expect((list.body.data as { id: string }[]).map((x) => x.id)).toContain(id);

    const edited = await console_('patch', support, `/announcements/${id}`, { title: 'Changed', ends_at: iso(8) });
    expect(edited.status).toBe(200);
    expect(edited.body.data.title).toBe('Changed');

    const ended = await console_('post', support, `/announcements/${id}/end`);
    expect(ended.status).toBe(200);
    expect(ended.body.data.state).toBe('ended');
    expect((await console_('patch', support, `/announcements/${id}`, { title: 'Late' })).status).toBe(409);

    const active = await console_('get', support, '/announcements?active=true');
    expect((active.body.data as { id: string }[]).map((x) => x.id)).not.toContain(id);
  });

  it('reports scheduled, live and ended states', async () => {
    const scheduled = await create({ starts_at: iso(2), ends_at: iso(4) });
    expect(scheduled.body.data.state).toBe('scheduled');
    await prisma.announcement.create({ data: { title: 'Old', title_ar: 'قديم', body: 'x', body_ar: 'x', severity: 'info', audience: { all: true }, starts_at: new Date(Date.now() - 5 * hour), ends_at: new Date(Date.now() - hour), created_by: support.admin.id } as never });
    const list = (await console_('get', support, '/announcements')).body.data as { state: string }[];
    expect(list.map((x) => x.state).sort()).toEqual(['ended', 'scheduled']);
  });

  it('refuses a window that has already ended or ends before it starts, and an empty audience or missing language', async () => {
    expect((await create({ ends_at: iso(-0.5) })).status).toBe(422);
    const bad = await create({ starts_at: iso(3), ends_at: iso(2) });
    expect(bad.status).toBe(422);
    expect((await create({ audience: { all: false, plan_ids: [], specialty_ids: [], organization_ids: [] } })).status).toBe(422);
    expect((await create({ title_ar: '' })).status).toBe(422);
    expect((await create({ body: '' })).status).toBe(422);
    expect((await create({ severity: 'urgent' })).status).toBe(422);
    expect((await create({ audience: { plan_ids: ['00000000-0000-4000-8000-00000000dead'] } })).status).toBe(422);
  });

  it('is for announcements:write holders only (a viewer is refused)', async () => {
    expect((await console_('get', viewer, '/announcements')).status).toBe(403);
    const res = await request(app).post(`${PLATFORM_API}/announcements`).set(platformBearer(viewer.token)).send(base);
    expect(res.status).toBe(403);
  });
});

describe('audience', () => {
  it('shows an all-clinics announcement in every clinic', async () => {
    await create();
    expect(announcements(await bell(ownerA))).toHaveLength(1);
    expect(announcements(await bell(ownerB))).toHaveLength(1);
  });

  it('matches by plan, by specialty and by organisation, and a clinic outside the audience sees nothing', async () => {
    await create({ title: 'Plan only', audience: { plan_ids: [planId] } });
    await create({ title: 'Specialty only', audience: { specialty_ids: [specialtyId] } });
    await create({ title: 'Org B only', audience: { organization_ids: [b.organizationId] } });
    const forA = announcements(await bell(ownerA)).map((x) => x.title).sort();
    const forB = announcements(await bell(ownerB)).map((x) => x.title).sort();
    expect(forA).toEqual(['Plan only', 'Specialty only']);
    expect(forB).toEqual(['Org B only']);
  });

  it('shows a clinic an announcement from the moment it joins the audience (plan change)', async () => {
    await create({ audience: { plan_ids: [planId] } });
    expect(announcements(await bell(ownerB))).toHaveLength(0);
    await prisma.organization.update({ where: { id: b.organizationId }, data: { plan_id: planId } });
    const { bustAnnouncements } = await import('../../src/modules/announcement/announcement.service');
    await bustAnnouncements();
    expect(announcements(await bell(ownerB))).toHaveLength(1);
    await prisma.organization.update({ where: { id: b.organizationId }, data: { plan_id: otherPlanId } });
    await bustAnnouncements();
  });

  it('shows nothing before the window starts or after it ends', async () => {
    await create({ starts_at: iso(2), ends_at: iso(4) });
    await prisma.announcement.create({ data: { title: 'Old', title_ar: 'قديم', body: 'x', body_ar: 'x', severity: 'info', audience: { all: true }, starts_at: new Date(Date.now() - 5 * hour), ends_at: new Date(Date.now() - hour), created_by: support.admin.id } as never });
    expect(announcements(await bell(ownerA))).toHaveLength(0);
  });

  it('an announcement for owners and admins is not shown to other roles', async () => {
    await create({ roles: 'owners_admins' });
    expect(announcements(await bell(ownerA))).toHaveLength(1);
    expect(announcements(await bell(receptionA))).toHaveLength(0);
    await create({ title: 'Everyone', roles: 'everyone' });
    expect(announcements(await bell(receptionA)).map((x) => x.title)).toEqual(['Everyone']);
  });
});

describe('the bell', () => {
  it('writes the item in the reader language with severity, id and dismissible', async () => {
    const made = await create({ severity: 'critical' });
    const en = announcements(await bell(ownerA, 'en'))[0] as Record<string, any>;
    const ar = announcements(await bell(ownerA, 'ar'))[0] as Record<string, any>;
    expect(en).toMatchObject({ id: made.body.data.id, severity: 'danger', title: 'Maintenance tonight', body: 'The system is read-only from 02:00.', dismissible: true });
    expect(ar).toMatchObject({ title: 'صيانة الليلة', body: 'يكون النظام للقراءة فقط من 02:00.' });
  });

  it('maps info and warning severities and lists the most urgent first', async () => {
    await create({ title: 'Info', severity: 'info' });
    await create({ title: 'Critical', severity: 'critical' });
    const items = announcements(await bell(ownerA));
    expect(items.map((x) => [x.title, x.severity])).toEqual([['Critical', 'danger'], ['Info', 'info']]);
  });
});

describe('dismissal', () => {
  const dismiss = (token: string, id: string) => request(app).post(`/api/v1/announcements/${id}/dismiss`).set(bearer(token));

  it('hides a dismissed announcement from that user only', async () => {
    const id = (await create()).body.data.id as string;
    expect((await dismiss(ownerA, id)).status).toBe(204);
    expect(announcements(await bell(ownerA))).toHaveLength(0);
    expect(announcements(await bell(receptionA))).toHaveLength(1);
    expect((await dismiss(ownerA, id)).status).toBe(204);
  });

  it('refuses to dismiss one that is not dismissible, one outside the audience, and an unknown id', async () => {
    const fixed = (await create({ dismissible: false })).body.data.id as string;
    expect((await dismiss(ownerA, fixed)).status).toBe(409);
    const forB = (await create({ audience: { organization_ids: [b.organizationId] } })).body.data.id as string;
    expect((await dismiss(ownerA, forB)).status).toBe(404);
    expect((await dismiss(ownerA, '00000000-0000-4000-8000-00000000dead')).status).toBe(404);
    expect((await request(app).post(`/api/v1/announcements/${fixed}/dismiss`)).status).toBe(401);
  });
});

describe('GET /auth/status', () => {
  const status = (token: string, lang = 'en') => request(app).get('/api/v1/auth/status').set(bearer(token)).set('Accept-Language', lang);

  it('carries critical active announcements only, in the reader language', async () => {
    await create({ title: 'Just info', severity: 'info' });
    const critical = await create({ severity: 'critical', dismissible: false });
    const en = await status(ownerA);
    expect(en.status).toBe(200);
    expect(en.body.data.announcements).toEqual([{ id: critical.body.data.id, title: 'Maintenance tonight', body: 'The system is read-only from 02:00.', ends_at: critical.body.data.ends_at }]);
    expect((await status(ownerA, 'ar')).body.data.announcements[0].title).toBe('صيانة الليلة');
  });

  it('is empty when the clinic is outside the audience, the role does not match, or the notice was dismissed', async () => {
    await create({ severity: 'critical', audience: { organization_ids: [b.organizationId] } });
    expect((await status(ownerA)).body.data.announcements).toEqual([]);
    expect((await status(ownerB)).body.data.announcements).toHaveLength(1);

    await create({ title: 'Owners', severity: 'critical', roles: 'owners_admins', audience: { organization_ids: [a.organizationId] } });
    expect((await status(receptionA)).body.data.announcements).toEqual([]);
    expect((await status(ownerA)).body.data.announcements).toHaveLength(1);

    const dismissible = (await create({ title: 'Dismissible', severity: 'critical', audience: { organization_ids: [a.organizationId] } })).body.data.id as string;
    expect((await status(ownerA)).body.data.announcements).toHaveLength(2);
    await request(app).post(`/api/v1/announcements/${dismissible}/dismiss`).set(bearer(ownerA));
    expect((await status(ownerA)).body.data.announcements).toHaveLength(1);
  });
});
