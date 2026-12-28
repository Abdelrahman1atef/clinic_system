import request from 'supertest';
import app from '../../src/app';
import { env } from '../../src/config/env';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { runDaily } from '../../src/modules/trial/trial.service';

/**
 * 028 T083 (FR-037, MVP v1.23 section 25 P45, C1): full support access only with the Owner's approval - who may ask, who may be
 * acted as, what happens while it is pending, on approval, on decline, on expiry, and when the approving Owner is gone. The
 * writes-allowed and deny-list rows are replayed in `read-only.test.ts`; this file holds the approval story itself.
 */
const API = '/api/v1';
const mutable = env as unknown as Record<string, string>;
const savedIps = mutable.PLATFORM_ALLOWED_IPS;

let ctx: SeededContext;
let ownerToken: string;
let receptionist: { userId: string; email: string; token: string };
let patientId: string;
let support: PlatformSessionInfo;
let platformOwner: PlatformSessionInfo;

const body = (over: Record<string, unknown> = {}) => ({
  user_id: receptionist.userId,
  mode: 'full',
  ticket_reference: 'TICKET-F1',
  reason: 'Fix a booking the receptionist cannot edit',
  minutes: 20,
  ...over,
});
const start = (who: PlatformSessionInfo, payload: object = body()) =>
  request(app).post(`${PLATFORM_API}/tenants/${ctx.organizationId}/support-sessions`).set(platformBearer(who.token)).send(payload);
const approve = (id: string, token = ownerToken) => request(app).post(`${API}/support-access/sessions/${id}/approve`).set(bearer(token));
const decline = (id: string) => request(app).post(`${API}/support-access/sessions/${id}/decline`).set(bearer(ownerToken));
const codeOf = (url: string) => decodeURIComponent(new URL(url).hash.replace('#code=', ''));

const clear = async () => {
  await prisma.supportSession.updateMany({ where: { status: { in: ['active', 'pending'] } }, data: { status: 'ended', ended_by: 'operator', ended_at: new Date() } });
  for (const pattern of ['support:handoff:*', 'support-session:*', '*support-exchange*']) {
    const keys = await redis.keys(pattern);
    if (keys.length) await redis.del(...keys);
  }
};

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  await startAudit();
  ctx = await seedOrgBranchAdmin();
  ownerToken = await loginAs(app);
  receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
  patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-FULL-1', first_name: 'Nour', last_name: 'Full', phone: '+966500003001', phone_normalized: '+966500003001' } })).id;
  support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
  platformOwner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  for (const session of [support, platformOwner]) await stepUp(app, session);
});
beforeEach(async () => {
  setLimitOverride('support-exchange', 10_000);
  await clear();
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { support_access: 'allowed_with_notice' } });
  await prisma.user.update({ where: { id: receptionist.userId }, data: { status: 'active' } });
});
afterEach(() => {
  mutable.PLATFORM_ALLOWED_IPS = savedIps;
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  setLimitOverride('support-exchange', undefined);
  await clear();
  await disconnectDb();
});

describe('who may ask, and for whom', () => {
  it('refuses a full session from platform support (403) and accepts it from a platform owner', async () => {
    expect((await start(support)).status).toBe(403);
    const ok = await start(platformOwner);
    expect(ok.status).toBe(201);
    expect(ok.body.data.status).toBe('pending');
    expect(ok.body.data.mode).toBe('full');
  });

  it('refuses a target who holds the Owner role (422 support_target_invalid)', async () => {
    const owner = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId, user_roles: { some: { role_id: ctx.roleId } } } });
    const res = await start(platformOwner, body({ user_id: owner.id }));
    expect(res.status).toBe(422);
    expect(res.body.message).toBe('The chosen user cannot be used for this support session');
  });

  it('answers 409 no_active_owner when nobody can approve', async () => {
    const owners = await prisma.user.findMany({ where: { organization_id: ctx.organizationId, user_roles: { some: { role_id: ctx.roleId } } }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: owners.map((o) => o.id) } }, data: { status: 'inactive' } });
    try {
      const res = await start(platformOwner);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This clinic has no active owner to approve the session');
    } finally {
      await prisma.user.updateMany({ where: { id: { in: owners.map((o) => o.id) } }, data: { status: 'active' } });
    }
  });
});

