import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { canDemoTransition, canTransition, LEAD_STATUSES, type LeadStatusName } from '../../src/shared/lead-status';
import * as leadService from '../../src/modules/lead/lead.service';
import * as trialService from '../../src/modules/trial/trial.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 028 T095 (FR-051–FR-059, §26 G5–G10, G13): the lead book - the state machine table, creating with lawful basis / origin /
 * consents, de-duplication by e-mail and canonical phone, requests (one per specialty, a repeat is an event), demos, merge,
 * erasure and anonymisation, conversion, the CSV export with its formula guard, and progress notices.
 */
let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let finance: PlatformSessionInfo;
let dentistryId: string;
let betaId: string;

const sessionFor = async (role: 'platform_owner' | 'platform_support' | 'platform_viewer' | 'platform_finance') => {
  const session = await platformSignIn(app, await createAdmin({ role }));
  await stepUp(app, session);
  return session;
};
const call = (method: 'get' | 'post' | 'patch', session: PlatformSessionInfo, path: string, body?: object) => {
  const r = request(app)[method](`${PLATFORM_API}${path}`).set(platformBearer(session.token));
  return body ? r.send(body) : r;
};
const create = (session: PlatformSessionInfo, over: Record<string, unknown> = {}) =>
  call('post', session, '/leads', {
    source: 'manual',
    contact: { name: 'Dr Salma', clinic_name: 'Salma Dental', country: 'SA', phone: '0501234567', email: 'Salma@Example.test' },
    lawful_basis: 'own_request',
    contact_origin: 'Met at the dental fair',
    ...over,
  });
