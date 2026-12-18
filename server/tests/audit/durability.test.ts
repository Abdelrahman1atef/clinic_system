import { auditQueue, closeAudit, startAuditWorker, reconcileFailedAudit, AUDIT_JOB_OPTIONS, MAX_RECONCILE_ROUNDS, drainAudit } from '../../src/modules/audit/audit.queue';
import * as auditRepository from '../../src/modules/audit/audit.repository';
import { record, type AuditEntry } from '../../src/modules/audit/audit.service';
import { captureLogs } from '../setup/log-capture';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { randomUUID } from 'crypto';

/**
 * Audit AUDT-01 (2026-11-10 coverage check): the audit trail must not drop silently. A write that neither Redis nor the database takes is an
 * alerting event (`audit.entry_lost`, rule obs-audit-lost); a queued entry whose retries are used up is kept for 14 days and retried by the
 * reconcile run instead of being discarded after 100 newer failures; the last failed attempt raises `audit.write_failed`.
 */
const entry = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  organization_id: '00000000-0000-4000-8000-000000000001',
  user_id: null,
  action: 'update',
  entity_type: 'patient',
  entity_id: '00000000-0000-4000-8000-000000000002',
  description: 'update patient',
  changes: { phone: { before: '0501111111', after: '0502222222' } },
  ...over,
});

afterEach(async () => {
  jest.restoreAllMocks();
  await drainAudit();
  await closeAudit();
});

describe('audit durability (AUDT-01)', () => {
  it('keeps a job that used up its attempts for two weeks and allows ten attempts', () => {
    expect(AUDIT_JOB_OPTIONS.attempts).toBeGreaterThanOrEqual(10);
    expect(AUDIT_JOB_OPTIONS.removeOnFail).toEqual({ age: 14 * 24 * 3600 });
  });

  it('logs audit.entry_lost (and never the changes) when neither the queue nor the database takes the entry', async () => {
    const capture = captureLogs();
    try {
      jest.spyOn(auditQueue(), 'add').mockRejectedValue(new Error('redis down'));
      jest.spyOn(auditRepository, 'create').mockRejectedValue(new Error('database down'));
      await record(entry());
      const lost = capture.events('audit.entry_lost');
      expect(lost).toEqual([expect.objectContaining({ level: 'error', entity_type: 'patient', action: 'update', entity_id: '00000000-0000-4000-8000-000000000002' })]);
      expect(capture.text()).not.toContain('0502222222');
    } finally {
      capture.restore();
    }
  });

  it('logs audit.write_failed on the last attempt and keeps the job in the failed set', async () => {
    const capture = captureLogs();
    try {
      jest.spyOn(auditRepository, 'create').mockRejectedValue(new Error('database down'));
      startAuditWorker();
      const jobId = await auditQueue().add('audit', entry(), { attempts: 1 });
      const deadline = Date.now() + 10_000;
      while (capture.events('audit.write_failed').length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
      expect(capture.events('audit.write_failed')).toEqual([expect.objectContaining({ level: 'error', entity_type: 'patient', attempts: 1 })]);
      expect(await auditQueue().getJobState(jobId as string)).toBe('failed');
    } finally {
      capture.restore();
    }
  });

  it('reconcile puts failed entries back with a fresh set of attempts, counts the round in the payload, and skips one another server already moved', async () => {
    const retryFresh = jest.fn().mockResolvedValue(undefined);
    const moved = jest.fn().mockRejectedValue(new Error('Job is not in the failed state'));
    const queue = auditQueue();
    jest.spyOn(queue, 'getFailed').mockResolvedValue([
      { id: 'a', data: { entity_id: 'a' } },
      { id: 'b', data: { entity_id: 'b' } },
      { id: 'c', data: { entity_id: 'c' } },
    ] as never);
    const requeue = jest.spyOn(queue, 'retryFailedFresh').mockImplementationOnce(retryFresh).mockImplementationOnce(moved).mockImplementationOnce(retryFresh);
    expect(await reconcileFailedAudit()).toEqual({ retried: 2 });
    // The round is carried in the payload, written by the requeue itself: the first requeue takes the job from no round to round one.
    expect(requeue).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), expect.any(Function));
    const transform = requeue.mock.calls[0][1] as unknown as (data: { entity_id: string }) => { reconcile_rounds: number };
    expect(transform({ entity_id: 'a' })).toEqual({ entity_id: 'a', reconcile_rounds: 1 });
    // And a job another server already moved is skipped, not counted.
    expect(retryFresh).toHaveBeenCalledTimes(2);
  });

  it('reconcile gives up on a job that failed through MAX_RECONCILE_ROUNDS rounds (it stays failed for a person, no endless alert)', async () => {
    const queue = auditQueue();
    // Both directions in one case: the job at the limit is left alone, the one a round below it is requeued. The guard reads the payload, not the backend's
    // attempt counter - pg-boss resets that on every requeue, so a guard written on it would loop forever here.
    jest.spyOn(queue, 'getFailed').mockResolvedValue([
      { id: 'at-limit', data: { entity_id: 'x', reconcile_rounds: MAX_RECONCILE_ROUNDS } },
      { id: 'below', data: { entity_id: 'y', reconcile_rounds: MAX_RECONCILE_ROUNDS - 1 } },
    ] as never);
    const requeue = jest.spyOn(queue, 'retryFailedFresh').mockResolvedValue(undefined);
    expect(await reconcileFailedAudit()).toEqual({ retried: 1 });
    expect(requeue).toHaveBeenCalledTimes(1);
    expect(requeue.mock.calls[0][0]).toEqual(expect.objectContaining({ id: 'below' }));
  });
});

