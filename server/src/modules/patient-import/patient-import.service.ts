import type { Prisma } from '@prisma/client';
import { AppError, conflict, notFound } from '../../shared/errors';
import { toCsv } from '../../shared/csv';
import * as auditService from '../audit/audit.service';
import { invalidateDashboard, invalidatePrefix, patientPrefix, patientSearchPrefix } from '../../shared/cache';
import * as repo from './patient-import.repository';
import { enqueueApply, orphanReasonOf } from './patient-import.queue';
import {
  recognizeHeader, normalizeRow, checkRowValues, phoneNameKey, nameDobKey, buildIndex, findExistingMatch,
  type HeaderRecognition, type RuleFailure, type RowMatch,
} from './patient-import.rows';
import {
  FAILURE_QUEUE_UNAVAILABLE, IMPORT_COLUMNS, IMPORT_MAX_CELL_LENGTH, IMPORT_MAX_COLUMNS, IMPORT_MAX_ROWS, PREVIEW_EXPIRY_HOURS, UNDO_WINDOW_DAYS,
} from './patient-import.constants';
import { worksIn } from '../branch/branch.service';
import { dateInZone } from '../../shared/time';

export interface Actor {
  id: string;
  organization_id: string;
}

export type RowGroup = 'ready' | 'duplicate' | 'refused';

export type { RowMatch };

export interface StoredRow {
  n: number;
  group: RowGroup;
  incomplete: boolean;
  values: Record<string, string>;
  reasons?: RuleFailure[];
  match?: RowMatch;
  /** Set when the holder ticked this duplicate row to be created anyway (`apply`'s `include_rows`). */
  include?: boolean;
  /** Set once `apply` has processed the row (resumability — a retried job skips these). */
  result?: 'created' | 'skipped' | 'duplicate_since_preview';
  patient_id?: string;
}

const UNDO_WINDOW_MS = UNDO_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const EDIT_GRACE_MS = 2000;

type PatientImportRow = NonNullable<Awaited<ReturnType<typeof repo.findById>>>;

const serialize = (row: PatientImportRow) => {
  const now = Date.now();
  const expired = row.status === 'previewed' && !!row.expires_at && row.expires_at.getTime() < now;
  const undoBase = row.status === 'applied' ? row.applied_at : row.status === 'failed' ? row.created_at : null;
  const withinUndoWindow = !!undoBase && now - undoBase.getTime() <= UNDO_WINDOW_MS;
  return {
    id: row.id,
    branch: row.branch,
    file_name: row.file_name,
    status: row.status,
    failure_reason: row.failure_reason ?? null,
    total_rows: row.total_rows,
    ready_count: row.ready_count,
    incomplete_count: row.incomplete_count,
    duplicate_count: row.duplicate_count,
    refused_count: row.refused_count,
    created_count: row.created_count,
    skipped_count: row.skipped_count,
    removed_count: row.removed_count,
    kept_count: row.kept_count,
    ignored_columns: row.ignored_columns,
    created_by: row.creator,
    applied_by: row.applier,
    undone_by: row.undoer,
    applied_at: row.applied_at,
    undone_at: row.undone_at,
    expires_at: row.expires_at,
    created_at: row.created_at,
    can_apply: row.status === 'previewed' && !expired,
    can_discard: row.status === 'previewed',
    can_undo: (row.status === 'applied' || row.status === 'failed') && withinUndoWindow,
  };
};

export type PatientImportSummary = ReturnType<typeof serialize>;

/**
 * 026 US5: a run that nothing is going to finish says so, instead of "importing" for ever.
 *
 * The read path does this, and not a sweeper in the worker, because the worker is exactly what is missing in the
 * failure this covers - a check that only runs inside the thing that died cannot report that it died. What "nothing is
 * going to finish it" means, and why it is not read from the row's age alone, is `orphanReasonOf`.
 */
