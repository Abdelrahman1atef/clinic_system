import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { SupportSessionMode } from '@prisma/client';
import app from '../../src/app';
import { env } from '../../src/config/env';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, provisionRoles, createUserWithRoles, loginAs, bearer, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { waitFor } from '../setup/wait';
import { PLATFORM_API, consoleHeaders, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { SUPPORT_SESSION_DENY_LIST } from '../../src/config/support-session';
import * as limitService from '../../src/modules/limit/limit.service';
import { runDaily } from '../../src/modules/trial/trial.service';
import { bustStatus } from '../../src/shared/tenant-status';
import { runWithContext, setContextSupportSession } from '../../src/shared/request-context';

/**
 * 028 T073 (FR-036, FR-037a, FR-038-FR-042, MVP v1.23 section 25 P45-P52, section 6 rule 24, section 17 rule 9): support
 * sessions end to end - start (role, step-up, ticket and reason, minutes, target), the setting, the single-use 60-second
 * hand-off, a read-only token (reads pass, writes and the deny list are refused), every way a session ends, the two audit
 * logs, the Owners' notices, limits, and isolation between two clinics.
 */
const API = '/api/v1';
const mutable = env as unknown as Record<string, string>;
const savedIps = mutable.PLATFORM_ALLOWED_IPS;
const NOBODY = '00000000-0000-4000-8000-0000000000aa';

let ctx: SeededContext;
let other: SeededContext;
let ownerToken: string;
let receptionist: { userId: string; email: string; token: string };
let otherPatientId: string;
let patientId: string;
let operator: PlatformSessionInfo;
let platformOwner: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let finance: PlatformSessionInfo;

const sessionBody = (over: Record<string, unknown> = {}) => ({
  user_id: receptionist.userId,
  mode: 'read_only',
  ticket_reference: 'TICKET-1',
  reason: 'The receptionist cannot see today',
  minutes: 30,
  ...over,
});

const start = (session: PlatformSessionInfo, body: object = sessionBody(), organizationId = ctx.organizationId) =>
  request(app).post(`${PLATFORM_API}/tenants/${organizationId}/support-sessions`).set(platformBearer(session.token)).send(body);

const codeOf = (url: string) => decodeURIComponent(new URL(url).hash.replace('#code=', ''));
const open = (session: PlatformSessionInfo, id: string) => request(app).post(`${PLATFORM_API}/support-sessions/${id}/open`).set(platformBearer(session.token));
const exchange = (code: string) => request(app).post(`${API}/auth/support-session`).send({ code });

/** Starts, opens and exchanges: the support token plus the session id. */
const enter = async (body: object = sessionBody(), who: PlatformSessionInfo = operator) => {
  const created = await start(who, body);
  if (created.status !== 201) throw new Error(`start failed: ${created.status} ${JSON.stringify(created.body)}`);
  const id = created.body.data.id as string;
  if (created.body.data.status !== 'active') return { id, token: '', created };
  const opened = await open(who, id);
  const swapped = await exchange(codeOf(opened.body.data.url));
  if (swapped.status !== 200) throw new Error(`exchange failed: ${swapped.status} ${JSON.stringify(swapped.body)}`);
  return { id, token: swapped.body.data.token as string, created, swapped };
};

const clearRedis = async () => {
  for (const pattern of ['support:handoff:*', 'support-session:*', '*support-exchange*']) {
    const keys = await redis.keys(pattern);
    if (keys.length) await redis.del(...keys);
  }
};

const clearSessions = async () => {
  await prisma.supportSession.updateMany({ where: { status: { in: ['active', 'pending'] } }, data: { status: 'ended', ended_by: 'operator', ended_at: new Date() } });
  await clearRedis();
};

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  await startAudit();
  ctx = await seedOrgBranchAdmin();
  ownerToken = await loginAs(app);
  receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
  patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-SUP-1', first_name: 'Nour', last_name: 'Own', phone: '+966500002001', phone_normalized: '+966500002001' } })).id;

  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other@clinic.test', phone: '+966500000009' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Other', code: 'OTH', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const user = await prisma.user.create({
    data: { organization_id: organization.id, branch_id: branch.id, email: 'owner@other.test', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Other', last_name: 'Owner', user_roles: { create: [{ role_id: roles.owner }] } },
  });
  other = { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles };
  otherPatientId = (await prisma.patient.create({ data: { branch_id: other.branchId, patient_number: 'P-OTH-1', first_name: 'Hidden', last_name: 'Patient', phone: '+966500002002', phone_normalized: '+966500002002' } })).id;

  operator = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
  platformOwner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  viewer = await platformSignIn(app, await createAdmin({ role: 'platform_viewer' }));
  finance = await platformSignIn(app, await createAdmin({ role: 'platform_finance' }));
  for (const session of [operator, platformOwner, viewer, finance]) await stepUp(app, session);
});
beforeEach(async () => {
  resetOutbox();
  setLimitOverride('support-exchange', 10_000);
  await clearSessions();
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'allowed_with_notice', locale: 'en' } });
  await prisma.user.update({ where: { id: receptionist.userId }, data: { status: 'active' } });
});
afterEach(() => {
  mutable.PLATFORM_ALLOWED_IPS = savedIps;
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await clearSessions();
  setLimitOverride('support-exchange', undefined);
  await disconnectDb();
});

