import { auditQueue, closeAudit, startAuditWorker, reconcileFailedAudit, AUDIT_JOB_OPTIONS, drainAudit } from '../../src/modules/audit/audit.queue';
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
      const job = await auditQueue().add('audit', entry(), { attempts: 1 });
      const deadline = Date.now() + 10_000;
      while (capture.events('audit.write_failed').length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
      expect(capture.events('audit.write_failed')).toEqual([expect.objectContaining({ level: 'error', entity_type: 'patient', attempts: 1 })]);
      expect(await auditQueue().getJobState(job.id as string)).toBe('failed');
    } finally {
      capture.restore();
    }
  });

  it('reconcile puts failed entries back with a fresh set of attempts and skips one another server already moved', async () => {
    const retry = jest.fn().mockResolvedValue(undefined);
    const moved = jest.fn().mockRejectedValue(new Error('Job is not in the failed state'));
    jest.spyOn(auditQueue(), 'getFailed').mockResolvedValue([{ retry }, { retry: moved }, { retry }] as never);
    expect(await reconcileFailedAudit()).toEqual({ retried: 2 });
    expect(retry).toHaveBeenCalledWith('failed', { resetAttemptsMade: true });
  });
});

/**
 * Idempotent write: audit rows are immutable, so a duplicate (a job whose insert committed but whose acknowledgement was lost, the reconcile
 * retry, the direct fallback after a queue error) could never be cleaned up. Every entry carries its row id from the first hand-over.
 */
describe('audit writes are idempotent (AUDT-01)', () => {
  let organizationId: string;
  beforeAll(async () => {
    await resetDb();
    organizationId = (await seedOrgBranchAdmin()).organizationId;
  });
  afterAll(disconnectDb);

  const rows = (id: string) => prisma.auditLog.count({ where: { id } });
  const real = (over: Partial<AuditEntry> = {}) => entry({ organization_id: organizationId, id: randomUUID(), entity_id: randomUUID(), ...over });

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
    await new Promise((r) => setTimeout(r, 1500));
    expect(await prisma.auditLog.count({ where: { entity_id: e.entity_id } })).toBe(1);
  });

  it('the worker running the same entry twice (a retry after a lost acknowledgement) stores one row and the job completes', async () => {
    const e = real();
    startAuditWorker();
    await auditQueue().add('audit', e);
    await auditQueue().add('audit', e);
    const deadline = Date.now() + 10_000;
    while ((await rows(e.id as string)) === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 1000));
    expect(await rows(e.id as string)).toBe(1);
    expect(await auditQueue().getFailedCount()).toBe(0);
  });
});