const reconcileOrphaned = async <T extends { id: string; status: string; updated_at: Date; failure_reason: string | null }>(rows: T[]): Promise<void> => {
  const applying = rows.filter((row) => row.status === 'applying');
  if (applying.length === 0) return;
  const now = new Date();
  for (const row of applying) {
    // A queue that cannot be read is not evidence of an orphaned run, so it changes nothing here.
    const reason = await orphanReasonOf(row.id, row.updated_at, now).catch(() => null);
    if (!reason) continue;
    await repo.markFailed(row.id, reason);
    row.status = 'failed';
    row.failure_reason = reason;
  }
};

/** `GET /patient-imports` (R31): the import history and the template's column catalogue. */
export const list = async (organization_id: string, skip = 0, take = 20) => {
  const [items, total] = await repo.findMany(organization_id, skip, take);
  await reconcileOrphaned(items);
  return { items: items.map(serialize), total, columns: IMPORT_COLUMNS };
};

export const get = async (id: string, organization_id: string) => {
  const row = await repo.findById(id, organization_id);
  if (!row) throw notFound('errors.not_found');
  await reconcileOrphaned([row]);
  return serialize(row);
};

// ---- preview (FR-045, FR-046) ---------------------------------------------------------------------------------

export interface PreviewInput {
  branch_id: string;
  file_name: string;
  header: string[];
  rows: string[][];
}

const fieldError = (status: number, key: string, field: string) => new AppError(status, key, [{ field, key }]);

/**
 * Audit 2026-10-19 (A3-2): the duplicate look-up binds one value per phone and national id and three per name + date of
 * birth — a 10 000-row file passed Postgres's 32 767 bind limit in one query and the preview failed. Looked up in
 * batches of 2 000 per kind instead (at most ~10 000 binds a query), merged by patient.
 */
const CANDIDATE_BATCH = 2000;
const duplicateCandidatesInBatches = async (
  organization_id: string,
  phones: string[],
  nationalIds: string[],
  nameDobs: { first_name: string; last_name: string; date_of_birth: string }[]
) => {
  const rounds = Math.ceil(Math.max(phones.length, nationalIds.length, nameDobs.length) / CANDIDATE_BATCH);
  const byId = new Map<string, repo.DuplicateCandidate>();
  for (let i = 0; i < rounds; i += 1) {
    const slice = <T>(list: T[]) => list.slice(i * CANDIDATE_BATCH, (i + 1) * CANDIDATE_BATCH);
    for (const c of await repo.findDuplicateCandidates(organization_id, slice(phones), slice(nationalIds), slice(nameDobs))) byId.set(c.id, c);
  }
  return [...byId.values()];
};

/**
 * `POST /patient-imports` (FR-045, FR-046, §7 rules 15–16): check every row, sort it, and store the result. 048 (MVP v1.46
 * §7 rule 15): the rows' dates are bounded by the clinic's today in its time zone, worked out once from `now`.
 */
