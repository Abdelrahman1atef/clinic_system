import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { nextSequenceTx } from '../../shared/sequence';

/**
 * 026 US5 (T052): every Prisma access of the patient-import module. The duplicate check (preview and the apply-time
 * re-check) is a bounded `IN`/tuple-equality query — never `$queryRawUnsafe`, never a template literal built from
 * caller input (`security.test.ts` rule 4) — because the number of candidate values is always the file's row count,
 * never unbounded.
 */

const SUMMARY_INCLUDE = {
  branch: { select: { id: true, name: true, name_ar: true } },
  creator: { select: { id: true, first_name: true, last_name: true } },
  applier: { select: { id: true, first_name: true, last_name: true } },
  undoer: { select: { id: true, first_name: true, last_name: true } },
} as const;

export const create = (data: Prisma.PatientImportUncheckedCreateInput) => prisma.patientImport.create({ data, include: SUMMARY_INCLUDE });

export const findById = (id: string, organization_id: string) =>
  prisma.patientImport.findFirst({ where: { id, organization_id }, include: SUMMARY_INCLUDE });

export const findMany = (organization_id: string, skip: number, take: number) =>
  Promise.all([
    prisma.patientImport.findMany({ where: { organization_id }, skip, take, orderBy: { created_at: 'desc' }, include: SUMMARY_INCLUDE }),
    prisma.patientImport.count({ where: { organization_id } }),
  ]);

export const updateStatus = (id: string, data: Prisma.PatientImportUncheckedUpdateInput) =>
  prisma.patientImport.update({ where: { id }, data, include: SUMMARY_INCLUDE });

/** FR-050: `previewed -> discarded` — rows cleared (the service layer never touches `Prisma.JsonNull` itself). */
export const discard = (id: string) =>
  prisma.patientImport.update({ where: { id }, data: { status: 'discarded', rows: Prisma.JsonNull, expires_at: null }, include: SUMMARY_INCLUDE });

/** R32: progress during `apply` — `created_count` after each chunk. */
export const incrementCreatedCount = (id: string, by: number) => prisma.patientImport.update({ where: { id }, data: { created_count: { increment: by } } });

export const clearRows = (id: string) => prisma.patientImport.update({ where: { id }, data: { rows: Prisma.JsonNull } });

/** FR-050: previews whose `expires_at` has passed (the hourly cleanup job). */
export const findExpiredPreviews = (before: Date) =>
  prisma.patientImport.findMany({ where: { status: 'previewed', expires_at: { lt: before } }, select: { id: true } });

/** R32: discards every expired preview in one statement (the cleanup job never needs the rows back). */
export const discardExpired = (ids: readonly string[]) =>
  prisma.patientImport.updateMany({ where: { id: { in: [...ids] } }, data: { status: 'discarded', rows: Prisma.JsonNull, expires_at: null } });

/** R32: the worker's own read — no organisation scope (the job carries only the import id). */
export const findRaw = (id: string) => prisma.patientImport.findUnique({ where: { id } });

export interface BranchDetails {
  organization_id: string;
  country: string | null;
  organization: { patient_number_prefix: string };
}

export const findBranchDetails = (branch_id: string): Promise<BranchDetails | null> =>
  prisma.branch.findUnique({ where: { id: branch_id }, select: { organization_id: true, country: true, organization: { select: { patient_number_prefix: true } } } });

/**
 * R32: the job's last step — `applied`, rows cleared, the final `skipped_count`.
 *
 * The worker's verdict is the final one: it clears `failure_reason`, so a run that was ended while it waited and then
 * ran to completion cannot land `applied` still carrying the reason it was ended for.
 */
export const finalizeApplied = (id: string, skipped_count: number) =>
  prisma.patientImport.update({ where: { id }, data: { status: 'applied', applied_at: new Date(), skipped_count, rows: Prisma.JsonNull, failure_reason: null } });

/**
 * The job itself is the proof that something is running the queue: a row ended for `reason` while its job waited is
 * put back to `applying` when that job finally starts, so an import is never dropped because a sweep was early.
 */
export const reopenOrphaned = (id: string, reason: string) =>
  prisma.patientImport.updateMany({ where: { id, status: 'failed', failure_reason: reason }, data: { status: 'applying', failure_reason: null } });

/**
 * R32: the run will not be finished — only while still `applying`, so a completed job is never overwritten. `reason` is
 * one of `patient-import.constants.ts`'s `FAILURE_*` codes: without it a holder sees "failed" and has nothing to act on.
 */