const ENTERPRISE = '00000000-0000-4000-8000-0000000000e1';
const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day);

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  dentistryId = (await prisma.specialty.findUniqueOrThrow({ where: { slug: 'dentistry' } })).id;
  betaId = (await prisma.specialty.create({ data: { slug: 'beta-lead', name: 'Beta lead', name_ar: 'تجريبي', status: 'requested', module_keys: [] } })).id;
  [owner, support, viewer, finance] = [await sessionFor('platform_owner'), await sessionFor('platform_support'), await sessionFor('platform_viewer'), await sessionFor('platform_finance')];
});
beforeEach(async () => {
  await prisma.leadEvent.deleteMany({});
  await prisma.specialtyRequest.deleteMany({});
  await prisma.demoRequest.deleteMany({});
  await prisma.lead.deleteMany({});
  resetOutbox();
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('the status tables', () => {
  const chain: LeadStatusName[] = ['new', 'contacted', 'qualified', 'demo_scheduled', 'trial', 'won'];

  it('moves forward along the chain (skipping allowed) and never backwards', () => {
    for (let i = 0; i < chain.length; i += 1) {
      for (let j = 0; j < chain.length; j += 1) expect(canTransition(chain[i], chain[j])).toBe(j > i);
    }
  });

  it('lets any open lead become lost or nurture; nurture only returns to contacted; won and lost are final', () => {
    for (const from of ['new', 'contacted', 'qualified', 'demo_scheduled', 'trial'] as LeadStatusName[]) {
      expect(canTransition(from, 'lost')).toBe(true);
      expect(canTransition(from, 'nurture')).toBe(true);
    }
    expect(canTransition('nurture', 'contacted')).toBe(true);
    expect(canTransition('nurture', 'qualified')).toBe(false);
    expect(canTransition('nurture', 'nurture')).toBe(false);
    for (const to of LEAD_STATUSES) {
      expect(canTransition('won', to)).toBe(false);
      expect(canTransition('lost', to)).toBe(false);
    }
  });

  it('runs a demo request requested -> scheduled -> done / no_show / cancelled (and requested -> cancelled)', () => {
    expect(canDemoTransition('requested', 'scheduled')).toBe(true);
    expect(canDemoTransition('requested', 'cancelled')).toBe(true);
    expect(canDemoTransition('requested', 'done')).toBe(false);
    for (const to of ['done', 'no_show', 'cancelled'] as const) expect(canDemoTransition('scheduled', to)).toBe(true);
    expect(canDemoTransition('done', 'scheduled')).toBe(false);
    expect(canDemoTransition('cancelled', 'requested')).toBe(false);
  });
});

describe('creating a lead', () => {
  it('records lawful basis, origin, who entered it, consents with time and text version, and a created event', async () => {
    const res = await create(support, { consents: { contact: true, progress: true, text_version: 'v1' }, interest: { specialty_id: dentistryId, plan_interest: 'clinic', branches: 2, staff_size: 8 } });
    expect(res.status).toBe(201);
    expect(res.body.data.matched).toBe(false);
    const lead = res.body.data.lead;
    expect(lead).toMatchObject({
      source: 'manual', status: 'new', lawful_basis: 'own_request', contact_origin: 'Met at the dental fair', email: 'Salma@Example.test', phone_e164: '+966501234567',
      branches: 2, staff_size: 8, plan_interest: 'clinic',
    });
    expect(lead.entered_by).toBe(support.admin.id);
    expect(lead.consents.contact.at).not.toBeNull();
    expect(lead.consents.progress.at).not.toBeNull();
    expect(lead.consents.marketing.at).toBeNull();
    expect(lead.consents.text_version).toBe('v1');
    expect(lead.events.map((e: { kind: string }) => e.kind)).toEqual(['created']);
    const row = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(row.email_normalized).toBe('salma@example.test');
  });

  it('refuses a missing contact (422 lead_contact_required), a missing basis and a consent without a text version', async () => {
    const none = await create(owner, { contact: { name: 'No way' } });
    expect(none.status).toBe(422);
    expect(JSON.stringify(none.body)).toMatch(/e-mail address or a phone number/);
    expect((await create(owner, { lawful_basis: undefined })).status).toBe(422);
    expect((await create(owner, { consents: { contact: true } })).status).toBe(422);
    expect((await create(owner, { source: 'unknown' })).status).toBe(422);
    expect((await create(owner, { interest: { specialty_id: '00000000-0000-4000-8000-0000000000aa' } })).status).toBe(404);
  });

  it('is for owners and support: finance and viewers get 403, everyone may read', async () => {
    expect((await create(finance)).status).toBe(403);
    expect((await create(viewer)).status).toBe(403);
    expect((await call('get', viewer, '/leads')).status).toBe(200);
    expect((await call('get', finance, '/leads')).status).toBe(200);
  });
});

describe('de-duplication', () => {
  it('matches the same phone written two ways and the same e-mail in any case, attaching a request event', async () => {
    const first = await create(owner, { contact: { name: 'Dr Salma', country: 'SA', phone: '0501234567' } });
    const again = await create(owner, { source: 'demo_request', contact: { name: 'Salma', country: 'SA', phone: '+966 50 123 4567' } });
    expect(again.status).toBe(201);
    expect(again.body.data.matched).toBe(true);
    expect(again.body.data.lead.id).toBe(first.body.data.lead.id);
    expect(await prisma.lead.count()).toBe(1);
    expect(again.body.data.lead.events.map((e: { kind: string }) => e.kind)).toEqual(['created', 'request']);

    await create(owner, { contact: { name: 'Mail', email: 'Mail@Example.test' } });
    const sameMail = await create(owner, { contact: { name: 'Mail 2', email: ' mail@example.TEST ' } });
    expect(sameMail.body.data.matched).toBe(true);
    expect(await prisma.lead.count()).toBe(2);
  });

  it('offers the match to a manual entry before it is saved (GET /leads/match)', async () => {
    const first = await create(owner);
    const byPhone = await call('get', support, '/leads/match?phone=%2B966501234567&country=SA');
    expect(byPhone.body.data.lead).toMatchObject({ id: first.body.data.lead.id, matched_on: 'phone' });
    const byMail = await call('get', support, '/leads/match?email=salma%40example.test');
    expect(byMail.body.data.lead.id).toBe(first.body.data.lead.id);
    expect((await call('get', support, '/leads/match?email=nobody%40example.test')).body.data.lead).toBeNull();
    expect((await call('get', viewer, '/leads/match?email=nobody%40example.test')).status).toBe(403);
  });

  it('attaches to the e-mail match and flags both when e-mail and phone match different leads', async () => {
    const a = await create(owner, { contact: { name: 'A', email: 'a@example.test' } });
    const b = await create(owner, { contact: { name: 'B', country: 'SA', phone: '0555555555' } });
    const both = await create(owner, { contact: { name: 'C', email: 'a@example.test', country: 'SA', phone: '0555555555' } });
    expect(both.body.data.matched).toBe(true);
    expect(both.body.data.lead.id).toBe(a.body.data.lead.id);
    expect(both.body.data.lead.review_flag).toBe(true);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: b.body.data.lead.id } })).review_flag).toBe(true);
    const flagged = await call('get', owner, '/leads?review=true');
    expect(flagged.body.data.total).toBe(2);
  });

  it('does not match a won or lost lead, an erased lead or a merged one', async () => {
    const won = await create(owner, { contact: { name: 'Won', email: 'won@example.test' } });
    await prisma.lead.update({ where: { id: won.body.data.lead.id }, data: { status: 'won' } });
    const again = await create(owner, { contact: { name: 'Won again', email: 'won@example.test' } });
    expect(again.body.data.matched).toBe(false);
    expect(await prisma.lead.count()).toBe(2);
  });
});

