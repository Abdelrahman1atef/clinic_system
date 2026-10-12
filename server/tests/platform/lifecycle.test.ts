import request from 'supertest';
import type { OrganizationStatus } from '@prisma/client';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, loginWithCookie, bearer, sameSite, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 027 T064 (FR-005–FR-009, MVP v1.22 §25 P10–P14): suspend, reactivate and cancel from the console — a reason and a fresh
 * code are required, the transitions follow P10, the history row and the platform audit entry are written, a repeat is a
 * no-op, the roles are respected (finance may suspend; only owners cancel and reactivate from cancelled), and the
 * effects reach the clinic: writes refused, queued messages skipped, campaigns cancelled, non-Owner sessions ended.
 */
let ctx: SeededContext;
let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;
let finance: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let clinicToken: string;
let doctor: { userId: string; email: string; token: string };

const act = (session: PlatformSessionInfo, action: string, reason: string | null = 'Unpaid invoices', id: string = ctx.organizationId) =>
  request(app).post(`${PLATFORM_API}/tenants/${id}/${action}`).set(platformBearer(session.token)).send(reason === null ? {} : { reason });
const statusOf = async () => (await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).status;
const setStatus = (status: OrganizationStatus) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { status } });
const history = () => prisma.organizationStatusChange.findMany({ where: { organization_id: ctx.organizationId }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] });

const sessionFor = async (role: 'platform_owner' | 'platform_support' | 'platform_finance' | 'platform_viewer') => {
  const session = await platformSignIn(app, await createAdmin({ role }));
  await stepUp(app, session);
  return session;
};

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  clinicToken = await loginAs(app);
  doctor = await createUserWithRoles(app, ctx, ['doctor']);
  [owner, support, finance, viewer] = [await sessionFor('platform_owner'), await sessionFor('platform_support'), await sessionFor('platform_finance'), await sessionFor('platform_viewer')];
});
beforeEach(async () => {
  await setStatus('active');
  await prisma.organizationStatusChange.deleteMany({ where: { organization_id: ctx.organizationId } }).catch(() => undefined);
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('suspend', () => {
  it('moves an active clinic to suspended with a reason, a history row and an audit entry', async () => {
    const res = await act(finance, 'suspend', 'Unpaid invoices');
    expect(res.status).toBe(200);
    expect(res.body.data.tenant).toMatchObject({ id: ctx.organizationId, status: 'suspended' });
    expect(await statusOf()).toBe('suspended');
    const rows = await history();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ from_status: 'active', to_status: 'suspended', reason: 'Unpaid invoices' });
    expect(rows[0].platform_admin_id).toBeTruthy();
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).status_changed_at).not.toBeNull();
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'tenant.suspend', organization_id: ctx.organizationId }, orderBy: { created_at: 'desc' } });
    expect(entry).toMatchObject({ outcome: 'success', reason: 'Unpaid invoices', role: 'platform_finance' });
  });

  it('works from trialing and past_due as well', async () => {
    for (const from of ['trialing', 'past_due'] as const) {
      await setStatus(from);
      expect((await act(support, 'suspend')).status).toBe(200);
      expect(await statusOf()).toBe('suspended');
    }
  });

  it('repeating it changes nothing: 200, no second history row', async () => {
    await act(support, 'suspend');
    const again = await act(support, 'suspend', 'Again');
    expect(again.status).toBe(200);
    expect(await history()).toHaveLength(1);
  });

  it('refuses a cancelled clinic (invalid transition)', async () => {
    await setStatus('cancelled');
    const res = await act(support, 'suspend');
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/not allowed/i);
    expect(await statusOf()).toBe('cancelled');
  });

  it('needs a reason of 1–500 characters', async () => {
    expect((await act(support, 'suspend', null)).status).toBe(400);
    expect((await act(support, 'suspend', '')).status).toBe(400);
    expect((await act(support, 'suspend', 'x'.repeat(501))).status).toBe(400);
    expect((await act(support, 'suspend', 'x'.repeat(500))).status).toBe(200);
  });

  it('needs a fresh authenticator code', async () => {
    const plain = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    const res = await act(plain, 'suspend');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'step_up_required' });
    expect(await statusOf()).toBe('active');
  });

  it('answers 404 for an unknown clinic', async () => {
    expect((await act(owner, 'suspend', 'x', '00000000-0000-4000-8000-000000000001')).status).toBe(404);
  });
});

describe('reactivate', () => {
  it('returns a suspended clinic to active (support, finance and owners may)', async () => {
    for (const session of [support, finance, owner]) {
      await setStatus('suspended');
      expect((await act(session, 'reactivate', 'Paid')).status).toBe(200);
      expect(await statusOf()).toBe('active');
    }
    expect((await history()).at(-1)).toMatchObject({ from_status: 'suspended', to_status: 'active', reason: 'Paid' });
  });

  it('returns a cancelled clinic to active only for owners', async () => {
    await setStatus('cancelled');
    for (const session of [support, finance]) {
      const res = await act(session, 'reactivate', 'Mistake');
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/role does not allow/i);
    }
    expect(await statusOf()).toBe('cancelled');
    expect((await act(owner, 'reactivate', 'Mistake')).status).toBe(200);
    expect(await statusOf()).toBe('active');
  });

  it('is a no-op on an active clinic and invalid from trialing or past_due', async () => {
    expect((await act(owner, 'reactivate')).status).toBe(200);
    expect(await history()).toHaveLength(0);
    for (const from of ['trialing', 'past_due'] as const) {
      await setStatus(from);
      expect((await act(owner, 'reactivate')).status).toBe(409);
    }
  });
});