describe('pending, approve, decline', () => {
  it('stays pending and cannot be opened until approved', async () => {
    const id = (await start(platformOwner)).body.data.id as string;
    const row = await prisma.supportSession.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('pending');
    expect(row.expires_at).toBeNull();
    const opened = await request(app).post(`${PLATFORM_API}/support-sessions/${id}/open`).set(platformBearer(platformOwner.token));
    expect(opened.status).toBe(409);
  });

  it('approval starts the clock from the approval, once; writes then work and name the operator', async () => {
    const id = (await start(platformOwner)).body.data.id as string;
    await prisma.supportSession.update({ where: { id }, data: { requested_at: new Date(Date.now() - 10 * 60_000) } });
    const before = Date.now();
    const approved = await approve(id);
    expect(approved.status).toBe(200);
    const row = await prisma.supportSession.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('active');
    expect(row.approved_by_user_id).not.toBeNull();
    expect(row.expires_at!.getTime()).toBeGreaterThanOrEqual(before + 20 * 60_000 - 5_000);
    expect((await approve(id)).status).toBe(409);

    const opened = await request(app).post(`${PLATFORM_API}/support-sessions/${id}/open`).set(platformBearer(platformOwner.token));
    const swapped = await request(app).post(`${API}/auth/support-session`).send({ code: codeOf(opened.body.data.url) });
    const token = swapped.body.data.token as string;
    const patientVersion = (await request(app).get(`${API}/patients/${patientId}`).set(bearer(token))).body.data.updated_at as string;
    const write = await request(app).put(`${API}/patients/${patientId}`).set(bearer(token)).send({ first_name: 'Nora', expected_updated_at: patientVersion });
    expect(write.status).toBe(200);
    const entry = await waitForAudit({ support_session_id: id, entity_type: 'patient', entity_id: patientId });
    expect(entry.impersonator_id).toBe(platformOwner.admin.id);
  });

  it('decline starts nothing and is recorded for the operator (platform audit and the sessions list)', async () => {
    const id = (await start(platformOwner)).body.data.id as string;
    expect((await decline(id)).body.data.status).toBe('declined');
    const list = await request(app).get(`${PLATFORM_API}/support-sessions?status=declined`).set(platformBearer(platformOwner.token));
    expect(list.body.data.items.map((s: { id: string }) => s.id)).toContain(id);
    await settle();
    const audit = await prisma.platformAuditLog.findFirst({ where: { action: 'support_session.decline', target_id: id } });
    expect(audit).not.toBeNull();
    const opened = await request(app).post(`${PLATFORM_API}/support-sessions/${id}/open`).set(platformBearer(platformOwner.token));
    expect(opened.status).toBe(409);
  });

  it('keeps a participating member’s staff messages out of a full support session (065)', async () => {
    const base = `${API}/staff-chat`;
    const peer = await createUserWithRoles(app, ctx, ['assistant']);
    expect((await request(app).put(`${base}/settings`).set(bearer(ownerToken)).send({ enabled: true })).status).toBe(200);
    for (const member of [receptionist.userId, peer.userId]) {
      expect((await request(app).put(`${base}/members/${member}`).set(bearer(ownerToken)).send({ enabled: true })).status).toBe(200);
    }
    const openedChat = await request(app).post(`${base}/conversations`).set(bearer(receptionist.token)).send({ member_id: peer.userId });
    expect(openedChat.status).toBe(201);
    const messages = `${base}/conversations/${openedChat.body.data.id}/messages`;
    expect((await request(app).get(messages).set(bearer(receptionist.token))).status).toBe(200);

    const started = await start(platformOwner);
    expect(started.status).toBe(201);
    const id = started.body.data.id as string;
    expect((await approve(id)).status).toBe(200);
    const opened = await request(app).post(`${PLATFORM_API}/support-sessions/${id}/open`).set(platformBearer(platformOwner.token));
    const swapped = await request(app).post(`${API}/auth/support-session`).send({ code: codeOf(opened.body.data.url) });
    expect(swapped.status).toBe(200);
    const denied = await request(app).get(messages).set(bearer(swapped.body.data.token));
    expect(denied.status).toBe(403);
    expect(denied.body.error).toMatchObject({ code: 'support_session_forbidden' });
  });

  it('the daily run expires a request left unanswered for 30 minutes', async () => {
    const id = (await start(platformOwner)).body.data.id as string;
    await prisma.supportSession.update({ where: { id }, data: { requested_at: new Date(Date.now() - 31 * 60_000) } });
    await runDaily(new Date());
    expect((await prisma.supportSession.findUniqueOrThrow({ where: { id } })).status).toBe('expired');
    expect((await approve(id)).status).toBe(409);
  });

  it('an Owner deactivated before answering cannot approve, so the request stays unusable', async () => {
    const extra = await createUserWithRoles(app, ctx, ['owner']);
    const id = (await start(platformOwner)).body.data.id as string;
    await prisma.user.update({ where: { id: extra.userId }, data: { status: 'inactive' } });
    const res = await approve(id, extra.token);
    expect([401, 403]).toContain(res.status);
    expect((await prisma.supportSession.findUniqueOrThrow({ where: { id } })).status).toBe('pending');
  });
});