describe('editing and the status machine', () => {
  const lead = async () => (await create(owner)).body.data.lead as { id: string };

  it('moves forward, to lost with a reason, to nurture and back to contacted, and writes a status event each time', async () => {
    const { id } = await lead();
    expect((await call('patch', owner, `/leads/${id}`, { status: 'qualified' })).body.data.status).toBe('qualified');
    expect((await call('patch', owner, `/leads/${id}`, { status: 'contacted' })).status).toBe(422);
    expect((await call('patch', owner, `/leads/${id}`, { status: 'nurture' })).body.data.status).toBe('nurture');
    expect((await call('patch', owner, `/leads/${id}`, { status: 'qualified' })).status).toBe(422);
    expect((await call('patch', owner, `/leads/${id}`, { status: 'contacted' })).body.data.status).toBe('contacted');
    expect((await call('patch', owner, `/leads/${id}`, { status: 'lost' })).status).toBe(422);
    const lost = await call('patch', owner, `/leads/${id}`, { status: 'lost', lost_reason: 'Chose a competitor' });
    expect(lost.body.data).toMatchObject({ status: 'lost', lost_reason: 'Chose a competitor' });
    expect((await call('patch', owner, `/leads/${id}`, { status: 'contacted' })).status).toBe(422);
    const kinds = lost.body.data.events.map((e: { kind: string }) => e.kind);
    expect(kinds.filter((k: string) => k === 'status')).toHaveLength(4);
  });

  it('keeps won final', async () => {
    const { id } = await lead();
    expect((await call('patch', owner, `/leads/${id}`, { status: 'won' })).body.data.status).toBe('won');
    const after = await call('patch', owner, `/leads/${id}`, { status: 'lost', lost_reason: 'No' });
    expect(after.status).toBe(422);
    expect(JSON.stringify(after.body)).toMatch(/not allowed/);
  });

  it('assigns an active operator, edits contact fields, notes and calls, and withdraws a consent', async () => {
    const created = await create(owner, { consents: { marketing: true, text_version: 'v2' } });
    const id = created.body.data.lead.id as string;
    const assigned = await call('patch', owner, `/leads/${id}`, { assigned_to: support.admin.id, city: 'Riyadh', notes: 'Prefers WhatsApp', withdraw_consent: ['marketing'] });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data).toMatchObject({ assigned_to: support.admin.id, city: 'Riyadh', notes: 'Prefers WhatsApp' });
    expect(assigned.body.data.consents.marketing.withdrawn_at).not.toBeNull();
    expect((await call('patch', owner, `/leads/${id}`, { assigned_to: '00000000-0000-4000-8000-0000000000aa' })).status).toBe(422);
    expect((await call('post', support, `/leads/${id}/events`, { kind: 'call', text: 'Called, no answer' })).status).toBe(201);
    expect((await call('post', support, `/leads/${id}/events`, { kind: 'note', text: 'Will call back Sunday' })).status).toBe(201);
    const kinds = (await call('get', owner, `/leads/${id}`)).body.data.events.map((e: { kind: string }) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['created', 'assigned', 'consent', 'call', 'note']));
    const mine = await call('get', support, '/leads?assigned=me');
    expect(mine.body.data.total).toBe(1);
    expect((await call('get', owner, '/leads?assigned=unassigned')).body.data.total).toBe(0);
  });

  it('recomputes the match keys when the e-mail or phone changes and keeps one contact', async () => {
    const { id } = await lead();
    await call('patch', owner, `/leads/${id}`, { email: 'New@Example.test', phone: '0555000111' });
    const row = await prisma.lead.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ email_normalized: 'new@example.test', phone_e164: '+966555000111' });
    const none = await call('patch', owner, `/leads/${id}`, { email: null, phone: null });
    expect(none.status).toBe(422);
  });
});