export const previewImport = async (input: PreviewInput, actor: Actor, now = new Date()): Promise<PatientImportSummary> => {
  if (!Array.isArray(input.rows) || input.rows.length === 0) throw fieldError(422, 'patient_import.empty', 'rows');
  if (input.rows.length > IMPORT_MAX_ROWS) throw fieldError(422, 'patient_import.too_many_rows', 'rows');
  if (!Array.isArray(input.header) || input.header.length === 0 || input.header.length > IMPORT_MAX_COLUMNS) throw fieldError(422, 'patient_import.missing_columns', 'header');
  for (const row of input.rows) {
    if (row.length > IMPORT_MAX_COLUMNS || row.some((cell) => (cell ?? '').length > IMPORT_MAX_CELL_LENGTH)) throw fieldError(422, 'patient_import.too_many_rows', 'rows');
  }

  const branch = await repo.findBranchOfOrg(input.branch_id, actor.organization_id);
  // 047 (MVP v1.45 §6 rule 35): into a branch the member works in.
  if (!branch || !worksIn(branch.id)) throw notFound('errors.branch_not_found');
  const rowOptions = { country: branch.country, today: dateInZone(now, branch.organization.timezone) };

  const header: HeaderRecognition = recognizeHeader(input.header);
  if (header.missing.length) throw new AppError(422, 'patient_import.missing_columns', { columns: header.missing });

  const checked: StoredRow[] = [];
  const inFilePhoneName = new Map<string, number>();
  const inFileNameDob = new Map<string, number>();
  const phones = new Set<string>();
  const nationalIds = new Set<string>();
  const nameDobs: { first_name: string; last_name: string; date_of_birth: string }[] = [];

  input.rows.forEach((cells, idx) => {
    const n = idx + 2; // the header is row 1
    const values = normalizeRow(header, cells);
    const { incomplete, reasons, canonicalPhone } = checkRowValues(values, rowOptions);
    if (reasons.length > 0) {
      checked.push({ n, group: 'refused', incomplete: false, values, reasons });
      return;
    }
    const pnKey = phoneNameKey(canonicalPhone, values.first_name, values.last_name);
    const ndKey = nameDobKey(values.first_name, values.last_name, values.date_of_birth);
    const byPhoneName = pnKey ? inFilePhoneName.get(pnKey) : undefined;
    const byNameDob = ndKey ? inFileNameDob.get(ndKey) : undefined;
    const matchedRowN = byPhoneName ?? byNameDob;
    if (matchedRowN !== undefined) {
      checked.push({ n, group: 'duplicate', incomplete, values, match: { kind: 'row', row: matchedRowN, by: byPhoneName !== undefined ? 'phone_name' : 'name_dob' } });
      return;
    }
    if (pnKey) inFilePhoneName.set(pnKey, n);
    if (ndKey) inFileNameDob.set(ndKey, n);
    if (canonicalPhone) phones.add(canonicalPhone);
    if (values.national_id) nationalIds.add(values.national_id);
    if (values.date_of_birth) nameDobs.push({ first_name: values.first_name, last_name: values.last_name, date_of_birth: values.date_of_birth });
    checked.push({ n, group: 'ready', incomplete, values });
  });

  const candidates = await duplicateCandidatesInBatches(actor.organization_id, [...phones], [...nationalIds], nameDobs);
  const index = buildIndex(candidates);
  for (const row of checked) {
    if (row.group !== 'ready') continue;
    const { canonicalPhone } = checkRowValues(row.values, rowOptions);
    const match = findExistingMatch(row.values, canonicalPhone, index);
    if (match) {
      row.group = 'duplicate';
      row.match = match;
    }
  }

  const ready = checked.filter((r) => r.group === 'ready');
  const duplicate = checked.filter((r) => r.group === 'duplicate');
  const refused = checked.filter((r) => r.group === 'refused');
  const expires_at = new Date(Date.now() + PREVIEW_EXPIRY_HOURS * 60 * 60 * 1000);

  const created = await repo.create({
    organization_id: actor.organization_id,
    branch_id: input.branch_id,
    file_name: input.file_name.slice(0, 255),
    status: 'previewed',
    total_rows: input.rows.length,
    ready_count: ready.length,
    incomplete_count: ready.filter((r) => r.incomplete).length,
    duplicate_count: duplicate.length,
    refused_count: refused.length,
    ignored_columns: header.ignored,
    rows: checked as unknown as Prisma.InputJsonValue,
    created_by: actor.id,
    expires_at,
  });
  return serialize(created);
};

// ---- rows / CSV (§7 rule 16) ------------------------------------------------------------------------------------

type Translate = (key: string, options?: Record<string, unknown>) => string;

