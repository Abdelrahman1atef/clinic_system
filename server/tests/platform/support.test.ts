import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, type SeededContext } from '../setup/auth';
import { waitForAudit, startAudit } from '../setup/audit';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';

/**
 * 027 T090 (FR-033–FR-034, MVP v1.22 §25 P28): support helps a locked-out user — staff search across clinics (metadata
 * only), a reset link to the user's own e-mail, unlock, end sessions; each needs a reason and a fresh code, and leaves an
 * entry in the platform audit log AND the clinic's audit log naming the administrator.
 */
let ctx: SeededContext;
let support: PlatformSessionInfo;
let finance: PlatformSessionInfo;
let doctor: { userId: string; email: string; token: string };

const search = (q: string, s = support) => request(app).get(`${PLATFORM_API}/staff`).query({ q }).set(platformBearer(s.token));
const act = (action: string, reason: string | null = 'Locked out at the front desk', s = support, id = doctor.userId) =>
  request(app).post(`${PLATFORM_API}/staff/${id}/${action}`).set(platformBearer(s.token)).send(reason === null ? {} : { reason });

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  await startAudit();
  ctx = await seedOrgBranchAdmin();
  doctor = await createUserWithRoles(app, ctx, ['doctor']);
  support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
  await stepUp(app, support);
  finance = await platformSignIn(app, await createAdmin({ role: 'platform_finance' }));
  await stepUp(app, finance);
});
beforeEach(() => resetOutbox());
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('staff search', () => {
  it('finds a person by e-mail across organisations — metadata only, at most 20', async () => {
    const res = await search(doctor.email.slice(0, 6));
    expect(res.status).toBe(200);
    const hit = res.body.data.items.find((i: { id: string }) => i.id === doctor.userId);
    expect(hit).toMatchObject({ email: doctor.email, status: 'active', roles: ['doctor'], locked: false, organization: { id: ctx.organizationId } });
    expect(Object.keys(hit).sort()).toEqual(['email', 'id', 'last_login_at', 'locked', 'name', 'organization', 'roles', 'status']);
    expect(res.body.data.items.length).toBeLessThanOrEqual(20);
  });

  it('needs at least three characters and the support permission', async () => {
    expect((await search('ab')).status).toBe(400);
    expect((await search('doctor', finance)).status).toBe(403);
  });
});

describe('support actions', () => {
  it('sends a reset link to the user\'s own address: no password in the request or the answer', async () => {
    const res = await act('reset-link');
    expect(res.status).toBe(200);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe(doctor.email);
    expect(outbox[0].text).toMatch(/reset-password\?token=/);
    expect(JSON.stringify(res.body)).not.toMatch(/password|token/i);
  });

  it('unlocks a locked account', async () => {
    await redis.set(`login:lock:${doctor.userId}`, '1', 'EX', 600);
    expect((await search(doctor.email)).body.data.items.find((i: { id: string }) => i.id === doctor.userId).locked).toBe(true);
    expect((await act('unlock')).status).toBe(200);
    expect((await search(doctor.email)).body.data.items.find((i: { id: string }) => i.id === doctor.userId).locked).toBe(false);
  });

  it('ends every session of the user', async () => {
    const signedIn = await loginAs(app, doctor.email);
    expect((await request(app).get('/api/v1/auth/status').set(bearer(signedIn))).status).toBe(200);
    expect((await act('revoke-sessions')).status).toBe(200);
    expect((await request(app).get('/api/v1/auth/status').set(bearer(signedIn))).status).toBe(401);
  });

  it('needs a reason, the support permission and a fresh code', async () => {
    expect((await act('unlock', null)).status).toBe(400);
    expect((await act('unlock', 'x', finance)).status).toBe(403);
    const fresh = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
    const res = await act('unlock', 'x', fresh);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('step_up_required');
  });

  it('answers 404 for an unknown user', async () => {
    expect((await act('unlock', 'x', support, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('records the action in both logs: platform audit with the reason, clinic audit naming the administrator', async () => {
    await act('unlock', 'Locked after five attempts');
    await settle();
    const platform = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'support.unlock' }, orderBy: { created_at: 'desc' } });
    expect(platform).toMatchObject({ organization_id: ctx.organizationId, outcome: 'success', reason: 'Locked after five attempts' });
    const clinic = await waitForAudit({ organization_id: ctx.organizationId, entity_id: doctor.userId, description: 'support.unlock' });
    expect(clinic.impersonator_id).toBe(platform.platform_admin_id);
    expect(clinic.user_id).toBeNull();
  });
});