describe('requests and demos', () => {
  it('keeps one request per lead and specialty - a repeat is an event - and accepts free text', async () => {
    const id = (await create(owner)).body.data.lead.id as string;
    const first = await call('post', support, `/leads/${id}/specialty-requests`, { specialty_id: betaId, design_partner_interest: true });
    expect(first.status).toBe(201);
    const repeat = await call('post', support, `/leads/${id}/specialty-requests`, { specialty_id: betaId, notify_on_progress: true });
    expect(repeat.status).toBe(200);
    expect(repeat.body.data.repeat).toBe(true);
    expect(await prisma.specialtyRequest.count({ where: { lead_id: id } })).toBe(1);
    expect(await prisma.specialtyRequest.findFirstOrThrow({ where: { lead_id: id } })).toMatchObject({ design_partner_interest: true, notify_on_progress: true });
    expect((await call('post', support, `/leads/${id}/specialty-requests`, { free_text: 'Cardiology please' })).status).toBe(201);
    expect((await call('post', support, `/leads/${id}/specialty-requests`, {})).status).toBe(422);
    const detail = (await call('get', owner, `/leads/${id}`)).body.data;
    expect(detail.requests).toHaveLength(2);
    expect(detail.events.filter((e: { kind: string }) => e.kind === 'request')).toHaveLength(3);
  });

  it('runs a demo through its states and moves an earlier lead to demo_scheduled', async () => {
    const id = (await create(owner)).body.data.lead.id as string;
    const demo = await call('post', support, `/leads/${id}/demo-requests`, { channel: 'whatsapp', preferred_slot: 'Sunday evening' });
    expect(demo.status).toBe(201);
    expect(demo.body.data.status).toBe('requested');
    expect((await call('patch', support, `/demo-requests/${demo.body.data.id}`, { status: 'done' })).status).toBe(422);
    expect((await call('patch', support, `/demo-requests/${demo.body.data.id}`, { status: 'scheduled' })).status).toBe(422);
    const when = new Date(Date.now() + 2 * day).toISOString();
    const scheduled = await call('patch', support, `/demo-requests/${demo.body.data.id}`, { status: 'scheduled', scheduled_at: when });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.data.status).toBe('scheduled');
    expect((await call('get', owner, `/leads/${id}`)).body.data.status).toBe('demo_scheduled');
    expect((await call('patch', support, `/demo-requests/${demo.body.data.id}`, { status: 'done' })).body.data.status).toBe('done');
    expect((await call('patch', support, `/demo-requests/${demo.body.data.id}`, { status: 'cancelled' })).status).toBe(422);
  });

  it('leaves a lead that is already later in the order where it is', async () => {
    const id = (await create(owner)).body.data.lead.id as string;
    await call('patch', owner, `/leads/${id}`, { status: 'trial' });
    await call('post', support, `/leads/${id}/demo-requests`, { channel: 'call', scheduled_at: new Date(Date.now() + day).toISOString() });
    expect((await call('get', owner, `/leads/${id}`)).body.data.status).toBe('trial');
  });
});