export const markFailed = (id: string, reason: string) =>
  prisma.patientImport.updateMany({ where: { id, status: 'applying' }, data: { status: 'failed', failure_reason: reason } });


export interface ChunkRowResult {
  n: number;
  result: 'created' | 'duplicate_since_preview';
  patient_id?: string;
}

/**
 * R32: one chunk, one transaction — every row either skipped as a fresh duplicate (`matchOf` returns one) or created
 * with the next patient number. `matchOf` is pure (`patient-import.rows.ts`); this function is the only place in the
 * module that opens a transaction, so the worker (`patient-import.queue.ts`) never touches Prisma directly.
 *
 * Audit 2026-10-19 (AUD-15): the import's progress (`progress(results)` = the rows with their results and the running
 * count) is saved in the same transaction as the chunk's patients. Saved after the commit, a stop in between left the
 * chunk without results, and the retried job created its patients a second time (the duplicate check leaves out this
 * import's own patients).
 */
export const applyChunk = <T extends { n: number; group: string; values: Record<string, string> }>(
  chunk: readonly T[],
  organization_id: string,
  patient_number_prefix: string,
  matchOf: (row: T) => boolean,
  dataOf: (row: T, patient_number: string) => Prisma.PatientUncheckedCreateInput,
  importId: string,
  progress: (results: ChunkRowResult[]) => { rows: unknown; created_count: number }
): Promise<ChunkRowResult[]> =>
  prisma.$transaction(async (tx) => {
    const results: ChunkRowResult[] = [];
    for (const row of chunk) {
      if (row.group === 'ready' && matchOf(row)) {
        results.push({ n: row.n, result: 'duplicate_since_preview' });
        continue;
      }
      const seq = await nextSequenceTx(tx, organization_id, 'patients');
      const patient_number = `${patient_number_prefix}${String(seq).padStart(5, '0')}`;
      const created = await tx.patient.create({ data: dataOf(row, patient_number) });
      results.push({ n: row.n, result: 'created', patient_id: created.id });
    }
    const saved = progress(results);
    await tx.patientImport.update({ where: { id: importId }, data: { rows: saved.rows as Prisma.InputJsonValue, created_count: saved.created_count } });
    return results;
  });

/** The target branch, with its organisation's time zone (048: the clinic's today bounds the rows' dates). */
export const findBranchOfOrg = (branch_id: string, organization_id: string) =>
  prisma.branch.findFirst({ where: { id: branch_id, organization_id }, select: { id: true, country: true, organization: { select: { timezone: true } } } });

const sqlList = (values: readonly string[]) => Prisma.join(values.map((v) => Prisma.sql`${v}`));

export interface DuplicateCandidate {
  id: string;
  patient_number: string;
  first_name: string;
  last_name: string;
  date_of_birth: Date | null;
  national_id: string | null;
  phone_normalized: string | null;
  status: string;
}

/**
 * The organisation's patients who may be a duplicate of one of the given rows (FR-046): the same canonical phone, the
 * same national id, or the same first + last name and date of birth. Inactive patients count too (§7 rule 3). Empty
 * input answers no candidates without a query.
 */
export const findDuplicateCandidates = async (
  organization_id: string,
  phones: readonly string[],
  nationalIds: readonly string[],
  nameDobs: readonly { first_name: string; last_name: string; date_of_birth: string }[],
  excludeImportId?: string
): Promise<DuplicateCandidate[]> => {
  const conditions: Prisma.Sql[] = [];
  if (phones.length) conditions.push(Prisma.sql`p.phone_normalized IN (${sqlList(phones)})`);
  if (nationalIds.length) conditions.push(Prisma.sql`p.national_id IN (${sqlList(nationalIds)})`);
  if (nameDobs.length) {
    const tuples = nameDobs.map(
      (nd) => Prisma.sql`(lower(${nd.first_name}), lower(${nd.last_name}), ${new Date(`${nd.date_of_birth}T00:00:00.000Z`)}::date)`
    );
    conditions.push(Prisma.sql`(lower(p.first_name), lower(p.last_name), p.date_of_birth) IN (${Prisma.join(tuples)})`);
  }
  if (!conditions.length) return [];
  return prisma.$queryRaw<DuplicateCandidate[]>`
    SELECT p.id, p.patient_number, p.first_name, p.last_name, p.date_of_birth, p.national_id, p.phone_normalized, p.status::text AS status
    FROM patients p JOIN branches b ON b.id = p.branch_id
    WHERE b.organization_id = ${organization_id}::uuid
      ${excludeImportId ? Prisma.sql`AND (p.import_id IS NULL OR p.import_id != ${excludeImportId}::uuid)` : Prisma.empty}
      AND (${Prisma.join(conditions, ' OR ')})`;
};

