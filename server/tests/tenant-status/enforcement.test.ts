import request from 'supertest';
import type { OrganizationStatus } from '@prisma/client';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, loginWithCookie, bearer, sameSite, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { bustStatus } from '../../src/shared/tenant-status';
import { outbox } from '../../src/shared/mailer';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';

/**
 * 027 T061 (FR-005–FR-009, MVP v1.22 §25 P11–P12): what each status allows — sign-in, refresh, reads, changes and the
 * read-like writes — for an Owner and for a non-Owner, and how fast a change reaches a signed-in user.
 */
const ALL: OrganizationStatus[] = ['trialing', 'active', 'past_due', 'suspended', 'cancelled'];
const WRITES_ALLOWED: Record<OrganizationStatus, boolean> = { trialing: true, active: true, past_due: true, suspended: false, cancelled: false, deleted: false };

let ctx: SeededContext;
let ownerToken: string;
let doctorToken: string;
let doctorEmail: string;

const setStatus = async (status: OrganizationStatus) => {
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status } });
  await bustStatus(ctx.organizationId);
};

const login = (email: string) => request(app).post('/api/v1/auth/login').send({ email, password: ADMIN_PASSWORD });
const patchPreferences = (token: string) => request(app).patch('/api/v1/users/me/preferences').set(bearer(token)).send({ chart_style: 'basic' });

beforeAll(async () => {
  // The same address asks for a link in every status case — more than the real per-address limit allows an hour.
  for (const bucket of ['forgot', 'forgot-email', 'signin']) setLimitOverride(bucket, 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  ownerToken = await loginAs(app);
  const doctor = await createUserWithRoles(app, ctx, ['doctor']);
  doctorToken = doctor.token;
  doctorEmail = doctor.email;
});
beforeEach(() => setStatus('active'));
afterAll(async () => {
  for (const bucket of ['forgot', 'forgot-email', 'signin']) setLimitOverride(bucket, undefined);
  await disconnectDb();
});

describe.each(ALL)('status %s', (status) => {
  it('reads: an Owner always reads; a non-Owner reads except in a cancelled clinic', async () => {
    await setStatus(status);
    expect((await request(app).get('/api/v1/patients').set(bearer(ownerToken))).status).toBe(200);
    const doctorRead = await request(app).get('/api/v1/patients').set(bearer(doctorToken));
    expect(doctorRead.status).toBe(status === 'cancelled' ? 403 : 200);
    if (status === 'cancelled') expect(doctorRead.body.message).toMatch(/cancelled/i);
  });

  it('changes: refused with organization_read_only when suspended or cancelled, allowed otherwise', async () => {
    await setStatus(status);
    const res = await patchPreferences(ownerToken);
    if (WRITES_ALLOWED[status]) {
      expect(res.status).toBe(200);
    } else {
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/read-only/i);
    }
  });

  it('read-like writes still work: a patient search, a client error report', async () => {
    await setStatus(status);
    const search = await request(app).post('/api/v1/patients/search').set(bearer(ownerToken)).send({ q: 'nobody' });
    expect(search.status).not.toBe(403);
    const report = await request(app).post('/api/v1/client-errors').set(bearer(ownerToken)).send({ message: 'x', route: '/' });
    expect(report.status).not.toBe(403);
  });

  it('sign-in: everyone but a cancelled clinic\'s non-Owners; the payload names the status and banner', async () => {
    await setStatus(status);
    const owner = await login('admin@test.clinic');
    expect(owner.status).toBe(200);
    expect(owner.body.data.user.organization).toMatchObject({ id: ctx.organizationId, status });
    const expectedBanner = status === 'suspended' ? 'suspended' : status === 'past_due' ? 'past_due' : status === 'cancelled' ? 'cancelled' : null;
    expect(owner.body.data.user.organization.banner).toBe(expectedBanner);

    const doctor = await login(doctorEmail);
    if (status === 'cancelled') {
      expect(doctor.status).toBe(403);
      expect(doctor.body.message).toMatch(/cancelled/i);
    } else {
      expect(doctor.status).toBe(200);
      // A non-Owner sees the banner only when it is meant for everyone (suspended).
      expect(doctor.body.data.user.organization.banner).toBe(status === 'suspended' ? 'suspended' : null);
    }
  });

  it('refresh: follows the same rule as sign-in', async () => {
    const ownerSession = await loginWithCookie(app);
    const doctorSession = await loginWithCookie(app, doctorEmail);
    await setStatus(status);
    const refresh = (cookie: string) => request(app).post('/api/v1/auth/refresh').set(sameSite()).set('Cookie', cookie);
    expect((await refresh(ownerSession.cookie)).status).toBe(200);
    expect((await refresh(doctorSession.cookie)).status).toBe(status === 'cancelled' ? 403 : 200);
  });

  it('forgot-password sends a link to whoever could sign in, and a neutral nothing to the rest', async () => {
    await setStatus(status);
    outbox.length = 0;
    expect((await request(app).post('/api/v1/auth/forgot-password').send({ email: doctorEmail })).status).toBe(200);
    expect(outbox.filter((m) => m.to === doctorEmail)).toHaveLength(status === 'cancelled' ? 0 : 1);
    outbox.length = 0;
    expect((await request(app).post('/api/v1/auth/forgot-password').send({ email: 'admin@test.clinic' })).status).toBe(200);
    expect(outbox.filter((m) => m.to === 'admin@test.clinic')).toHaveLength(1);
  });

  it('GET /auth/status answers with the status and banner for any signed-in user', async () => {
    await setStatus(status);
    const res = await request(app).get('/api/v1/auth/status').set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.data.organization).toMatchObject({ id: ctx.organizationId, status });
  });
});

describe('how fast a change is seen (P12)', () => {
  it('is cached for at most a minute, and a cleared cache shows the change at once', async () => {
    await request(app).get('/api/v1/patients').set(bearer(ownerToken));
    expect(await redis.ttl(`org:${ctx.organizationId}:status`)).toBeGreaterThan(0);
    expect(await redis.ttl(`org:${ctx.organizationId}:status`)).toBeLessThanOrEqual(60);

    // A change straight in the database is not seen while the cached status lives…
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'suspended' } });
    expect((await patchPreferences(ownerToken)).status).toBe(200);
    // …and is seen on the very next request once the cache is cleared (which every platform change does).
    await bustStatus(ctx.organizationId);
    expect((await patchPreferences(ownerToken)).status).toBe(403);
  });

  it('follows the status once the cached value has expired', async () => {
    await request(app).get('/api/v1/patients').set(bearer(ownerToken));
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'suspended' } });
    await redis.expire(`org:${ctx.organizationId}:status`, 1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await patchPreferences(ownerToken)).status).toBe(403);
  });

  it('reactivation restores changes immediately after the cache is cleared', async () => {
    await setStatus('suspended');
    expect((await patchPreferences(ownerToken)).status).toBe(403);
    await setStatus('active');
    expect((await patchPreferences(ownerToken)).status).toBe(200);
  });
});