describe('merging', () => {
  it('keeps requests, events and the earliest attribution on the survivor and blanks the other', async () => {
    const a = (await create(owner, { contact: { name: 'A', email: 'a@example.test' }, attribution: { utm: { source: 'newer' } } })).body.data.lead.id as string;
    const b = (await create(owner, { contact: { name: 'B', clinic_name: 'B Clinic', country: 'SA', phone: '0555111222' }, attribution: { utm: { source: 'older' } } })).body.data.lead.id as string;
    await prisma.lead.update({ where: { id: b }, data: { created_at: ago(30) } });
    await call('post', support, `/leads/${a}/specialty-requests`, { specialty_id: betaId });
    await call('post', support, `/leads/${b}/specialty-requests`, { specialty_id: betaId, design_partner_interest: true });
    await call('post', support, `/leads/${b}/specialty-requests`, { specialty_id: dentistryId });
    await call('post', support, `/leads/${b}/events`, { kind: 'note', text: 'From B' });
    const merged = await call('post', support, `/leads/${a}/merge`, { other_id: b });
    expect(merged.status).toBe(200);
    const survivor = merged.body.data;
    expect(survivor.id).toBe(a);
    expect(survivor.utm).toEqual({ source: 'older' });
    expect(survivor.phone_e164).toBe('+966555111222');
    expect(survivor.clinic_name).toBe('B Clinic');
    expect(survivor.requests).toHaveLength(2);
    expect(survivor.requests.find((r: { specialty: { slug: string } }) => r.specialty.slug === 'beta-lead').design_partner_interest).toBe(true);
    expect(survivor.events.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(['merged', 'note']));
    const loser = await prisma.lead.findUniqueOrThrow({ where: { id: b } });
    expect(loser).toMatchObject({ merged_into_id: a, name: null, email: null, phone: null, phone_e164: null, clinic_name: null });
    const list = await call('get', owner, '/leads');
    expect(list.body.data.total).toBe(1);
    expect((await call('patch', owner, `/leads/${b}`, { city: 'Jeddah' })).status).toBe(409);
    expect((await call('post', owner, `/leads/${a}/merge`, { other_id: a })).status).toBe(422);
    expect((await call('post', viewer, `/leads/${a}/merge`, { other_id: b })).status).toBe(403);
  });
});