// ---- undo (R32, FR-049) --------------------------------------------------------------------------------------------

export interface ImportedPatientRow {
  id: string;
  patient_number: string;
  first_name: string;
  last_name: string;
  branch_id: string;
  created_at: Date;
  updated_at: Date;
}

export const findImportedPatients = (import_id: string) =>
  prisma.patient.findMany({
    where: { import_id },
    select: { id: true, patient_number: true, first_name: true, last_name: true, branch_id: true, created_at: true, updated_at: true },
  });

export interface Touches {
  appointment: Set<string>;
  waitlist: Set<string>;
  encounter: Set<string>;
  dental_chart: Set<string>;
  plan: Set<string>;
  document: Set<string>;
  invoice: Set<string>;
  payment: Set<string>;
  coverage: Set<string>;
  consent: Set<string>;
  message: Set<string>;
  intake: Set<string>;
  // Audit 2026-10-19 (A3-1): records that also keep a patient (each refuses the delete) — a perio exam needs no visit.
  perio: Set<string>;
  microbiology: Set<string>;
  clinical_import: Set<string>;
  campaign: Set<string>;
  // Audit C4-13: tables added after the undo was written that also keep a patient (every one of them refuses the delete).
  derm: Set<string>;
  prescription: Set<string>;
  follow_up_entitlement: Set<string>;
}

const EMPTY_TOUCHES = (): Touches => ({
  appointment: new Set(), waitlist: new Set(), encounter: new Set(), dental_chart: new Set(), plan: new Set(),
  document: new Set(), invoice: new Set(), payment: new Set(), coverage: new Set(), consent: new Set(), message: new Set(), intake: new Set(),
  perio: new Set(), microbiology: new Set(), clinical_import: new Set(), campaign: new Set(), derm: new Set(), prescription: new Set(), follow_up_entitlement: new Set(),
});

/** §7 rule 18 (FR-049): every child record that makes an imported patient "touched" — looked up in bulk, once. */
export const findTouches = async (patientIds: readonly string[]): Promise<Touches> => {
  if (patientIds.length === 0) return EMPTY_TOUCHES();
  const where = { patient_id: { in: [...patientIds] } };
  const toSet = (rows: { patient_id: string }[]) => new Set(rows.map((r) => r.patient_id));
  const [appointment, waitlist, encounter, dental_chart, plan, document, invoice, payment, coverage, consent, message, intake, perioExam, perioAssessment, microbiology, clinicalImport, campaign, dermLesion, dermConsent, prescription, entitlement] = await Promise.all([
    prisma.appointment.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.waitlistEntry.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.encounter.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.dentalChart.findMany({ where, select: { patient_id: true } }),
    prisma.treatmentPlan.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.document.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.invoice.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.payment.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.patientCoverage.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.marketingConsent.findMany({ where, select: { patient_id: true } }),
    prisma.message.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.visitIntake.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.perioExam.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.perioAssessment.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.microbiologySample.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.clinicalImport.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.campaignRecipient.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.dermLesion.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.dermPhotoConsent.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.prescription.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.followUpEntitlement.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.patientAdvance.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.visitDocument.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
    prisma.careEpisode.findMany({ where, select: { patient_id: true }, distinct: ['patient_id'] }),
  ]);
  return {
    appointment: toSet(appointment), waitlist: toSet(waitlist), encounter: toSet(encounter), dental_chart: toSet(dental_chart),
    plan: toSet(plan), document: toSet(document), invoice: toSet(invoice), payment: toSet(payment), coverage: toSet(coverage),
    consent: toSet(consent), message: toSet(message), intake: toSet(intake),
    perio: toSet([...perioExam, ...perioAssessment]), microbiology: toSet(microbiology), clinical_import: toSet(clinicalImport), campaign: toSet(campaign),
    derm: toSet([...dermLesion, ...dermConsent]), prescription: toSet(prescription), follow_up_entitlement: toSet(entitlement),
  };
};

/** The full record, for the audit before-snapshot of a hard delete. */
export const findPatientSnapshot = (id: string) => prisma.patient.findUnique({ where: { id } });

export const deletePatients = (ids: readonly string[]) => prisma.patient.deleteMany({ where: { id: { in: [...ids] } } });