describe('starting a session', () => {
  it('starts a read-only session for support at once (allowed with notice)', async () => {
    const res = await start(operator);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'active', mode: 'read_only', minutes: 30, ticket_reference: 'TICKET-1' });
    const ms = new Date(res.body.data.expires_at).getTime() - new Date(res.body.data.started_at).getTime();
    expect(ms).toBe(30 * 60_000);
  });

  it('refuses a viewer and finance (no support right) and a call without a fresh code', async () => {
    expect((await start(viewer)).status).toBe(403);
    expect((await start(finance)).status).toBe(403);
    const fresh = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
    expect((await start(fresh)).status).toBe(403);
  });

  it.each([
    ['minutes 0', { minutes: 0 }],
    ['minutes 61', { minutes: 61 }],
    ['no ticket', { ticket_reference: '' }],
    ['a ticket over 60 characters', { ticket_reference: 'T'.repeat(61) }],
    ['a reason under 10 characters', { reason: 'too short' }],
    ['an unknown mode', { mode: 'admin' }],
  ])('refuses %s', async (_label, over) => {
    expect((await start(operator, sessionBody(over))).status).toBe(400);
  });

  it('refuses a target that is inactive, in another clinic, or unknown (422 support_target_invalid)', async () => {
    await prisma.user.update({ where: { id: receptionist.userId }, data: { status: 'inactive' } });
    expect((await start(operator)).status).toBe(422);
    expect((await start(operator, sessionBody({ user_id: other.userId }))).status).toBe(422);
    expect((await start(operator, sessionBody({ user_id: NOBODY }))).status).toBe(422);
  });

  it('refuses a full session for support, and for an Owner target even from a platform owner (approval is for others)', async () => {
    expect((await start(operator, sessionBody({ mode: 'full' }))).status).toBe(403);
    expect((await start(platformOwner, sessionBody({ mode: 'full', user_id: ctx.userId }))).status).toBe(422);
  });

  it('answers 403 support_access_off when the clinic turned support access off', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'off' } });
    const res = await start(operator);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain('support');
  });

  it('answers 409 when the clinic has no active Owner', async () => {
    await prisma.user.update({ where: { id: ctx.userId }, data: { status: 'inactive' } });
    try {
      expect((await start(operator)).status).toBe(409);
    } finally {
      await prisma.user.update({ where: { id: ctx.userId }, data: { status: 'active' } });
    }
  });

  it('creates a pending request when the clinic asks for approval, and for a full session', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'approval_required' } });
    const pending = await start(operator);
    expect(pending.status).toBe(201);
    expect(pending.body.data.status).toBe('pending');
    expect(pending.body.data.started_at).toBeNull();

    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'allowed_with_notice' } });
    const full = await start(platformOwner, sessionBody({ mode: 'full' }));
    expect(full.status).toBe(201);
    expect(full.body.data.status).toBe('pending');
  });

  it('notifies the Owners in the bell and by e-mail when a session starts or is requested', async () => {
    const started = await start(operator);
    await waitForAudit({ entity_type: 'support_session', entity_id: started.body.data.id });
    // Both are written after the answer, so the test asks until they are there rather than sleeping a guessed 300ms: the sleep passed on an idle machine and
    // failed on a loaded runner, on a pull request that could not reach this file.
    const bell = await waitFor(
      async () => {
        const answer = await request(app).get(`${API}/notifications`).set(bearer(ownerToken));
        const inBell = /support/i.test(JSON.stringify(answer.body.data.items));
        const mailed = outbox.some((m) => /support session started/i.test(String(m.subject)));
        return inBell && mailed ? answer : null;
      },
      { what: 'the Owners to be told in the bell and by e-mail that a support session started' },
    );
    expect(bell.status).toBe(200);
    expect(JSON.stringify(bell.body.data.items)).toMatch(/support/i);
    expect(outbox.some((m) => /support session started/i.test(String(m.subject)))).toBe(true);

    resetOutbox();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'approval_required' } });
    await start(operator);
    await waitFor(() => outbox.some((m) => /asks for access/i.test(String(m.subject))), {
      what: 'the Owner to be e-mailed that the clinic asks for access',
    });
  });

  it('lists sessions for the console, newest first', async () => {
    const created = await start(operator);
    const list = await request(app).get(`${PLATFORM_API}/support-sessions?organization=${ctx.organizationId}&status=active`).set(platformBearer(operator.token));
    expect(list.status).toBe(200);
    expect(list.body.data.items[0].id).toBe(created.body.data.id);
    expect(JSON.stringify(list.body)).not.toMatch(/Nour/);
  });
});