/**
 * Idempotent write: audit rows are immutable, so a duplicate (a job whose insert committed but whose acknowledgement was lost, the reconcile
 * retry, the direct fallback after a queue error) could never be cleaned up. Every entry carries its row id from the first hand-over.
 */
describe('audit writes are idempotent (AUDT-01)', () => {
  let organizationId: string;
  let actorId: string;
  beforeAll(async () => {
    await resetDb();
    const seeded = await seedOrgBranchAdmin();
    organizationId = seeded.organizationId;
    actorId = seeded.userId;
  });
  afterAll(disconnectDb);

  const rows = (id: string) => prisma.auditLog.count({ where: { id } });
  /** Waits until the queue has nothing waiting, running or delayed (steadier than a fixed sleep under load). */
  const idle = async () => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const c = await auditQueue().getJobCounts('waiting', 'active', 'delayed', 'prioritized');
      if (Object.values(c).every((n) => n === 0) || Date.now() > deadline) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const real = (over: Partial<AuditEntry> = {}) => entry({ organization_id: organizationId, user_id: actorId, id: randomUUID(), entity_id: randomUUID(), ...over });

  it('writing the same entry twice stores one row, the second answers already written', async () => {
    const e = real();
    expect(await auditRepository.create(e as never)).not.toBeNull();
    expect(await auditRepository.create(e as never)).toBeNull();
    expect(await rows(e.id as string)).toBe(1);
  });

  it('an entry without an id still gets its own row each time (self-written callers are unchanged)', async () => {
    const e = real({ id: undefined, entity_id: randomUUID() });
    await auditRepository.create(e as never);
    await auditRepository.create(e as never);
    expect(await prisma.auditLog.count({ where: { entity_id: e.entity_id } })).toBe(2);
  });

  it('record assigns the id before queueing, so the queued job and the direct fallback share it', async () => {
    const add = jest.spyOn(auditQueue(), 'add').mockResolvedValue({} as never);
    const e = real({ id: undefined });
    await record(e);
    const queued = add.mock.calls[0][1] as AuditEntry;
    expect(queued.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('the direct-write fallback stores one row, and the worker processing the same entry afterwards adds none', async () => {
    jest.spyOn(auditQueue(), 'add').mockRejectedValueOnce(new Error('redis timeout after the write'));
    const e = real({ id: undefined });
    await record(e);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { entity_id: e.entity_id } });
    const queuedCopy = { ...e, id: row.id }; // the same entry as the failed `add` may have stored it
    jest.restoreAllMocks();
    startAuditWorker();
    await auditQueue().add('audit', queuedCopy);
    await idle();
    expect(await prisma.auditLog.count({ where: { entity_id: e.entity_id } })).toBe(1);
  });

  it('the worker running the same entry twice (a retry after a lost acknowledgement) stores one row and the job completes', async () => {
    const e = real();
    startAuditWorker();
    await auditQueue().add('audit', e);
    await auditQueue().add('audit', e);
    const deadline = Date.now() + 10_000;
    while ((await rows(e.id as string)) === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    await idle();
    expect(await rows(e.id as string)).toBe(1);
    expect(await auditQueue().getFailedCount()).toBe(0);
  });
});