export const rowsOf = async (
  id: string,
  organization_id: string,
  group: RowGroup,
  skip: number,
  take: number
): Promise<{ items: unknown[]; total: number }> => {
  const imp = await repo.findById(id, organization_id);
  if (!imp) throw notFound('errors.not_found');
  if (imp.status !== 'previewed') throw conflict('patient_import.rows_gone');
  const all = ((imp.rows as unknown as StoredRow[]) ?? []).filter((r) => r.group === group);
  return { items: all.slice(skip, skip + take), total: all.length };
};

export const refusedRowsCsv = async (id: string, organization_id: string, t: Translate): Promise<Buffer> => {
  const imp = await repo.findById(id, organization_id);
  if (!imp) throw notFound('errors.not_found');
  if (imp.status !== 'previewed') throw conflict('patient_import.rows_gone');
  const refused = ((imp.rows as unknown as StoredRow[]) ?? []).filter((r) => r.group === 'refused');
  const headers: Record<string, string> = { row: t('patient_import.column_row', { defaultValue: 'Row' }) };
  for (const col of IMPORT_COLUMNS) headers[col.key] = t(`patient_import.column_${col.key}`, { defaultValue: col.heading_en });
  headers.reason = t('patient_import.column_reason', { defaultValue: 'Reason' });
  const csvRows = refused.map((r) => ({
    row: r.n,
    ...Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, r.values[c.key] ?? ''])),
    reason: (r.reasons ?? []).map((f) => t(f.key, { ...(f.params ?? {}), defaultValue: f.key })).join('; '),
  }));
  return toCsv(csvRows, { headers, guardFormulas: true });
};

// ---- discard / apply / undo (R32, FR-047, FR-049, FR-050) --------------------------------------------------------

export const discard = async (id: string, organization_id: string): Promise<PatientImportSummary> => {
  const imp = await repo.findById(id, organization_id);
  if (!imp) throw notFound('errors.not_found');
  if (imp.status !== 'previewed') throw conflict('patient_import.invalid_status');
  const updated = await repo.discard(id);
  return serialize(updated);
};

export const apply = async (id: string, organization_id: string, actor: Actor, include_rows: number[]): Promise<PatientImportSummary> => {
  const imp = await repo.findById(id, organization_id);
  if (!imp) throw notFound('errors.not_found');
  if (imp.status !== 'previewed') throw conflict('patient_import.invalid_status');
  if (imp.expires_at && imp.expires_at.getTime() < Date.now()) throw conflict('patient_import.expired');

  const rows = (imp.rows as unknown as StoredRow[]) ?? [];
  const duplicateNs = new Set(rows.filter((r) => r.group === 'duplicate').map((r) => r.n));
  if (include_rows.some((n) => !duplicateNs.has(n))) throw fieldError(422, 'patient_import.invalid_include_rows', 'include_rows');

  const marked = rows.map((r) => (r.group === 'duplicate' && include_rows.includes(r.n) ? { ...r, include: true } : r));
  const updated = await repo.updateStatus(id, { status: 'applying', rows: marked as unknown as Prisma.InputJsonValue, applied_by: actor.id });
  try {
    await enqueueApply(id);
  } catch (error) {
    // 026 US5: the row was already written `applying`, and the job that would finish it does not exist. Leaving it
    // there is what makes a broken queue look like a slow import; end it with the reason instead, and let the caller
    // see the failure too.
    await repo.markFailed(id, FAILURE_QUEUE_UNAVAILABLE).catch(() => undefined);
    throw error;
  }
  return serialize(updated);
};

export interface KeptPatient {
  patient_id: string;
  patient_number: string;
  name: string;
  reasons: string[];
}

