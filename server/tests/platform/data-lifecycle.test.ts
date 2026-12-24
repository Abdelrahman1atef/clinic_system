import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { createAdmin, platformSignIn, platformBearer, stepUp, PLATFORM_API, type PlatformSessionInfo } from '../setup/platform';
import { waitForPlatformAudit } from '../setup/audit';

/**
 * 034 (T011/T020; MVP v1.30 §25 L2, L5–L7, L19): the console's *Data* tab — a whole-clinic export for the Owners,
 * scheduling and cancelling a deletion (step-up, reason, platform audit), and the restore drills.
 */
const DAY = 24 * 60 * 60 * 1000;
let ctx: SeededContext;
let owner: PlatformSessionInfo;
let viewer: PlatformSessionInfo;

const isoDay = (at: Date) => at.toISOString().slice(0, 10);

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  viewer = await platformSignIn(app, await createAdmin({ role: 'platform_viewer' }));
});
afterAll(disconnectDb);

describe('the Data tab', () => {
  it('shows exports, the deletion state, domains and data-request counts to any operator', async () => {
    const res = await request(app).get(`${PLATFORM_API}/tenants/${ctx.organizationId}/data`).set(platformBearer(viewer.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'active', can_schedule_deletion: false, deletion: null, exports: [], domains: [], data_requests: { open: 0, overdue: 0 } });
  });

  it('requests an export for the Owners with step-up, recorded in the platform audit', async () => {
    const path = `${PLATFORM_API}/tenants/${ctx.organizationId}/exports`;
    expect((await request(app).post(path).set(platformBearer(viewer.token))).status).toBe(403);
    expect((await request(app).post(path).set(platformBearer(owner.token))).status).toBe(403);
    await stepUp(app, owner);
    // US-OPS-22: "give a reason and enter your code" — the reason is required and kept in the platform audit.
    expect((await request(app).post(path).set(platformBearer(owner.token))).status).toBe(400);
    const res = await request(app).post(path).set(platformBearer(owner.token)).send({ reason: 'Owner asked by phone' });
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ status: 'queued', requested_by: 'platform' });
    const entry = await waitForPlatformAudit({ action: 'lifecycle.export_request', organization_id: ctx.organizationId, outcome: 'success' });
    expect(entry?.reason).toBe('Owner asked by phone');
    await prisma.tenantExport.updateMany({ where: { organization_id: ctx.organizationId }, data: { status: 'failed' } });
  });

  it('lists a ready export with its size as a number (walk 2026-10-21: the BigInt column broke the tab with a 500)', async () => {
    await prisma.tenantExport.updateMany({
      where: { organization_id: ctx.organizationId },
      data: { status: 'ready', progress: 100, size_bytes: BigInt(122_945), ready_at: new Date(), expires_at: new Date(Date.now() + DAY) },
    });
    const res = await request(app).get(`${PLATFORM_API}/tenants/${ctx.organizationId}/data`).set(platformBearer(viewer.token));
    expect(res.status).toBe(200);
    expect(res.body.data.exports[0]).toMatchObject({ status: 'ready', size_bytes: 122_945, requested_by: 'platform' });
    await prisma.tenantExport.updateMany({ where: { organization_id: ctx.organizationId }, data: { status: 'failed', size_bytes: null } });
  });
});

describe('scheduling a deletion', () => {
  it('refuses an active clinic and a date inside the retention period', async () => {
    await stepUp(app, owner);
    const path = `${PLATFORM_API}/tenants/${ctx.organizationId}/deletion`;
    expect((await request(app).post(path).set(platformBearer(owner.token)).send({ scheduled_for: isoDay(new Date()), reason: 'Contract ended' })).status).toBe(409);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'cancelled', status_changed_at: new Date() } });
    const early = await request(app).post(path).set(platformBearer(owner.token)).send({ scheduled_for: isoDay(new Date()), reason: 'Contract ended' });
    expect(early.status).toBe(422);
  });

  it('schedules after the retention period with a reason, then cancels', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status_changed_at: new Date(Date.now() - 120 * DAY) } });
    await stepUp(app, owner);
    const path = `${PLATFORM_API}/tenants/${ctx.organizationId}/deletion`;
    expect((await request(app).post(path).set(platformBearer(owner.token)).send({ scheduled_for: isoDay(new Date()) })).status).toBe(400);
    // The reason columns hold 300 characters: a longer one is a 400, never a database error (500).
    const long = await request(app).post(path).set(platformBearer(owner.token)).send({ scheduled_for: isoDay(new Date(Date.now() + 10 * DAY)), reason: 'x'.repeat(301) });
    expect(long.status).toBe(400);
    const res = await request(app).post(path).set(platformBearer(owner.token)).send({ scheduled_for: isoDay(new Date(Date.now() + 10 * DAY)), reason: 'Contract ended' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('scheduled');
    const tab = await request(app).get(`${PLATFORM_API}/tenants/${ctx.organizationId}/data`).set(platformBearer(owner.token));
    expect(tab.body.data).toMatchObject({ can_schedule_deletion: false, deletion: { status: 'scheduled' } });
    // #614: the two refusals above are audited under the same action, so without the outcome the poll can answer with a refusal's row.
    const entry = await waitForPlatformAudit({ action: 'lifecycle.deletion_schedule', organization_id: ctx.organizationId, outcome: 'success' });
    expect(entry?.reason ?? JSON.stringify(entry?.changes)).toContain('Contract ended');
    const cancelled = await request(app).delete(path).set(platformBearer(owner.token)).send({ reason: 'Owner asked to wait' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({ status: 'cancelled', cancelled_reason: 'Owner asked to wait' });
  });
});

describe('restore drills', () => {
  it('warns when no drill has passed in 90 days, and records one with step-up', async () => {
    const empty = await request(app).get(`${PLATFORM_API}/restore-drills`).set(platformBearer(viewer.token));
    expect(empty.body.data).toMatchObject({ drills: [], last_passed_on: null, overdue: true });
    expect((await request(app).post(`${PLATFORM_API}/restore-drills`).set(platformBearer(viewer.token)).send({ performed_on: isoDay(new Date()), duration_minutes: 40, result: 'passed' })).status).toBe(403);
    await stepUp(app, owner);
    expect((await request(app).post(`${PLATFORM_API}/restore-drills`).set(platformBearer(owner.token)).send({ performed_on: isoDay(new Date(Date.now() + 2 * DAY)), duration_minutes: 40, result: 'passed' })).status).toBe(400);
    const recorded = await request(app).post(`${PLATFORM_API}/restore-drills`).set(platformBearer(owner.token)).send({ performed_on: isoDay(new Date()), duration_minutes: 40, result: 'passed', notes: 'Restored last night’s backup into staging' });
    expect(recorded.status).toBe(201);
    const after = await request(app).get(`${PLATFORM_API}/restore-drills`).set(platformBearer(viewer.token));
    expect(after.body.data).toMatchObject({ last_passed_on: isoDay(new Date()), overdue: false });
    expect(after.body.data.drills).toHaveLength(1);
  });
});
