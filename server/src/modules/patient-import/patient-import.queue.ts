import type { Prisma } from '@prisma/client';
import { createQueue, createWorker, queueName, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { runAsOrganization } from '../../shared/request-context';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { withBypass } from '../../shared/bypass';
import { organizationsForJob } from '../../shared/jobs';
import { responsibilityHeld } from '../../shared/job-ownership';
import { reportError } from '../../shared/error-tracking';
import { invalidateDashboard, invalidatePrefix, patientSearchPrefix } from '../../shared/cache';
import * as auditService from '../audit/audit.service';
import { BLOOD_TYPE_TO_ENUM, type BloodTypeLiteral } from '../patient/patient.constants';
import { canonicalPhoneOf } from '../patient/patient.rules';
import * as repo from './patient-import.repository';
import { buildIndex, findExistingMatch } from './patient-import.rows';
import type { StoredRow } from './patient-import.service';
import { APPLY_CHUNK_SIZE, APPLY_MAX_ATTEMPTS, APPLY_IDLE_MINUTES, FAILURE_JOB_FAILED, FAILURE_NO_JOB, FAILURE_NO_WORKER } from './patient-import.constants';

/**
 * 026 US5 (R32): the `apply` worker — one job per import (`jobId` = the import id, so enqueueing twice is a no-op),
 * {@link APPLY_MAX_ATTEMPTS} attempts. Chunks of {@link APPLY_CHUNK_SIZE} rows, each its own transaction
 * (`patient-import.repository.ts` `applyChunk` — this module never opens Prisma itself, constitution VI), with the
 * progress (`created_count`, and the row's own `result`) persisted after every chunk so a retried job skips rows
 * already created (resumability) and a final failure leaves `failed` with whatever was created undoable. The hourly
 * `patient-import:cleanup` scheduler discards previews whose `expires_at` has passed (FR-050).
 */
export const PATIENT_IMPORTS_QUEUE = queueName('patient-imports');
export const APPLY_JOB = 'patient-import:apply';
export const CLEANUP_JOB = 'patient-import:cleanup';
export const CLEANUP_PATTERN = '17 * * * *';

let queue: AppQueue<Record<string, unknown>> | null = null;
let worker: AppWorker<Record<string, unknown>> | null = null;

/** What every job on this queue is created with - the queue and its worker both say it, because whichever starts first creates the queue. */
const QUEUE_DEFAULTS = { removeOnComplete: true, removeOnFail: 100 } as const;

export const patientImportsQueue = (): AppQueue<Record<string, unknown>> => {
  if (!queue) queue = createQueue<Record<string, unknown>>(PATIENT_IMPORTS_QUEUE, { ...QUEUE_DEFAULTS });
  return queue;
};

export const enqueueApply = async (importId: string): Promise<void> => {
  const q = patientImportsQueue();
  await q.waitUntilReady();
  await q.add(APPLY_JOB, { id: importId }, { jobId: importId, attempts: APPLY_MAX_ATTEMPTS, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: true, removeOnFail: 100 });
};

export const scheduleCleanup = async (): Promise<void> => {
  await patientImportsQueue().upsertJobScheduler(CLEANUP_JOB, CLEANUP_PATTERN);
};

const LIST_FIELDS = ['allergies', 'chronic_conditions', 'current_medications'];
const STRING_FIELDS = [
  'first_name', 'last_name', 'first_name_ar', 'last_name_ar', 'middle_name', 'middle_name_ar', 'national_id',
  'nationality', 'address', 'city', 'emergency_contact_name', 'emergency_contact_phone', 'emergency_contact_relation',
  'preferred_language', 'occupation', 'medical_notes', 'previous_file_number', 'email', 'phone_secondary', 'whatsapp_number',
];

type BranchInfo = { id: string; organization_id: string; country: string | null };

/**
 * Builds `patient.create`'s data from one checked row's normalised values (R32). `Prisma` is a type-only import
 * (erased at compile time — constitution VI, `layering.test.ts`): this module never touches a Prisma value itself,
 * only `patient-import.repository.ts` does (`applyChunk`).
 */
const patientDataFrom = (row: StoredRow, branch: BranchInfo, patient_number: string, import_id: string, created_by: string): Prisma.PatientUncheckedCreateInput => {
  const v = row.values;
  const phone_normalized = v.phone ? canonicalPhoneOf(v.phone, branch.country) : null;
  const phone_secondary_normalized = v.phone_secondary ? canonicalPhoneOf(v.phone_secondary, branch.country) : null;
  const whatsapp_normalized = v.whatsapp_number ? canonicalPhoneOf(v.whatsapp_number, branch.country) : null;
  const data: Record<string, unknown> = {
    branch_id: branch.id,
    patient_number,
    first_name: v.first_name,
    last_name: v.last_name,
    phone: v.phone,
    phone_normalized,
    phone_secondary_normalized,
    whatsapp_normalized,
    import_id,
    created_by,
    registration_date: v.registration_date ? new Date(`${v.registration_date}T00:00:00.000Z`) : new Date(),
  };
  for (const field of STRING_FIELDS) {
    if (v[field]) data[field] = field === 'nationality' ? v[field].toUpperCase() : v[field];
  }
  for (const field of LIST_FIELDS) {
    if (v[field]) data[field] = v[field].split(';').filter(Boolean);
  }
  // 053 phase 1b (MVP v1.51 §7, §28 RX21): an imported patient with allergies is `listed`; without, `unknown` (the default).
  if (Array.isArray(data.allergies) && data.allergies.length > 0) data.allergy_status = 'listed';
  if (v.date_of_birth) data.date_of_birth = new Date(`${v.date_of_birth}T00:00:00.000Z`);
  if (v.gender) data.gender = v.gender;
  if (v.blood_type) data.blood_type = BLOOD_TYPE_TO_ENUM[v.blood_type as BloodTypeLiteral];
  if (v.referral_source) data.referral_source = v.referral_source;
  return data as Prisma.PatientUncheckedCreateInput;
};

/** Processes one `apply` job (exported so tests can call it directly, without a worker). */
export const processApply = async (importId: string): Promise<void> => {
  // 028: the job knows only the import id — its organisation is read through the bypass client, then the work runs as it.
  const owner = await withBypass('patient-import-owner', (client) => client.patientImport.findUnique({ where: { id: importId }, select: { organization_id: true } }));
  if (!owner) return;
  await runAsOrganization(owner.organization_id, () => applyImport(importId));
};

const applyImport = async (importId: string): Promise<void> => {
  const imp = await repo.findRaw(importId);
  if (!imp) return;
  if (imp.status !== 'applying') {
    // 026 US5: this job running is the proof that something is running the queue, which is exactly what the sweep
    // concluded was not happening when it ended the row. Re-open it and do the work rather than dropping an import
    // that a check was early about.
    if (imp.status !== 'failed' || (imp.failure_reason !== FAILURE_NO_WORKER && imp.failure_reason !== FAILURE_NO_JOB)) return;
    await repo.reopenOrphaned(importId, imp.failure_reason);
  }
  const branchDetails = await repo.findBranchDetails(imp.branch_id);
  if (!branchDetails) return;
  const branch: BranchInfo = { id: imp.branch_id, organization_id: branchDetails.organization_id, country: branchDetails.country };

  let rows = (imp.rows as unknown as StoredRow[]) ?? [];
  const toCreate = rows.filter((r) => r.result === undefined && (r.group === 'ready' || (r.group === 'duplicate' && r.include === true)));
  let createdCount = rows.filter((r) => r.result === 'created').length;

  for (let i = 0; i < toCreate.length; i += APPLY_CHUNK_SIZE) {
    const chunk = toCreate.slice(i, i + APPLY_CHUNK_SIZE);
    const readyChunk = chunk.filter((r) => r.group === 'ready');
    const phones = [...new Set(readyChunk.map((r) => (r.values.phone ? canonicalPhoneOf(r.values.phone, branch.country) : null)).filter((p): p is string => !!p))];
    const nationalIds = [...new Set(readyChunk.map((r) => r.values.national_id).filter((v): v is string => !!v))];
    const nameDobs = readyChunk.filter((r) => r.values.date_of_birth).map((r) => ({ first_name: r.values.first_name, last_name: r.values.last_name, date_of_birth: r.values.date_of_birth }));
    const candidates = readyChunk.length ? await repo.findDuplicateCandidates(branch.organization_id, phones, nationalIds, nameDobs, importId) : [];
    const index = buildIndex(candidates);
    const matchOf = (row: StoredRow) => {
      const canonical = row.values.phone ? canonicalPhoneOf(row.values.phone, branch.country) : null;
      return findExistingMatch(row.values, canonical, index) !== null;
    };

    // Audit 2026-10-19 (AUD-15): the chunk's results are saved with its patients, in its transaction.
    let nextRows = rows;
    let nextCreated = createdCount;
    const chunkResults = await repo.applyChunk(
      chunk,
      branch.organization_id,
      branchDetails.organization.patient_number_prefix,
      matchOf,
      (row, patient_number) => patientDataFrom(row, branch, patient_number, importId, imp.applied_by ?? imp.created_by),
      importId,
      (results) => {
        nextRows = rows.map((row) => {
          const found = results.find((c) => c.n === row.n);
          return found ? { ...row, result: found.result, patient_id: found.patient_id } : row;
        });
        nextCreated = createdCount + results.filter((c) => c.result === 'created').length;
        return { rows: nextRows, created_count: nextCreated };
      }
    );

    for (const r of chunkResults) {
      if (r.result === 'created' && r.patient_id) {
        void auditService.record({
          organization_id: branch.organization_id,
          branch_id: imp.branch_id,
          user_id: imp.applied_by ?? imp.created_by,
          action: 'create',
          entity_type: 'patient',
          entity_id: r.patient_id,
          description: 'import',
        });
      }
    }

    rows = nextRows;
    createdCount = nextCreated;
  }

  const skippedUnticked = rows.filter((r) => r.group === 'duplicate' && r.include !== true).length;
  const skippedDuplicateSincePreview = rows.filter((r) => r.result === 'duplicate_since_preview').length;
  await repo.finalizeApplied(importId, skippedUnticked + skippedDuplicateSincePreview);
  void auditService.record({
    organization_id: branch.organization_id,
    branch_id: imp.branch_id,
    user_id: imp.applied_by ?? imp.created_by,
    action: 'update',
    entity_type: 'patient_import',
    entity_id: importId,
    description: auditService.describe('update', 'patient_import', importId),
    changes: { created_count: { before: 0, after: createdCount }, status: { before: 'applying', after: 'applied' } },
  });
  await Promise.all([invalidatePrefix(patientSearchPrefix(branch.organization_id, imp.branch_id)), invalidateDashboard(branch.organization_id, imp.branch_id)]);
};

/**
 * 026 US5: why nothing is going to finish this import - or `null` when something may.
 *
 * The state this answers is the one a holder actually hit: the row is written `applying` by the request, and the job
 * that would finish it is a separate process. When that process is not running - never started, stopped after its
 * restarts, or killed mid-chunk - nothing else in the system ever touches the row again, so the history showed
 * "importing" with zero created and no reason, for every file, for ever.
 *
 * What it deliberately does **not** do is infer that from a timestamp. Age alone cannot tell a dead worker from a busy
 * one: the queue runs one job at a time, so a run waiting behind other imports, or sitting between two retry attempts,
 * goes just as quiet as an abandoned one. So age only decides which rows are worth asking about, and the answer comes
 * from two facts the system actually holds:
 *
 *   * the queue has no job for this import at all (`no_job`) - there is nothing left to run it;
 *   * the queue has the job, but no live process holds the import queue's ownership claim (`no_worker`) - the job is
 *     waiting for a worker that is not there. A busy worker keeps renewing that claim every 20 seconds, so it is the
 *     one signal that separates "waiting its turn" from "nobody is coming".
 *
 * When the job is queued and its owner is alive, this says nothing: it cannot tell a slow worker from a stuck one, and
 * a check that reports a fact it has not established is the defect this whole change exists to remove.
 */
export const orphanReasonOf = async (id: string, updatedAt: Date, now: Date = new Date()): Promise<string | null> => {
  if (now.getTime() - updatedAt.getTime() < APPLY_IDLE_MINUTES * 60_000) return null;
  const job = await patientImportsQueue().getJob(id);
  if (!job) return FAILURE_NO_JOB;
  return (await responsibilityHeld('patient-imports')) === false ? FAILURE_NO_WORKER : null;
};

/**
 * The hourly cleanup (FR-050): previews whose `expires_at` has passed are discarded.
 *
 * Orphaned runs are deliberately **not** ended here. This runs in the worker, and a live worker holds the import
 * queue's ownership claim for as long as it lives - so `orphanReasonOf` could never answer `no_worker` from inside it,
 * and a sweep placed here would see only `no_job`. The read path (`list`, `get` → `reconcileOrphaned`) is the only
 * mechanism, and it is the right one: the worker is the thing that is missing in the failure that mechanism reports.
 */
export const runCleanup = async (now: Date = new Date()): Promise<{ discarded: number }> => {
  let discarded = 0;
  // 028: per organisation (row-level security), listed through the bypass client.
  for (const { id: organizationId } of await organizationsForJob({ select: { id: true } })) {
    discarded += await runAsOrganization(organizationId, async () => {
      const expired = await repo.findExpiredPreviews(now);
      if (expired.length === 0) return 0;
      await repo.discardExpired(expired.map((e) => e.id));
      return expired.length;
    });
  }
  return { discarded };
};

const run = async (job: QueueJob<Record<string, unknown>>) => {
  if (job.name === APPLY_JOB) {
    await processApply((job.data as { id: string }).id);
  } else if (job.name === CLEANUP_JOB) {
    await runCleanup();
  }
};

/** Marks the import `failed` after the last attempt gives up (R32; exported for `tests/patient-imports/apply.test.ts`). */
export const onFailed = async (job: QueueJob<Record<string, unknown>> | undefined, err?: Error) => {
  const maxAttempts = job?.opts?.attempts ?? 1;
  if (job?.name === APPLY_JOB && (job?.attemptsMade ?? 0) >= maxAttempts) {
    const importId = job.data.id as string;
    await withBypass('patient-import-owner', (client) => client.patientImport.findUnique({ where: { id: importId }, select: { organization_id: true } }))
      .then((owner) => (owner ? runAsOrganization(owner.organization_id, () => repo.markFailed(importId, FAILURE_JOB_FAILED)) : undefined))
      .catch(() => undefined);
    void reportError(err ?? new Error('patient-import job failed without an error'), { extra: { queue: 'patient-import', jobId: job?.id } });
  }
};

export const startPatientImportJobs = async (): Promise<AppWorker<Record<string, unknown>>> => {
  await scheduleCleanup();
  if (!worker) {
    worker = instrumentWorker(createWorker<Record<string, unknown>>(PATIENT_IMPORTS_QUEUE, withJobContext(run), { concurrency: 1, queueDefaults: { ...QUEUE_DEFAULTS } }), 'patient-imports');
    worker.on('failed', (job, err) => void onFailed(job, err));
  }
  return worker;
};

export const closePatientImportJobs = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