export const undo = async (id: string, organization_id: string, actor: Actor): Promise<{ import: PatientImportSummary; kept: KeptPatient[] }> => {
  const imp = await repo.findById(id, organization_id);
  if (!imp) throw notFound('errors.not_found');
  const undoBase = imp.status === 'applied' ? imp.applied_at : imp.status === 'failed' ? imp.created_at : null;
  if (!undoBase || imp.undone_at) throw conflict('patient_import.undo_not_allowed');
  if (Date.now() - undoBase.getTime() > UNDO_WINDOW_MS) throw conflict('patient_import.undo_not_allowed');

  const patients = await repo.findImportedPatients(id);
  const ids = patients.map((p) => p.id);
  const touches = await repo.findTouches(ids);
  const kept: KeptPatient[] = [];
  const toRemove: typeof patients = [];

  for (const p of patients) {
    const reasons: string[] = [];
    if (touches.appointment.has(p.id)) reasons.push('has_appointments');
    if (touches.waitlist.has(p.id)) reasons.push('has_waitlist');
    if (touches.encounter.has(p.id)) reasons.push('has_encounters');
    if (touches.dental_chart.has(p.id)) reasons.push('has_dental_chart');
    if (touches.plan.has(p.id)) reasons.push('has_plans');
    if (touches.document.has(p.id)) reasons.push('has_documents');
    if (touches.invoice.has(p.id)) reasons.push('has_invoices');
    if (touches.payment.has(p.id)) reasons.push('has_payments');
    if (touches.coverage.has(p.id)) reasons.push('has_coverage');
    if (touches.consent.has(p.id)) reasons.push('has_consent');
    if (touches.message.has(p.id)) reasons.push('has_messages');
    if (touches.intake.has(p.id)) reasons.push('has_intake');
    if (touches.perio.has(p.id)) reasons.push('has_perio');
    if (touches.microbiology.has(p.id)) reasons.push('has_microbiology');
    if (touches.clinical_import.has(p.id)) reasons.push('has_clinical_import');
    if (touches.campaign.has(p.id)) reasons.push('has_campaign');
    if (touches.derm.has(p.id)) reasons.push('has_derm');
    if (touches.prescription.has(p.id)) reasons.push('has_prescriptions');
    if (touches.follow_up_entitlement.has(p.id)) reasons.push('has_follow_up_entitlement');
    if (p.updated_at.getTime() - p.created_at.getTime() > EDIT_GRACE_MS) reasons.push('edited');
    if (reasons.length > 0) kept.push({ patient_id: p.id, patient_number: p.patient_number, name: `${p.first_name} ${p.last_name}`, reasons });
    else toRemove.push(p);
  }

  const removeIds = toRemove.map((p) => p.id);
  if (removeIds.length) {
    // Audit 2026-10-19 (A3-1): the snapshots are read first, the patients deleted, and only then is each removal recorded —
    // a delete refused by a record the checks above missed used to leave a false "deleted" entry per patient.
    const snapshots = new Map<string, unknown>();
    for (const p of toRemove) snapshots.set(p.id, await repo.findPatientSnapshot(p.id));
    await repo.deletePatients(removeIds);
    for (const p of toRemove) {
      const snapshot = snapshots.get(p.id);
      void auditService.record({
        organization_id,
        branch_id: p.branch_id,
        user_id: actor.id,
        action: 'delete',
        entity_type: 'patient',
        entity_id: p.id,
        description: auditService.describe('delete', 'patient', p.id),
        changes: auditService.removal(auditService.sanitize(snapshot as unknown as Record<string, unknown>)),
      });
      void invalidatePrefix(patientPrefix(organization_id, p.id));
    }
  }
  await repo.updateStatus(id, { status: 'undone', undone_at: new Date(), undone_by: actor.id, removed_count: removeIds.length, kept_count: kept.length });
  void auditService.record({
    organization_id,
    branch_id: imp.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'patient_import',
    entity_id: id,
    description: auditService.describe('update', 'patient_import', id),
    changes: { removed_count: { before: 0, after: removeIds.length }, kept_count: { before: 0, after: kept.length } },
  });
  await Promise.all([invalidatePrefix(patientSearchPrefix(organization_id, imp.branch_id)), invalidateDashboard(organization_id, imp.branch_id)]);

  const finalImport = await repo.findById(id, organization_id);
  return { import: serialize(finalImport!), kept };
};
