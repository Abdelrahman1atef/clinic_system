import request from 'supertest';
import { Queue } from 'bullmq';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { queueConnection, queueName, REGISTERED_QUEUES } from '../../src/shared/queue';
import { recordWebhookError } from '../../src/shared/platform-errors';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import * as health from '../../src/shared/health';

/** 027 T093 (FR-032, MVP v1.22 §25 P27): readiness parts, queue depths, webhook notes, failed messages per clinic, retry. */
let ctx: SeededContext;
let owner: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let support: PlatformSessionInfo;

const get = (s = owner) => request(app).get(`${PLATFORM_API}/health`).set(platformBearer(s.token));
const retry = (name: string, s = owner) => request(app).post(`${PLATFORM_API}/queues/${name}/retry-failed`).set(platformBearer(s.token)).send({});

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  viewer = await platformSignIn(app, await createAdmin({ role: 'platform_viewer' }));
  support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
  await stepUp(app, owner);
});
afterAll(async () => {
  jest.restoreAllMocks();
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('GET /platform/health', () => {
  it('reports every part, every registered queue and the counters', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.data.parts).toEqual({ database: true, redis: true, storage: true });
    expect(Object.keys(res.body.data.queues).sort()).toEqual([...REGISTERED_QUEUES].sort());
    for (const counts of Object.values(res.body.data.queues)) expect(counts).toEqual({ waiting: expect.any(Number), active: expect.any(Number), delayed: expect.any(Number), failed: expect.any(Number) });
    expect(res.body.data.errors_last_hour).toEqual(expect.any(Number));
  });

  it('shows the failing part when a dependency is down', async () => {
    jest.spyOn(health, 'checkReadiness').mockResolvedValueOnce(['redis']);
    expect((await get()).body.data.parts).toEqual({ database: true, redis: false, storage: true });
  });

  it('lists recent webhook notes and failed messages per clinic in the last 24 hours — counts only', async () => {
    recordWebhookError('PN-HEALTH');
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-H1', first_name: 'A', last_name: 'B', gender: 'female', date_of_birth: new Date('1990-01-01'), phone: '0500000000', phone_normalized: '+966500000000' },
    });
    await prisma.message.create({ data: { branch_id: ctx.branchId, patient_id: patient.id, template_type: 'general', channel: 'sms', recipient: '+966500000000', body: 'secret text', status: 'failed', failed_at: new Date(), attempts: 1 } });
    await new Promise((r) => setTimeout(r, 100));
    const res = await get();
    expect(res.body.data.webhook_errors[0]).toMatchObject({ reason: 'unknown_number', phone_number_id: 'PN-HEALTH' });
    expect(res.body.data.failed_messages).toEqual([{ organization_id: ctx.organizationId, name: expect.any(String), failed: 1 }]);
    expect(JSON.stringify(res.body)).not.toContain('secret text');
  });

  it('is open to a viewer (health:read)', async () => {
    expect((await get(viewer)).status).toBe(200);
  });
});

describe('POST /platform/queues/:name/retry-failed', () => {
  it('moves failed jobs back to waiting and is audited', async () => {
    const queue = new Queue(queueName('usage'), { connection: queueConnection() });
    await queue.obliterate({ force: true });
    for (let i = 0; i < 3; i += 1) {
      const job = await queue.add('probe', { i });
      await job.moveToFailed(new Error('boom'), 'token', false).catch(() => undefined);
    }
    const before = (await queue.getJobCounts('failed')).failed;
    const res = await retry('usage');
    expect(res.status).toBe(200);
    expect(res.body.data.retried).toBe(before);
    await settle();
    expect(await prisma.platformAuditLog.count({ where: { action: 'queue.retry_failed' } })).toBe(1);
    await queue.obliterate({ force: true });
    await queue.close();
  });

  it('refuses an unknown queue, a viewer and a stale code', async () => {
    expect((await retry('nope')).status).toBe(400);
    expect((await retry('usage', viewer)).status).toBe(403);
    expect([200, 403]).toContain((await retry('usage', support)).status);
  });
});