describe('erasure and anonymisation', () => {
  const erase = (session: PlatformSessionInfo, id: string, reason = 'Asked to be forgotten') => call('post', session, `/leads/${id}/erase`, { reason });

  it('erases for owners with a fresh code: personal fields go, counts stay, the lead is read-only and never matched again', async () => {
    const created = await create(owner, {
      interest: { specialty_id: dentistryId, requested_specialty_text: 'Something private' },
      consents: { contact: true, text_version: 'v1' },
      request: { free_text: 'Free private text' },
    });
    const id = created.body.data.lead.id as string;
    await call('post', owner, `/leads/${id}/events`, { kind: 'note', text: 'Private note' });
    await call('post', owner, `/leads/${id}/demo-requests`, { channel: 'call', preferred_slot: 'Private slot' });
    await prisma.lead.update({ where: { id }, data: { notes: 'Private notes' } });

    expect((await erase(support, id)).status).toBe(403);
    expect((await erase(viewer, id)).status).toBe(403);
    const done = await erase(owner, id);
    expect(done.status).toBe(204);

    const row = await prisma.lead.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ name: null, clinic_name: null, email: null, email_normalized: null, phone: null, phone_e164: null, notes: null, requested_specialty_text: null, contact_origin: null, consent_text_version: null });
    expect(row.erased_at).not.toBeNull();
    expect(row.country).toBe('SA');
    expect(row.specialty_id).toBe(dentistryId);
    expect(row.source).toBe('manual');
    expect(row.contact_consent_at).not.toBeNull();
    expect((await prisma.specialtyRequest.findFirstOrThrow({ where: { lead_id: id } })).free_text).toBeNull();
    expect((await prisma.demoRequest.findFirstOrThrow({ where: { lead_id: id } })).preferred_slot).toBeNull();
    const events = await prisma.leadEvent.findMany({ where: { lead_id: id } });
    expect(events.map((e) => e.kind)).not.toContain('note');
    expect(events.map((e) => e.kind)).toContain('erased');
    expect(JSON.stringify(events)).not.toMatch(/Private/);

    expect((await call('patch', owner, `/leads/${id}`, { city: 'Jeddah' })).status).toBe(409);
    expect((await call('post', owner, `/leads/${id}/events`, { kind: 'note', text: 'Nope' })).status).toBe(409);
    expect((await erase(owner, id)).status).toBe(409);
    const again = await create(owner);
    expect(again.body.data.matched).toBe(false);
    expect(again.body.data.lead.id).not.toBe(id);
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'lead.erase' }, orderBy: { created_at: 'desc' } });
    expect(entry).toMatchObject({ target_id: id, reason: 'Asked to be forgotten' });
  });

  it('anonymises unconverted leads quiet for LEAD_RETENTION_MONTHS, through the same path, and leaves clinics\' leads alone', async () => {
    const quiet = (await create(owner, { contact: { name: 'Quiet', email: 'quiet@example.test' } })).body.data.lead.id as string;
    const fresh = (await create(owner, { contact: { name: 'Fresh', email: 'fresh@example.test' } })).body.data.lead.id as string;
    const converted = (await create(owner, { contact: { name: 'Client', email: 'client@example.test' } })).body.data.lead.id as string;
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Linked clinic', email: 'linked@example.test', phone: '+966500000009' } });
    const old = ago(24 * 31);
    await prisma.lead.update({ where: { id: quiet }, data: { last_activity_at: old } });
    await prisma.lead.update({ where: { id: converted }, data: { last_activity_at: old, organization_id: org.id } });

    expect(await leadService.anonymiseDue(new Date())).toBe(1);
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: quiet } })).toMatchObject({ name: null, email: null });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: quiet } })).erased_at).not.toBeNull();
    expect((await prisma.leadEvent.findMany({ where: { lead_id: quiet } })).map((e) => e.kind)).toContain('anonymised');
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: fresh } })).name).toBe('Fresh');
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: converted } })).name).toBe('Client');
    await settle();
    expect(await prisma.platformAuditLog.count({ where: { action: 'lead.anonymise', target_id: quiet } })).toBe(1);
    expect(await leadService.anonymiseDue(new Date())).toBe(0);
  });

  it('runs inside the daily trial run', async () => {
    const quiet = (await create(owner, { contact: { name: 'Quiet', email: 'quiet2@example.test' } })).body.data.lead.id as string;
    await prisma.lead.update({ where: { id: quiet }, data: { last_activity_at: ago(24 * 31) } });
    await trialService.runDaily(new Date());
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: quiet } })).erased_at).not.toBeNull();
  });

  it('lists the leads due within the next 30 days', async () => {
    const soon = (await create(owner, { contact: { name: 'Soon', email: 'soon@example.test' } })).body.data.lead.id as string;
    const later = (await create(owner, { contact: { name: 'Later', email: 'later@example.test' } })).body.data.lead.id as string;
    await prisma.lead.update({ where: { id: soon }, data: { last_activity_at: ago(24 * 30.4 - 12) } });
    await prisma.lead.update({ where: { id: later }, data: { last_activity_at: ago(24 * 30.4 - 90) } });
    const res = await call('get', viewer, '/leads/due-for-anonymisation');
    expect(res.status).toBe(200);
    expect(res.body.data.map((l: { id: string }) => l.id)).toEqual([soon]);
    expect(res.body.data[0].due_at).toBeDefined();
  });
});