describe('cancel', () => {
  it('is for owners only', async () => {
    for (const session of [support, finance, viewer]) expect((await act(session, 'cancel')).status).toBe(403);
    expect(await statusOf()).toBe('active');
    expect((await act(owner, 'cancel', 'Contract ended')).status).toBe(200);
    expect(await statusOf()).toBe('cancelled');
    expect((await history())[0]).toMatchObject({ from_status: 'active', to_status: 'cancelled', reason: 'Contract ended' });
  });

  it('works from every other status and repeating it is a no-op', async () => {
    for (const from of ['trialing', 'active', 'past_due', 'suspended'] as const) {
      await setStatus(from);
      expect((await act(owner, 'cancel')).status).toBe(200);
      expect(await statusOf()).toBe('cancelled');
    }
    const before = (await history()).length;
    expect((await act(owner, 'cancel')).status).toBe(200);
    expect(await history()).toHaveLength(before);
  });

  it('ends every non-Owner session at once and keeps the Owner\'s', async () => {
    const doctorSession = await loginWithCookie(app, doctor.email);
    const ownerSession = await loginWithCookie(app);
    expect((await request(app).get('/api/v1/patients').set(bearer(doctorSession.token))).status).toBe(200);
    await act(owner, 'cancel');
    const doctorRead = await request(app).get('/api/v1/patients').set(bearer(doctorSession.token));
    expect(doctorRead.status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').set(sameSite()).set('Cookie', doctorSession.cookie)).status).toBe(401);
    expect((await request(app).get('/api/v1/patients').set(bearer(ownerSession.token))).status).toBe(200);
  });

  it('cancels running campaigns and skips queued messages', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-LIFE-1', first_name: 'Omar', last_name: 'Saleh', phone: '0501234567', gender: 'male', date_of_birth: new Date('1985-02-01') },
    });
    const filters = { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'x' }] };
    const segment = await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'S', filters, created_by: ctx.userId } });
    const part = { template_id: null, template_name: null, subject: null, body: 'x', variables: [], whatsapp_template_name: null, custom_message: null };
    const sending = await prisma.campaign.create({
      data: { organization_id: ctx.organizationId, segment_id: segment.id, name: 'C1', filters, channel: 'sms', content: { ar: part, en: part }, status: 'sending', scheduled_at: new Date(), started_at: new Date(), created_by: ctx.userId },
    });
    const scheduled = await prisma.campaign.create({
      data: { organization_id: ctx.organizationId, segment_id: segment.id, name: 'C2', filters, channel: 'sms', content: { ar: part, en: part }, status: 'scheduled', scheduled_at: new Date(Date.now() + 3_600_000), created_by: ctx.userId },
    });
    const message = await prisma.message.create({
      data: { branch_id: ctx.branchId, patient_id: patient.id, template_type: 'general', channel: 'sms', recipient: '+966501234567', body: 'Hi', status: 'queued' },
    });
    await act(owner, 'cancel');
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: sending.id } })).toMatchObject({ status: 'cancelled', cancel_reason: 'organization_cancelled' });
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: scheduled.id } })).status).toBe('cancelled');
    expect(await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({ status: 'skipped', error_message: 'message.skip.organization_suspended' });
  });
});

describe('what the clinic sees', () => {
  it('a suspended clinic refuses changes but keeps reading, within the next request', async () => {
    expect((await request(app).patch('/api/v1/users/me/preferences').set(bearer(clinicToken)).send({ chart_style: 'basic' })).status).toBe(200);
    await act(support, 'suspend');
    const write = await request(app).patch('/api/v1/users/me/preferences').set(bearer(clinicToken)).send({ chart_style: 'basic' });
    expect(write.status).toBe(403);
    expect(write.body.message).toMatch(/read-only/i);
    expect((await request(app).get('/api/v1/patients').set(bearer(clinicToken))).status).toBe(200);
    await act(support, 'reactivate', 'Paid');
    expect((await request(app).patch('/api/v1/users/me/preferences').set(bearer(clinicToken)).send({ chart_style: 'basic' })).status).toBe(200);
  });

  it('shows the status history to the console, newest first', async () => {
    await act(support, 'suspend', 'First');
    await act(support, 'reactivate', 'Second');
    const res = await request(app).get(`${PLATFORM_API}/tenants/${ctx.organizationId}/status-history`).set(platformBearer(viewer.token));
    expect((res.body.data.items as Array<{ reason: string }>).map((i) => i.reason).slice(0, 2)).toEqual(['Second', 'First']);
  });
});