describe('the hand-off', () => {
  it('opens for the session\'s own operator only, and returns a fragment URL', async () => {
    const created = await start(operator);
    const id = created.body.data.id;
    expect((await open(platformOwner, id)).status).toBe(403);
    const opened = await open(operator, id);
    expect(opened.status).toBe(200);
    expect(opened.body.data.url).toContain('/support-session#code=');
    expect((await open(operator, NOBODY)).status).toBe(404);
  });

  it('refuses to open a session that is not active (409)', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'approval_required' } });
    const pending = await start(operator);
    expect((await open(operator, pending.body.data.id)).status).toBe(409);
  });

  it('accepts the code once: the second use is a 404', async () => {
    const id = (await start(operator)).body.data.id;
    const code = codeOf((await open(operator, id)).body.data.url);
    const first = await exchange(code);
    expect(first.status).toBe(200);
    expect((await exchange(code)).status).toBe(404);
  });

  it('expires the code after 60 seconds', async () => {
    const id = (await start(operator)).body.data.id;
    const code = codeOf((await open(operator, id)).body.data.url);
    const keys = await redis.keys('support:handoff:*');
    expect(keys.length).toBe(1);
    const ttl = await redis.ttl(keys[0]);
    expect(ttl).toBeGreaterThan(50);
    expect(ttl).toBeLessThanOrEqual(60);
    await redis.del(keys[0]);
    expect((await exchange(code)).status).toBe(404);
  });

  it('accepts the exchange only from a platform address (404 otherwise)', async () => {
    const id = (await start(operator)).body.data.id;
    const code = codeOf((await open(operator, id)).body.data.url);
    mutable.PLATFORM_ALLOWED_IPS = '203.0.113.9';
    expect((await exchange(code)).status).toBe(404);
    mutable.PLATFORM_ALLOWED_IPS = '127.0.0.0/8 ::1 ::ffff:127.0.0.1';
    expect((await exchange(code)).status).toBe(200);
  });

  it('limits exchange attempts per address', async () => {
    setLimitOverride('support-exchange', 2);
    await clearRedis();
    const calls = [];
    for (let i = 0; i < 3; i += 1) calls.push((await exchange('x'.repeat(30))).status);
    expect(calls).toEqual([404, 404, 429]);
  });

  it('answers a token with no refresh token and no cookie, and the acted-as user\'s payload with the session', async () => {
    const { swapped, id } = await enter();
    const res = swapped!;
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body.data.refresh_token).toBeUndefined();
    expect(res.body.data.user.email).toBe(receptionist.email);
    expect(res.body.data.user.support_session).toMatchObject({ id, mode: 'read_only' });
    expect(res.body.data.user.support_session.operator_name).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toMatch(/password_hash/);
  });
});