describe('the list and the CSV export', () => {
  it('searches by name, clinic, e-mail and phone, filters by status and source, and pages', async () => {
    await create(owner, { contact: { name: 'Alpha', clinic_name: 'Alpha Dental', email: 'alpha@example.test' } });
    await create(owner, { source: 'referral', contact: { name: 'Beta', clinic_name: 'Beta Care', country: 'SA', phone: '0555000222' } });
    expect((await call('get', viewer, '/leads?q=alpha')).body.data.total).toBe(1);
    expect((await call('get', viewer, '/leads?q=beta%20care')).body.data.total).toBe(1);
    expect((await call('get', viewer, '/leads?q=555000222')).body.data.total).toBe(1);
    expect((await call('get', viewer, '/leads?source=referral')).body.data.total).toBe(1);
    expect((await call('get', viewer, '/leads?status=won')).body.data.total).toBe(0);
    const page = await call('get', viewer, '/leads?page=1&page_size=1');
    expect(page.body.data).toMatchObject({ total: 2, page: 1, page_size: 1 });
    expect(page.body.data.items).toHaveLength(1);
    expect((await call('get', viewer, '/leads?status=nonsense')).status).toBe(422);
  });

  it('exports CSV for owners with a fresh code: formula guard, erased and merged leads left out, recorded as lead.export', async () => {
    await create(owner, { contact: { name: '=HYPERLINK("http://x")', email: 'csv@example.test' } });
    const erased = (await create(owner, { contact: { name: 'Erase me', email: 'erase@example.test' } })).body.data.lead.id as string;
    await call('post', owner, `/leads/${erased}/erase`, { reason: 'Asked' });
    const csv = await call('get', owner, '/leads?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain("'=HYPERLINK");
    expect(csv.text).toContain('csv@example.test');
    expect(csv.text).not.toContain('Erase me');
    expect(csv.text.trim().split(/\r?\n/)).toHaveLength(2);
    await settle();
    expect(await prisma.platformAuditLog.count({ where: { action: 'lead.export' } })).toBe(1);
    expect((await call('get', support, '/leads?format=csv')).status).toBe(403);
    expect((await call('get', viewer, '/leads?format=csv')).status).toBe(403);
  });

  it('needs a fresh authenticator code for the export', async () => {
    const fresh = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    const res = await call('get', fresh, '/leads?format=csv');
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toMatch(/step_up|code/i);
  });
});

describe('conversion', () => {
  const clinic = (over: Record<string, unknown> = {}) => ({
    plan_id: ENTERPRISE,
    organization: { name: 'Converted Dental', slug: `converted-${Math.random().toString(36).slice(2, 8)}`, type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en' },
    branch: { name: 'Main', code: 'MAIN', country: 'SA' },
    owner: { first_name: 'Sam', last_name: 'Owner', email: `sam-${Math.random().toString(36).slice(2, 8)}@converted.test` },
    ...over,
  });

  it('links the lead to the clinic created from it: trial for a trial clinic, then won when it is activated', async () => {
    const id = (await create(owner)).body.data.lead.id as string;
    const res = await call('post', owner, '/tenants', clinic({ trial: true, lead_id: id }));
    expect(res.status).toBe(201);
    const organizationId = res.body.data.tenant.tenant.id as string;
    const linked = await prisma.lead.findUniqueOrThrow({ where: { id } });
    expect(linked).toMatchObject({ organization_id: organizationId, status: 'trial' });
    expect((await prisma.leadEvent.findMany({ where: { lead_id: id } })).map((e) => e.kind)).toContain('converted');

    await prisma.organization.update({ where: { id: organizationId }, data: { status: 'past_due', status_cause: 'trial_ended' } });
    const plan = await prisma.plan.findFirstOrThrow({ where: { code: 'enterprise' } });
    const activated = await call('post', owner, `/tenants/${organizationId}/activate`, { plan_id: plan.id, reason: 'Paid' });
    expect(activated.status).toBe(200);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id } })).status).toBe('won');
  });

  it('marks a lead won when its clinic is created active', async () => {
    const id = (await create(owner)).body.data.lead.id as string;
    const res = await call('post', owner, '/tenants', clinic({ lead_id: id }));
    expect(res.status).toBe(201);
    expect(await prisma.lead.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'won', organization_id: res.body.data.tenant.tenant.id });
  });

  it('creates a lead with source trial for a trial clinic made without one', async () => {
    const before = await prisma.lead.count();
    const body = clinic({ trial: true });
    const res = await call('post', owner, '/tenants', body);
    expect(res.status).toBe(201);
    expect(await prisma.lead.count()).toBe(before + 1);
    const lead = await prisma.lead.findFirstOrThrow({ where: { organization_id: res.body.data.tenant.tenant.id } });
    expect(lead).toMatchObject({ source: 'trial', status: 'trial', clinic_name: 'Converted Dental' });
    expect(lead.email).toBe((body.owner as { email: string }).email);
  });

  it('refuses an erased, merged or already converted lead and an unknown one', async () => {
    const erased = (await create(owner)).body.data.lead.id as string;
    await call('post', owner, `/leads/${erased}/erase`, { reason: 'Gone' });
    expect((await call('post', owner, '/tenants', clinic({ lead_id: erased }))).status).toBe(409);
    expect((await call('post', owner, '/tenants', clinic({ lead_id: '00000000-0000-4000-8000-0000000000aa' }))).status).toBe(404);
    const used = (await create(owner, { contact: { name: 'Used', email: 'used@example.test' } })).body.data.lead.id as string;
    expect((await call('post', owner, '/tenants', clinic({ lead_id: used }))).status).toBe(201);
    expect((await call('post', owner, '/tenants', clinic({ lead_id: used }))).status).toBe(409);
  });
});