describe('a read-only support token', () => {
  let token: string;
  let id: string;
  beforeEach(async () => {
    ({ token, id } = await enter());
  });

  it('reads like the acted-as user (a receptionist sees patients) and no more', async () => {
    const own = await request(app).get(`${API}/patients/${patientId}`).set(bearer(token));
    expect(own.status).toBe(200);
    const users = await request(app).get(`${API}/users`).set(bearer(token));
    expect(users.status).toBe(403);
  });

  it.each([
    ['POST', '/patients'],
    ['PUT', '/patients/PATIENT'],
    ['DELETE', '/patients/PATIENT'],
    ['POST', '/appointments'],
  ])('refuses the write %s %s with support_session_read_only', async (method, path) => {
    const res = await request(app)[method.toLowerCase() as 'post'](`${API}${path.replace('PATIENT', patientId)}`).set(bearer(token)).send({});
    expect(res.status).toBe(403);
    expect(res.body.message ?? res.body.error?.message ?? JSON.stringify(res.body)).toMatch(/read-only|read only/i);
  });

  it('never issues a refresh: the token carries the session end as its expiry', async () => {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    expect(claims.sid).toBe(id);
    expect(claims.ro).toBe(true);
    expect(claims.aud).toBe('clinic');
    expect(claims.imp).toBe(operator.admin.id);
    const row = await prisma.supportSession.findUniqueOrThrow({ where: { id } });
    expect(claims.exp).toBe(Math.floor(row.expires_at!.getTime() / 1000));
  });

  it('may end itself (the one write a read-only session may make)', async () => {
    const res = await request(app).post(`${API}/auth/support-session/end`).set(bearer(token));
    expect(res.status).toBe(204);
    expect((await request(app).get(`${API}/patients/${patientId}`).set(bearer(token))).status).toBe(401);
  });
});

describe('the deny list', () => {
  it('lists the sensitive surfaces the spec names', () => {
    const joined = SUPPORT_SESSION_DENY_LIST.map((r) => r.why).join('|');
    for (const word of ['password', 'user', 'role', 'second factors', 'channel', 'Support access', 'export', 'import', 'campaigns']) {
      expect(joined.toLowerCase()).toContain(word.toLowerCase());
    }
  });

  it.each([
    ['GET', '/reports/revenue?format=csv'],
    // 078: financial statements and exports are not exposed to an acted-as support session.
    ['GET', '/accounting/reports/trial_balance?through=2026-12-31'],
    ['GET', '/audit-logs?format=csv'],
    ['POST', '/clinical-exports/cohort'],
    ['GET', '/patients/00000000-0000-4000-8000-0000000000aa/clinical-export'],
    ['GET', '/perio-exams/00000000-0000-4000-8000-0000000000aa/export'],
    ['POST', '/segments/00000000-0000-4000-8000-0000000000aa/export'],
    ['GET', '/patient-imports'],
    ['GET', '/support-access'],
    ['POST', '/auth/change-password'],
    ['GET', '/users/me/factor'],
    // 053 (MVP v1.51 §28 RX22): a prescription is never issued nor sent, and no set kept, by support.
    ['POST', '/prescriptions/00000000-0000-4000-8000-0000000000aa/issue'],
    ['POST', '/prescriptions/00000000-0000-4000-8000-0000000000aa/send'],
    ['POST', '/prescription-sets'],
    // 063 (review finding): the certificate, the switches, the environment and the signed XML stay with the clinic.
    ['POST', '/einvoicing/onboarding/start'],
    ['POST', '/einvoicing/certificate/revoke'],
    ['PUT', '/einvoicing/emergency'],
    ['PUT', '/einvoicing/settings'],
    ['GET', '/einvoicing/documents/00000000-0000-4000-8000-0000000000aa/xml'],
    // Audit SEC-12: the 034 / 035 routes.
    ['GET', '/tenant-exports'],
    ['POST', '/tenant-exports'],
    ['POST', '/tenant-deletion'],
    ['POST', '/domains'],
    ['PUT', '/organization/address'],
    ['POST', '/data-requests'],
    ['GET', '/auth/memberships'],
    ['POST', '/auth/switch'],
  ])('refuses %s %s in any session with support_session_forbidden', async (method, path) => {
    const { token } = await enter();
    const res = await request(app)[method.toLowerCase() as 'get'](`${API}${path}`).set(bearer(token)).send({});
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toMatch(/not available during a support session/i);
  });

  it('applies to a full session too (writes to users, roles, channels and campaigns)', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'allowed_with_notice' } });
    const created = await start(platformOwner, sessionBody({ mode: 'full' }));
    const sessionId = created.body.data.id as string;
    // The Owner approves, then the operator opens it.
    const approved = await request(app).post(`${API}/support-access/sessions/${sessionId}/approve`).set(bearer(ownerToken));
    expect(approved.status).toBe(200);
    const swapped = await exchange(codeOf((await open(platformOwner, sessionId)).body.data.url));
    const token = swapped.body.data.token as string;
    for (const [method, path] of [
      ['POST', '/users'],
      ['PUT', `/users/${receptionist.userId}`],
      ['POST', '/roles'],
      ['POST', '/communication/channels/whatsapp/connect'],
      ['POST', `/segments/${NOBODY}/send-message`],
      ['POST', '/campaigns'],
      ['PUT', '/support-access'],
      // 063: not even a full session touches the certificate, the switches or the signed XML.
      ['POST', '/einvoicing/certificate/revoke'],
      ['PUT', '/einvoicing/emergency'],
      ['PUT', '/einvoicing/settings'],
      ['GET', `/einvoicing/documents/${NOBODY}/xml`],
    ]) {
      const res = await request(app)[method.toLowerCase() as 'post'](`${API}${path}`).set(bearer(token)).send({});
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 403`);
    }
    // Ordinary work is allowed in a full session.
    const patientVersion = (await request(app).get(`${API}/patients/${patientId}`).set(bearer(token))).body.data.updated_at as string;
    const write = await request(app).put(`${API}/patients/${patientId}`).set(bearer(token)).send({ first_name: 'Nour', expected_updated_at: patientVersion });
    expect(write.status).toBe(200);
  });
});

describe('the Owner decides on a request', () => {
  it('approves one pending request into exactly one session, and cannot approve it twice', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'approval_required' } });
    const id = (await start(operator)).body.data.id;
    const approved = await request(app).post(`${API}/support-access/sessions/${id}/approve`).set(bearer(ownerToken));
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('active');
    expect(new Date(approved.body.data.expires_at).getTime() - new Date(approved.body.data.started_at).getTime()).toBe(30 * 60_000);
    expect((await request(app).post(`${API}/support-access/sessions/${id}/approve`).set(bearer(ownerToken))).status).toBe(409);
    expect((await request(app).post(`${API}/support-access/sessions/${id}/decline`).set(bearer(ownerToken))).status).toBe(409);
  });

  it('declines a request', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'approval_required' } });
    const id = (await start(operator)).body.data.id;
    const declined = await request(app).post(`${API}/support-access/sessions/${id}/decline`).set(bearer(ownerToken));
    expect(declined.body.data.status).toBe('declined');
    expect((await open(operator, id)).status).toBe(409);
  });

  it('lets an unanswered request expire after 30 minutes', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'approval_required' } });
    const id = (await start(operator)).body.data.id;
    await prisma.supportSession.update({ where: { id }, data: { requested_at: new Date(Date.now() - 31 * 60_000) } });
    const approve = await request(app).post(`${API}/support-access/sessions/${id}/approve`).set(bearer(ownerToken));
    expect(approve.status).toBe(409);
    expect((await prisma.supportSession.findUniqueOrThrow({ where: { id } })).status).toBe('expired');
  });

  it('shows the setting and the sessions to an Owner only', async () => {
    const created = await start(operator);
    const page = await request(app).get(`${API}/support-access`).set(bearer(ownerToken));
    expect(page.status).toBe(200);
    expect(page.body.data.setting).toBe('allowed_with_notice');
    expect(page.body.data.sessions.map((x: { id: string }) => x.id)).toContain(created.body.data.id);
    expect((await request(app).get(`${API}/support-access`).set(bearer(receptionist.token))).status).toBe(403);
  });
});

describe('every way a session ends', () => {
  const tokenWorks = async (token: string) => (await request(app).get(`${API}/patients/${patientId}`).set(bearer(token))).status;
  const endedNext = async (token: string) => {
    const res = await request(app).get(`${API}/patients/${patientId}`).set(bearer(token));
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).toMatch(/support session has ended/i);
  };

  it('ends by the operator', async () => {
    const { token, id } = await enter();
    expect(await tokenWorks(token)).toBe(200);
    const res = await request(app).post(`${PLATFORM_API}/support-sessions/${id}/end`).set(platformBearer(operator.token));
    expect(res.status).toBe(200);
    expect(res.body.data.ended_by).toBe('operator');
    await endedNext(token);
  });

  it('lets a platform owner end another operator\'s session, but not a viewer', async () => {
    const { token, id } = await enter();
    expect((await request(app).post(`${PLATFORM_API}/support-sessions/${id}/end`).set(platformBearer(viewer.token))).status).toBe(403);
    expect((await request(app).post(`${PLATFORM_API}/support-sessions/${id}/end`).set(platformBearer(platformOwner.token))).status).toBe(200);
    await endedNext(token);
  });

  it('ends by an Owner of the clinic', async () => {
    const { token, id } = await enter();
    const res = await request(app).post(`${API}/support-access/sessions/${id}/end`).set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.data.ended_by).toBe('owner');
    await endedNext(token);
    expect((await request(app).post(`${API}/support-access/sessions/${id}/end`).set(bearer(ownerToken))).status).toBe(409);
  });

  it('ends at its expiry', async () => {
    const { token, id } = await enter();
    await prisma.supportSession.update({ where: { id }, data: { expires_at: new Date(Date.now() - 1000) } });
    await redis.del(`support-session:${id}`);
    await endedNext(token);
  });

  it('ends when the Owner turns support access off', async () => {
    const { token, id } = await enter();
    const res = await request(app).put(`${API}/support-access`).set(bearer(ownerToken)).send({ setting: 'off' });
    expect(res.status).toBe(200);
    expect((await prisma.supportSession.findUniqueOrThrow({ where: { id } })).ended_by).toBe('setting_off');
    await endedNext(token);
  });

  it('ends when the operator signs out of the console', async () => {
    const own = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
    await stepUp(app, own);
    const { token, id } = await enter(sessionBody(), own);
    const out = await request(app).post(`${PLATFORM_API}/auth/logout`).set(consoleHeaders()).set('Cookie', own.cookie);
    expect(out.status).toBeLessThan(300);
    expect((await prisma.supportSession.findUniqueOrThrow({ where: { id } })).ended_by).toBe('operator_signed_out');
    await endedNext(token);
  });

  it('ends when the operator is deactivated or changes role', async () => {
    for (const change of [{ status: 'deactivated' }, { role: 'platform_viewer' }]) {
      const admin = await createAdmin({ role: 'platform_support' });
      const own = await platformSignIn(app, admin);
      await stepUp(app, own);
      const { token, id } = await enter(sessionBody(), own);
      const res = await request(app).patch(`${PLATFORM_API}/admins/${admin.id}`).set(platformBearer(platformOwner.token)).send(change);
      expect(res.status).toBe(200);
      expect((await prisma.supportSession.findUniqueOrThrow({ where: { id } })).ended_by).toBe('operator_changed');
      await endedNext(token);
    }
  });

  it('ends when the target user is deactivated', async () => {
    const { token, id } = await enter();
    const res = await request(app).put(`${API}/users/${receptionist.userId}`).set(bearer(ownerToken)).send({ status: 'inactive' });
    expect(res.status).toBe(200);
    expect((await prisma.supportSession.findUniqueOrThrow({ where: { id } })).ended_by).toBe('target_deactivated');
    await endedNext(token);
  });
});

describe('the two audit logs and the Owners', () => {
  it('writes a clinic entry for every request (reads, writes, refusals) naming the operator and the session', async () => {
    const { token, id } = await enter();
    await request(app).get(`${API}/patients/${patientId}`).set(bearer(token));
    await request(app).post(`${API}/patients`).set(bearer(token)).send({});
    await waitForAudit({ support_session_id: id, description: { contains: 'POST' } });
    const all = await prisma.auditLog.findMany({ where: { support_session_id: id }, orderBy: { created_at: 'asc' } });
    // The session's own lifecycle entries (started, ended...) have no acted-as user; every request made with the token does.
    const rows = all.filter((r) => r.user_id !== null);
    expect(all.some((r) => r.description === 'support_session.started' && r.user_id === null)).toBe(true);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const row of rows) {
      expect(row.impersonator_id).toBe(operator.admin.id);
      expect(row.user_id).toBe(receptionist.userId);
      expect(row.organization_id).toBe(ctx.organizationId);
    }
    expect(rows.map((r) => r.description).join('|')).toMatch(/POST \/patients -> 403/);
  });

  it('filters the clinic\'s audit log by session and shows the impersonator', async () => {
    const { token, id } = await enter();
    await request(app).get(`${API}/patients/${patientId}`).set(bearer(token));
    await waitForAudit({ support_session_id: id });
    const res = await request(app).get(`${API}/audit-logs?support_session=${id}`).set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.data.items.length).toBeGreaterThan(0);
    for (const item of res.body.data.items) {
      expect(item.support_session_id).toBe(id);
      expect(item.impersonator.id).toBe(operator.admin.id);
    }
  });

  it('writes a platform entry (method, route pattern, status - no data) for every request', async () => {
    const { token, id } = await enter();
    await request(app).get(`${API}/patients/${patientId}`).set(bearer(token));
    await settle();
    const rows = await prisma.platformAuditLog.findMany({ where: { action: 'support_session.request', target_id: id } });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(rows.map((r) => r.changes))).toContain('/patients/:id');
    expect(JSON.stringify(rows)).not.toMatch(/Nour/);
  });

  it('records start, approval and end in both logs', async () => {
    const { id } = await enter();
    await request(app).post(`${PLATFORM_API}/support-sessions/${id}/end`).set(platformBearer(operator.token));
    await settle();
    await waitForAudit({ entity_type: 'support_session', entity_id: id, description: 'support_session.end' });
    const platform = await prisma.platformAuditLog.findMany({ where: { target_id: id } });
    expect(platform.map((r) => r.action)).toEqual(expect.arrayContaining(['support_session.start', 'support_session.open', 'support_session.end']));
  });

  it('is never a "last activity" of the clinic: the acted-as user\'s last login does not move', async () => {
    const before = (await prisma.user.findUniqueOrThrow({ where: { id: receptionist.userId } })).last_login_at;
    await enter();
    const after = (await prisma.user.findUniqueOrThrow({ where: { id: receptionist.userId } })).last_login_at;
    expect(after?.getTime()).toBe(before?.getTime());
  });
});

describe('limits are not counted (P52)', () => {
  it('lets a guarded creation through inside a support session even at the limit', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { plan_id: (await prisma.plan.create({ data: { code: 'tiny', name: 'Tiny', name_ar: 'صغيرة', limits: { users: 1 }, module_keys: ['core.patients'] } })).id } });
    const users = await prisma.user.count({ where: { organization_id: ctx.organizationId, status: 'active' } });
    expect(users).toBeGreaterThan(1);
    let ran = false;
    const refused = await limitService.guard(ctx.organizationId, [{ kind: 'users', add: 1 }], async () => {
      ran = true;
    }).catch((err: { status?: number }) => err);
    expect(ran).toBe(false);
    expect((refused as { status?: number }).status).toBe(403);

    ran = false;
    await runWithContext({ requestId: 'support-test', organizationId: ctx.organizationId }, async () => {
      setContextSupportSession();
      await limitService.guard(ctx.organizationId, [{ kind: 'users', add: 1 }], async () => {
        ran = true;
      });
    });
    expect(ran).toBe(true);
  });
});

describe('the daily run (trial job)', () => {
  it('expires unanswered requests and closes sessions past their end', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'approval_required' } });
    const pendingId = (await start(operator)).body.data.id as string;
    await prisma.supportSession.update({ where: { id: pendingId }, data: { requested_at: new Date(Date.now() - 31 * 60_000) } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'allowed_with_notice' } });
    const { id, token } = await enter();
    await prisma.supportSession.update({ where: { id }, data: { expires_at: new Date(Date.now() - 60_000) } });

    await runDaily(new Date());

    expect((await prisma.supportSession.findUniqueOrThrow({ where: { id: pendingId } })).status).toBe('expired');
    const closed = await prisma.supportSession.findUniqueOrThrow({ where: { id } });
    expect(closed.status).toBe('ended');
    expect(closed.ended_by).toBe('expiry');
    expect((await request(app).get(`${API}/patients/${patientId}`).set(bearer(token))).status).toBe(401);
  });
});

describe('isolation between clinics', () => {
  it('never reads another clinic\'s data with clinic A\'s session', async () => {
    const { token } = await enter();
    const hidden = await request(app).get(`${API}/patients/${otherPatientId}`).set(bearer(token));
    expect(hidden.status).toBe(404);
    const list = await request(app).get(`${API}/patients`).set(bearer(token));
    expect(JSON.stringify(list.body)).not.toMatch(/Hidden/);
  });

  it('lets clinic B\'s Owner neither see nor end clinic A\'s session', async () => {
    const { id } = await enter();
    const otherOwner = await loginAs(app, 'owner@other.test');
    const page = await request(app).get(`${API}/support-access`).set(bearer(otherOwner));
    expect(JSON.stringify(page.body)).not.toContain(id);
    expect((await request(app).post(`${API}/support-access/sessions/${id}/end`).set(bearer(otherOwner))).status).toBe(404);
  });
});

describe('a suspended clinic (the tenant-status walk sends an ordinary token to the end route and accepts only its own 403)', () => {
  it('lets a real support token end its own session, and the session is then over', async () => {
    const { id, token } = await enter();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'suspended' } });
    await bustStatus(ctx.organizationId);
    try {
      // the route is a read-like write: the suspension does not refuse it, and the token's own rules let it through (the one write a read-only session may make)
      const res = await request(app).post(`${API}/auth/support-session/end`).set(bearer(token));
      expect({ status: res.status, message: res.body?.message }).toEqual({ status: 204, message: undefined });
      expect((await prisma.supportSession.findUniqueOrThrow({ where: { id } })).status).toBe('ended');
      expect((await request(app).get(`${API}/patients/${patientId}`).set(bearer(token))).status).toBe(401);
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active' } });
      await bustStatus(ctx.organizationId);
    }
  });
});

/**
 * v1.63.15 (MVP section 9 rule 32): the visit list's excerpt of the notes goes only to the visit's own doctor, an Owner or an Admin - never to a support session, even
 * one that runs as that doctor. Through the real route with a real support token: the list controller has to pass the session to the service.
 */
describe('the visit list under a support session (v1.63.15)', () => {
  it('gives the diagnosis names but no excerpt and no raw notes to a session running as the doctor who owns the visit', async () => {
    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    const visit = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: doctor.userId, created_by: doctor.userId, encounter_number: 'ENC-SUP-1', encounter_date: new Date(),
        status: 'in_progress', clinical_notes: 'Private clinical notes of the doctor.', examination_notes: 'Private examination notes.',
      },
    });
    await prisma.diagnosis.create({ data: { encounter_id: visit.id, patient_id: patientId, kind: 'diagnosis', name: 'Deep caries' } });
    const url = `${API}/encounters?patient_id=${patientId}&summary=true`;

    // the control: the doctor's own sign-in gets the excerpt - so a leak through the session would show
    const own = await request(app).get(url).set(bearer(doctor.token));
    expect(own.status).toBe(200);
    expect(own.body.data.items.find((i: { id: string }) => i.id === visit.id).summary).toEqual({ excerpt: 'Private clinical notes of the doctor.', diagnoses: ['Deep caries'] });

    const { token } = await enter(sessionBody({ user_id: doctor.userId }));
    const res = await request(app).get(url).set(bearer(token));
    expect(res.status).toBe(200);
    const row = res.body.data.items.find((i: { id: string }) => i.id === visit.id);
    expect(row.summary).toEqual({ excerpt: null, diagnoses: ['Deep caries'] });
    expect(JSON.stringify(res.body)).not.toContain('Private');
    expect(row).not.toHaveProperty('clinical_notes');
    expect(row).not.toHaveProperty('examination_notes');
  });
});