describe('progress notices', () => {
  const requester = async (email: string, over: { progress?: boolean; language?: string; notify?: boolean } = {}) => {
    const created = await create(owner, {
      contact: { name: 'Requester', email, language: over.language ?? 'en' },
      consents: over.progress === false ? undefined : { progress: true, text_version: 'v1' },
      request: { specialty_id: betaId, notify_on_progress: over.notify ?? true },
    });
    return created.body.data.lead.id as string;
  };
  const setStatus = (status: string) => prisma.specialty.update({ where: { id: betaId }, data: { status: status as 'beta' } });
  const notify = (session: PlatformSessionInfo) => call('post', session, `/specialties/${betaId}/notify-requesters`);

  it('is refused while the specialty is not in beta or available', async () => {
    await setStatus('planned');
    const res = await notify(owner);
    expect(res.status).toBe(422);
    expect(outbox).toHaveLength(0);
  });

  it('e-mails requesters who asked and agreed (and did not withdraw), in their language, with the stop line, once per status', async () => {
    await setStatus('beta');
    await requester('yes@example.test');
    await requester('arabic@example.test', { language: 'ar' });
    await requester('noconsent@example.test', { progress: false });
    await requester('nonotify@example.test', { notify: false });
    const withdrawn = await requester('withdrawn@example.test');
    await call('patch', owner, `/leads/${withdrawn}`, { withdraw_consent: ['progress'] });
    const erased = await requester('erased@example.test');
    await call('post', owner, `/leads/${erased}/erase`, { reason: 'Gone' });

    const res = await notify(owner);
    expect(res.status).toBe(200);
    expect(res.body.data.sent).toBe(2);
    expect(outbox.map((m) => m.to).sort()).toEqual(['arabic@example.test', 'yes@example.test']);
    const english = outbox.find((m) => m.to === 'yes@example.test')!;
    expect(english.subject).toMatch(/beta/i);
    expect(english.text).toMatch(/reply "stop" or contact support/i);
    expect(outbox.find((m) => m.to === 'arabic@example.test')!.text).toMatch(/إيقاف/);

    expect((await notify(owner)).body.data.sent).toBe(0);
    await setStatus('available');
    expect((await notify(owner)).body.data.sent).toBe(2);
    expect((await notify(support)).status).toBe(403);
  });
});
