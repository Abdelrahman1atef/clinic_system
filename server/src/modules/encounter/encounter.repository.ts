import { Prisma, type $Enums } from '@prisma/client';
import prisma from '../../config/db';
import { attachCareEpisodeEncounter } from '../appointment/appointment.repository';
import { conflict } from '../../shared/errors';
import { nextSequence } from '../../shared/sequence';
import { beforeDay, type TimelinePage } from '../../shared/timeline-page';
import { ENCOUNTER_NUMBER_PREFIX, ENCOUNTER_NUMBER_WIDTH } from './encounter.constants';
import { lockCareEpisodeByParent, lockCareEpisodeForEncounter } from '../care-episode/care-episode.lock';

const PATIENT_SUMMARY_SELECT = {
  id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true,
  date_of_birth: true, gender: true, phone: true, no_show_count: true,
  allergies: true, chronic_conditions: true, current_medications: true,
  // MVP v1.41 §7 rule 7 (audit 2026-10-25 CLN-01): imported or typed medical notes are an alert of the strip too.
  medical_notes: true,
} as const;

const PROVIDER_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, is_provider: true } as const;

/** 017: the chart mapping of a finding's catalogue entry — drives *Add to chart* (research R9). */
const CATALOG_MAPPING = { select: { dental_condition: true, tooth_status: true } } as const;
/** Audit C4-18: who recorded a finding, shown where the visit's provider used to stand in. */
const RECORDER = { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } as const;

const APPOINTMENT_SELECT = { id: true, appointment_number: true, status: true, date: true, start_time: true, unpaid_admission_reason: true } as const;

/** 051 (MVP v1.49 §9 rule 26): what a service shows of the diagnosis it is linked to (*Linked to*). */
const LINKED_DIAGNOSIS_SELECT = { id: true, code: true, name: true, name_ar: true, encounter_id: true } as const;

export const LIST_INCLUDE = {
  // 2026-10-24 visual check: the Arabic interface names people in Arabic first (021 smoke walk 1).
  patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  provider: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  appointment: { select: { id: true, appointment_number: true } },
  // 046 (MVP v1.44 §9 rule 25): who reopened the completed visit last (*Edited after completion*).
  reopened_by_user: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
} as const;

/**
 * #538 (owner rule): a visit with no complaint, no note, no finding and no service is still closable - with a reason. These counts
 * are what make it *not* empty: a prescription the doctor wrote (a clinical act; a cancelled one is not) and chart work recorded on
 * the visit (a tooth condition, or a procedure that carries a tooth procedure). An attached document, an intake, a vitals reading,
 * a plan session link or a booked follow-up are none of these: the desk can do them before anyone sees the patient.
 */
const DETAIL_COUNTS = {
  prescriptions: { where: { status: { not: 'cancelled' as const } } },
  tooth_conditions: true,
  procedures: { where: { removed_at: null, tooth_procedure: { is: { deleted_at: null } } } },
} as const;

export const DETAIL_INCLUDE = {
  patient: { select: PATIENT_SUMMARY_SELECT },
  provider: { select: PROVIDER_SELECT },
  appointment: { select: APPOINTMENT_SELECT },
  reopened_by_user: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  diagnoses: { where: { deleted_at: null }, orderBy: { created_at: 'asc' as const }, include: { catalog_item: CATALOG_MAPPING, recorder: RECORDER } },
  procedures: {
    where: { removed_at: null },
    orderBy: { created_at: 'asc' as const },
    include: {
      provider: { select: { id: true, first_name: true, last_name: true } },
      tooth_procedure: { where: { deleted_at: null } },
      diagnosis: { select: LINKED_DIAGNOSIS_SELECT },
      // 058: the additional-cost request the work belongs to (the visit page's *Pending approval* note).
      additional_cost_request: { select: { id: true, status: true } },
    },
  },
  // #538: the two signals that make a visit with no note, no finding and no service not empty. They ride on the detail read so the
  // completion needs no second query per visit; `serializeDetail` keeps them out of the response, because the guard is the only reader.
  _count: { select: DETAIL_COUNTS },
} as const;

// ---- 021 research R35 (MVP v1.16 §9 rule 23): the visits the visit-category rule reads -----------------------------

const VISIT_HISTORY_SELECT = {
  id: true, patient_id: true, provider_id: true, start_time: true, status: true, visit_category: true, case_closed: true,
  follow_up_needed: true, follow_up_date: true,
  // 052 (MVP v1.50 §9 rule 23): a follow-up with a completed service is a treatment session — it does not use the allowance.
  _count: { select: { procedures: { where: { status: 'completed' as const } } } },
} as const;

type VisitHistoryRecord = Prisma.EncounterGetPayload<{ select: typeof VISIT_HISTORY_SELECT }>;

/** A visit as the category rule reads it — 052: `has_procedures` = at least one completed service. */
export type VisitHistoryRow = Omit<VisitHistoryRecord, '_count'> & { has_procedures: boolean };

export interface VisitHistoryQuery {
  organization_id: string;
  patient_ids: string[];
  provider_ids: string[];
  /** Visits that started at or after this instant (the board only needs the window before its day). */
  from?: Date;
  /** Visits that started before this instant. */
  until?: Date;
}

/** The visits (not cancelled) of these patients with these providers, oldest first. */
export const findVisitHistory = async (q: VisitHistoryQuery, client: Prisma.TransactionClient = prisma): Promise<VisitHistoryRow[]> => {
  const rows = await client.encounter.findMany({
    where: {
      branch: { organization_id: q.organization_id },
      patient_id: { in: q.patient_ids },
      provider_id: { in: q.provider_ids },
      status: { not: 'cancelled' },
      ...(q.from || q.until ? { start_time: { ...(q.from ? { gte: q.from } : {}), ...(q.until ? { lt: q.until } : {}) } } : {}),
    },
    select: VISIT_HISTORY_SELECT,
    orderBy: [{ start_time: 'asc' }, { id: 'asc' }],
  });
  return rows.map(({ _count, ...row }) => ({ ...row, has_procedures: _count.procedures > 0 }));
};

/** The category fixed on these visits. */
export const findVisitCategories = (ids: string[]) => prisma.encounter.findMany({ where: { id: { in: ids } }, select: { id: true, visit_category: true } });

/**
 * The organisation's time zone and follow-up window (MVP v1.16 §5); 051 (MVP v1.49 §9 rule 26): whether services need a diagnosis;
 * 052 (MVP v1.50 §9 rule 23): the free follow-ups of the window (`null` = no limit).
 */
export const findCategorySettings = (organization_id: string, client: Prisma.TransactionClient = prisma) =>
  client.organization.findUnique({
    where: { id: organization_id },
    select: { timezone: true, follow_up_window_days: true, services_need_diagnosis: true, services_need_record: true, free_follow_ups: true },
  });

/** Works out the category of a visit about to be created from the patient's visits with its provider (same transaction). */
export type CategoryOf = (tx: Prisma.TransactionClient) => Promise<$Enums.VisitCategory>;

/** 054 (MVP v1.54 FR-003): the category fixed at the appointment's arrival, when it has one. */
export type FixedCategory = $Enums.VisitCategory | null;

const createCategorised = async (
  tx: Prisma.TransactionClient,
  data: Prisma.EncounterUncheckedCreateInput,
  organization_id: string,
  categoryOf: CategoryOf,
  fixed: FixedCategory = null
) => {
  if (fixed) return tx.encounter.create({ data: { ...data, visit_category: fixed }, include: DETAIL_INCLUDE });
  void organization_id;
  return tx.encounter.create({ data: { ...data, visit_category: await categoryOf(tx) }, include: DETAIL_INCLUDE });
};

/** 021 research R35: the visit and its category are written in one transaction — the category is never recomputed. */
export const create = (
  data: Prisma.EncounterUncheckedCreateInput, organization_id: string, categoryOf: CategoryOf, fixed: FixedCategory = null,
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
) =>
  prisma.$transaction(async (tx) => {
    if (data.appointment_id) {
      await lockCareEpisodeByParent(tx, { type: 'appointment', id: data.appointment_id }, organization_id);
      await authorize?.(tx);
    }
    const encounter = await createCategorised(tx, data, organization_id, categoryOf, fixed);
    if (data.appointment_id) await attachCareEpisodeEncounter(tx, data.appointment_id, encounter);
    return encounter;
  });

/**
 * 021 research R8 (MVP v1.16 §9 rule 1): a walk-in visit and its appointment are written in one transaction —
 * `withAppointment` runs first and gives the appointment the visit links to; when either write fails neither stays.
 * The visit's category is worked out in the same transaction (research R35).
 */
export const createWithAppointment = async <T extends { appointment: { id: string } }>(
  data: Omit<Prisma.EncounterUncheckedCreateInput, 'appointment_id'>,
  organization_id: string,
  categoryOf: CategoryOf,
  withAppointment: (tx: Prisma.TransactionClient) => Promise<T>
) =>
  prisma.$transaction(async (tx) => {
    const linked = await withAppointment(tx);
    // 054: the walk-in appointment fixed its category in this transaction (createWalkInForEncounter) — the visit copies it.
    const fixed = (linked.appointment as { visit_category?: FixedCategory }).visit_category ?? null;
    const encounter = await createCategorised(tx, { ...data, appointment_id: linked.appointment.id }, organization_id, categoryOf, fixed);
    await attachCareEpisodeEncounter(tx, linked.appointment.id, encounter);
    return { encounter, linked };
  });

/** 021 research R7 (MVP v1.16 §8 rule 15): the visit's update and the move it causes on its appointment commit together. */
export const updateAlongside = async <T>(
  id: string,
  data: Prisma.EncounterUncheckedUpdateInput,
  alongside: (tx: Prisma.TransactionClient) => Promise<T>,
  /** Audit CLN-04: the status the writer read - the update is made only while the visit is still in it (else `StaleStatus`, rolling everything back). */
  fromStatus?: Prisma.EncounterWhereInput['status'],
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
) =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, id);
    await authorize?.(tx);
    if (fromStatus) {
      const claimed = await tx.encounter.updateMany({ where: { id, status: fromStatus }, data: data as Prisma.EncounterUncheckedUpdateManyInput });
      if (claimed.count !== 1) throw new StaleStatus();
    }
    const updated = fromStatus ? await tx.encounter.findUniqueOrThrow({ where: { id }, include: DETAIL_INCLUDE }) : await tx.encounter.update({ where: { id }, data, include: DETAIL_INCLUDE });
    return { updated, alongside: await alongside(tx) };
  });

/** The visit left the status its writer read (another tab completed, cancelled or reopened it first). */
export class StaleStatus extends Error {}

export const findById = (id: string, organization_id: string) =>
  prisma.encounter.findFirst({ where: { id, branch: { organization_id } }, include: DETAIL_INCLUDE });

export const findByIdRaw = (id: string, organization_id: string) => prisma.encounter.findFirst({ where: { id, branch: { organization_id } } });

export const findActiveByAppointment = (appointment_id: string) =>
  prisma.encounter.findFirst({ where: { appointment_id, status: { not: 'cancelled' } } });

export interface ListFilters {
  /** 047 (MVP v1.45 §6 rule 35): absent = every branch (one patient's visits — the patient file is clinic-wide). */
  branch_id?: string;
  organization_id: string;
  patient_id?: string;
  provider_id?: string;
  status?: Prisma.EncounterWhereInput['status'];
  from?: Date;
  to?: Date;
  /** 017 R3: record-findings holders see their own visits plus the in-progress visits of the branch. */
  ownOrOpenFor?: string;
}

const whereOf = (f: ListFilters): Prisma.EncounterWhereInput => ({
  ...(f.branch_id ? { branch_id: f.branch_id } : {}),
  branch: { organization_id: f.organization_id },
  ...(f.patient_id ? { patient_id: f.patient_id } : {}),
  ...(f.provider_id ? { provider_id: f.provider_id } : {}),
  ...(f.ownOrOpenFor ? { OR: [{ provider_id: f.ownOrOpenFor }, { status: 'in_progress' as const }] } : {}),
  ...(f.status ? { status: f.status } : {}),
  ...(f.from || f.to ? { encounter_date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
});

/**
 * Clinic tester note 2026-11-05: a listed row counted every finding and service ever recorded - a removed (soft-deleted) finding and a cancelled service too -
 * so it could show more than the visit page's step bar for the same visit. The counts are the live ones, as the hub summary counts them (`findRecentForPatient`).
 */
const LIVE_COUNTS = { diagnoses: { where: { deleted_at: null } }, procedures: { where: { status: { not: 'cancelled' as const } } } };

/** v1.63.15 (MVP §9 rule 32): the names a list row's summary shows - the visit's live diagnosis findings, oldest first. */
const SUMMARY_DIAGNOSES = {
  where: { deleted_at: null, kind: 'diagnosis' as const },
  orderBy: { created_at: 'asc' as const },
  select: { name: true, name_ar: true },
} as const;

export type SummaryDiagnosis = { name: string; name_ar: string | null };

export const findMany = async (filters: ListFilters, skip: number, take: number, withSummary = false) => {
  const rows = await prisma.encounter.findMany({
    where: whereOf(filters),
    include: {
      ...LIST_INCLUDE,
      _count: { select: LIVE_COUNTS },
      ...(withSummary ? { diagnoses: SUMMARY_DIAGNOSES } : {}),
    },
    orderBy: [{ encounter_date: 'desc' }, { created_at: 'desc' }],
    skip,
    take,
  });
  return rows as ((typeof rows)[number] & { diagnoses?: SummaryDiagnosis[] })[];
};

export const count = (filters: ListFilters) => prisma.encounter.count({ where: whereOf(filters) });

export const update = (id: string, data: Prisma.EncounterUncheckedUpdateInput, authorize?: (tx: Prisma.TransactionClient) => Promise<void>) =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, id);
    await authorize?.(tx);
    return tx.encounter.update({ where: { id }, data, include: DETAIL_INCLUDE });
  });

/** Audit CLN-04: the update only when the visit is still at the version the writer read; `null` when someone changed it first. */
export const updateIfCurrent = async (id: string, expected: Date, data: Prisma.EncounterUncheckedUpdateInput, authorize?: (tx: Prisma.TransactionClient) => Promise<void>) =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, id);
    await authorize?.(tx);
    const claimed = await tx.encounter.updateMany({ where: { id, updated_at: expected }, data: data as Prisma.EncounterUncheckedUpdateManyInput });
    return claimed.count === 1 ? tx.encounter.findUniqueOrThrow({ where: { id }, include: DETAIL_INCLUDE }) : null;
  });

/** Audit CLN-04: a status move made only from the status the writer read (a double click or two tabs: one wins); `null` for the other. */
export const updateFromStatus = async (
  id: string,
  from: Prisma.EncounterWhereInput['status'],
  data: Prisma.EncounterUncheckedUpdateInput,
  afterUpdate?: (tx: Prisma.TransactionClient, updated: { id: string }) => Promise<void>,
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
) => prisma.$transaction(async (tx) => {
  await lockCareEpisodeForEncounter(tx, id);
  await authorize?.(tx);
  const claimed = await tx.encounter.updateMany({ where: { id, status: from }, data: data as Prisma.EncounterUncheckedUpdateManyInput });
  if (claimed.count !== 1) return null;
  const updated = await tx.encounter.findUniqueOrThrow({ where: { id }, include: DETAIL_INCLUDE });
  if (afterUpdate) await afterUpdate(tx, updated);
  return updated;
});

/** 056 (MVP v1.56 §9): a visit's procedures that belong to a plan (an unlink is refused while there are any). */
export const countPlanProcedures = (encounter_id: string, treatment_plan_id: string) =>
  prisma.procedure.count({ where: { encounter_id, treatment_plan_id, status: { not: 'cancelled' } } });

export const nextEncounterNumber = async (organization_id: string): Promise<string> => {
  const value = await nextSequence(organization_id, 'encounters');
  return `${ENCOUNTER_NUMBER_PREFIX}${String(value).padStart(ENCOUNTER_NUMBER_WIDTH, '0')}`;
};

/**
 * Audit G12: `last_visit_date` only moves forward. Reopening an older visit and completing it again used to overwrite a newer date with the older
 * one (the last visit then read wrong in the patient search and the segments' `last_visit_date` filters); the write now applies only while the
 * stored date is empty or older - one conditional statement, so two completions at once cannot move it back either.
 */
export const setPatientLastVisit = (patient_id: string, date: Date) =>
  prisma.patient.updateMany({ where: { id: patient_id, OR: [{ last_visit_date: null }, { last_visit_date: { lt: date } }] }, data: { last_visit_date: date } });

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true, status: true } });

export const findProvider = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { id: true, is_provider: true, status: true, branch_id: true } });

/**
 * 037 (MVP v1.33 §8 rule 21): a provider's consultation fees and the organisation's defaults — the walk-in dialog's fee; 039 (MVP
 * v1.35 §8 rule 22): with whether the clinic collects it before the waiting room.
 */
export const findConsultationFees = async (provider_id: string, organization_id: string) => {
  const [provider, organization] = await Promise.all([
    prisma.user.findFirst({ where: { id: provider_id, organization_id }, select: { new_consultation_fee: true, follow_up_fee: true } }),
    prisma.organization.findUnique({
      where: { id: organization_id },
      select: {
        default_new_consultation_fee: true,
        default_follow_up_fee: true,
        checkin_payment_required: true,
        // Owner decision 2026-12-29: the clinic's price for each numbered follow-up, so the fee the dialog shows is the fee the
        // invoice will charge.
        follow_up_fees: { select: { sequence: true, amount: true }, orderBy: { sequence: 'asc' } },
      },
    }),
  ]);
  return { provider, organization };
};

// ---- diagnoses ----------------------------------------------------------------------------------

const lockVisitFindings = async (tx: Prisma.TransactionClient, encounterId: string) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`visit-findings:${encounterId}`}, 0))`;
};

const assertUniqueToothFinding = async (
  tx: Prisma.TransactionClient,
  finding: {
    id: string; encounter_id: string; kind: $Enums.ClinicalFindingKind;
    catalog_item_id: string | null; code: string | null; name: string; tooth_numbers: number[];
  },
) => {
  if (!finding.tooth_numbers.length || finding.kind === 'chronic_condition') return;
  const sameFinding: Prisma.DiagnosisWhereInput[] = [];
  if (finding.catalog_item_id) sameFinding.push({ catalog_item_id: finding.catalog_item_id });
  if (finding.code) sameFinding.push({ code: { equals: finding.code, mode: 'insensitive' } });
  sameFinding.push({ ...(finding.code ? { code: null } : {}), name: { equals: finding.name, mode: 'insensitive' } });
  const duplicate = await tx.diagnosis.findFirst({
    where: {
      encounter_id: finding.encounter_id, kind: finding.kind, deleted_at: null,
      id: { not: finding.id }, tooth_numbers: { hasSome: finding.tooth_numbers }, OR: sameFinding,
    },
    select: { id: true },
  });
  if (duplicate) throw conflict('errors.duplicate_tooth_finding');
};

/** A repeat of a request whose answer was lost: the finding the first call recorded, and that nothing ran a second time. */
export interface DiagnosisReplay {
  diagnosis: Prisma.DiagnosisGetPayload<{ include: { catalog_item: typeof CATALOG_MAPPING; recorder: typeof RECORDER } }>;
  replayed: boolean;
}

/**
 * 079 #146 (T127, §6.4): a finding recorded at the `Idempotency-Key` of its request - the same key with the same request returns the row
 * the first call recorded and runs nothing again; the same key with a different request is refused. No key = a plain create, as before.
 * Same shape as `createProcedure` and as `payments`; deliberately not the shared idempotency helper, whose record table is exempt from row-level security.
 */
export const createDiagnosis = async (
  data: Prisma.DiagnosisUncheckedCreateInput,
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
  idempotency?: { key: string; hash: string },
): Promise<DiagnosisReplay> => {
  const include = { catalog_item: CATALOG_MAPPING, recorder: RECORDER } as const;
  const keyWhere = () => ({ organization_id: data.organization_id, idempotency_key: idempotency!.key });
  const replayOf = (row: DiagnosisReplay['diagnosis']): DiagnosisReplay => {
    // A finding the clinic deleted after recording it is not handed back as if it still stood.
    if (row.deleted_at) throw conflict('errors.idempotency_key_removed');
    if (!idempotency || row.idempotency_hash !== idempotency.hash) throw conflict('errors.idempotency_key_reused');
    return { diagnosis: row, replayed: true };
  };

  try {
    return await prisma.$transaction(async (tx) => {
      await lockCareEpisodeForEncounter(tx, data.encounter_id);
      await authorize?.(tx);
      await lockVisitFindings(tx, data.encounter_id);
      if (idempotency) {
        const prior = await tx.diagnosis.findFirst({ where: keyWhere(), include });
        if (prior) return replayOf(prior);
      }
      const created = await tx.diagnosis.create({
        data: { ...data, idempotency_key: idempotency?.key ?? null, idempotency_hash: idempotency?.hash ?? null },
        include,
      });
      await assertUniqueToothFinding(tx, created);
      return { diagnosis: created, replayed: false };
    });
  } catch (err) {
    if (idempotency && (err as { code?: string }).code === 'P2002') {
      const prior = await prisma.diagnosis.findFirst({ where: keyWhere(), include });
      if (prior) return replayOf(prior);
    }
    throw err;
  }
};

/**
 * 017 research R4: a chronic-condition finding and the patient's chronic-conditions list change together.
 * The patient row is locked (`FOR UPDATE`) so two concurrent findings cannot lose each other's entry;
 * `entryFor` decides, from the current list, what to append (null = already there, leave the list alone).
 */
export const createChronicFinding = async (
  data: Prisma.DiagnosisUncheckedCreateInput,
  entryFor: (existing: string[]) => string | null,
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
  idempotency?: { key: string; hash: string },
) => {
  const include = { catalog_item: CATALOG_MAPPING, recorder: RECORDER } as const;
  const keyWhere = () => ({ organization_id: data.organization_id, idempotency_key: idempotency!.key });
  // 079 #146 (T127): the chronic path records a finding too, so a retry after a lost answer replays it here as well - and the patient's
  // chronic list, which is what would make a duplicate look harmless, is not touched a second time.
  const replay = async () => {
    if (!idempotency) return null;
    const prior = await prisma.diagnosis.findFirst({ where: keyWhere(), include });
    if (!prior) return null;
    if (prior.deleted_at) throw conflict('errors.idempotency_key_removed');
    if (prior.idempotency_hash !== idempotency.hash) throw conflict('errors.idempotency_key_reused');
    const patient = await prisma.patient.findUnique({ where: { id: data.patient_id }, select: { chronic_conditions: true } });
    const list = patient?.chronic_conditions ?? [];
    return { created: prior, before: list, after: list, changed: false, replayed: true };
  };
  const prior = await replay();
  if (prior) return prior;
  try {
    return await prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, data.encounter_id);
    await authorize?.(tx);
    const created = await tx.diagnosis.create({
      data: { ...data, idempotency_key: idempotency?.key ?? null, idempotency_hash: idempotency?.hash ?? null },
      include,
    });
    const rows = await tx.$queryRaw<{ chronic_conditions: string[] | null }[]>`
      SELECT chronic_conditions FROM patients WHERE id = ${data.patient_id}::uuid FOR UPDATE`;
    const before = rows[0]?.chronic_conditions ?? [];
    const entry = entryFor(before);
    if (entry === null) return { created, before, after: before, changed: false, replayed: false };
    const after = [...before, entry];
    await tx.patient.update({ where: { id: data.patient_id }, data: { chronic_conditions: after } });
    return { created, before, after, changed: true, replayed: false };
    });
  } catch (err) {
    if (idempotency && (err as { code?: string }).code === 'P2002') {
      const again = await replay();
      if (again) return again;
    }
    throw err;
  }
};

export const findDiagnosisById = (id: string) => prisma.diagnosis.findFirst({ where: { id, deleted_at: null } });

export const findDiagnosesByEncounter = (encounter_id: string) =>
  prisma.diagnosis.findMany({ where: { encounter_id, deleted_at: null }, orderBy: { created_at: 'asc' }, include: { catalog_item: CATALOG_MAPPING, recorder: RECORDER } });

export const updateDiagnosis = (id: string, encounterId: string, expected: Date | undefined, data: Prisma.DiagnosisUncheckedUpdateInput, authorize?: (tx: Prisma.TransactionClient) => Promise<void>) =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, encounterId);
    await authorize?.(tx);
    await lockVisitFindings(tx, encounterId);
    const before = await tx.diagnosis.findFirst({ where: { id, deleted_at: null } });
    if (!before) return null;
    const claimed = await tx.diagnosis.updateMany({
      where: { id, updated_at: expected, deleted_at: null },
      data: data as Prisma.DiagnosisUncheckedUpdateManyInput,
    });
    if (claimed.count !== 1) return null;
    const updated = await tx.diagnosis.findUniqueOrThrow({ where: { id }, include: { catalog_item: CATALOG_MAPPING, recorder: RECORDER } });
    const identityChanged = before.name !== updated.name || before.code !== updated.code;
    const addedTeeth = updated.tooth_numbers.some((tooth) => !before.tooth_numbers.includes(tooth));
    if (identityChanged || addedTeeth) await assertUniqueToothFinding(tx, updated);
    return updated;
  });

export const softDeleteDiagnosis = (id: string, encounterId: string, authorize?: (tx: Prisma.TransactionClient) => Promise<void>) => prisma.$transaction(async (tx) => {
  await lockCareEpisodeForEncounter(tx, encounterId);
  await authorize?.(tx);
  await lockVisitFindings(tx, encounterId);
  return tx.diagnosis.update({ where: { id }, data: { deleted_at: new Date() } });
});

// ---- 051 (MVP v1.49 §9 rule 26): services linked to a diagnosis -----------------------------------------------------

/** A live finding of the organisation a service may name, with its visit's state and provider (the service checks them). */
export const findLinkableDiagnosis = (id: string, organization_id: string) =>
  prisma.diagnosis.findFirst({
    where: { id, deleted_at: null, encounter: { branch: { organization_id } } },
    select: { id: true, kind: true, patient_id: true, encounter_id: true, encounter: { select: { status: true, provider_id: true } } },
  });

/**
 * The patient's diagnosis-kind findings of their other visits that are not cancelled, newest first — what a service of this
 * visit may also name (a later stage of earlier work). `provider_id` narrows them for an own-scope reader.
 */
export const findEarlierDiagnoses = (
  patient_id: string,
  organization_id: string,
  exclude_encounter_id: string,
  kinds: readonly $Enums.ClinicalFindingKind[],
  provider_id: string | undefined,
  take: number
) =>
  prisma.diagnosis.findMany({
    where: {
      patient_id,
      deleted_at: null,
      kind: { in: [...kinds] },
      encounter_id: { not: exclude_encounter_id },
      encounter: { status: { not: 'cancelled' }, branch: { organization_id }, ...(provider_id ? { provider_id } : {}) },
    },
    select: {
      id: true, code: true, name: true, name_ar: true, tooth_numbers: true,
      encounter: { select: { id: true, encounter_number: true, encounter_date: true } },
    },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take,
  });

/** The services that are not cancelled and name this diagnosis — a linked diagnosis cannot be removed. */
export const findLiveProceduresLinkedTo = (diagnosis_id: string) =>
  prisma.procedure.findMany({
    where: { diagnosis_id, status: { not: 'cancelled' } },
    select: { id: true, name: true },
    orderBy: { created_at: 'asc' },
  });

// ---- 021 chart-derived suggestions dismissed for a visit (MVP v1.16 §9 rule 22) -----------------------------------

export const findDismissals = (encounter_id: string) =>
  prisma.findingSuggestionDismissal.findMany({ where: { encounter_id }, select: { rule_key: true, tooth_number: true } });

export interface DismissalKey {
  encounter_id: string;
  rule_key: string;
  tooth_number: number;
}

/** Idempotent: the row of (visit, rule, tooth), created when absent — a concurrent dismissal of the same one is absorbed
 * by the unique key. Rows are never deleted. */
export const dismissOnce = async (key: DismissalKey, dismissed_by: string, authorize?: (tx: Prisma.TransactionClient) => Promise<void>) =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, key.encounter_id);
    await authorize?.(tx);
    const where = { encounter_id_rule_key_tooth_number: key };
    const existing = await tx.findingSuggestionDismissal.findUnique({ where });
    if (existing) return { row: existing, created: false };
    try {
      return { row: await tx.findingSuggestionDismissal.create({ data: { ...key, dismissed_by } }), created: true };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { row: await tx.findingSuggestionDismissal.findUniqueOrThrow({ where }), created: false };
      }
      throw error;
    }
  });

// ---- procedures -----------------------------------------------------------------------------------

const PROCEDURE_INCLUDE = {
  provider: { select: { id: true, first_name: true, last_name: true } },
  tooth_procedure: { where: { deleted_at: null } },
  diagnosis: { select: LINKED_DIAGNOSIS_SELECT },
  // 058: the request the work belongs to - its state tells the visit whether the cost is still waiting.
  additional_cost_request: { select: { id: true, status: true } },
} as const;

const lockVisitProcedures = async (tx: Prisma.TransactionClient, encounterId: string) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`visit-procedures:${encounterId}`}, 0))`;
};

const assertAvailableToothService = async (tx: Prisma.TransactionClient, row: {
  id: string; encounter_id: string; service_id: string | null; tooth_number: number | null; covered_teeth: number[]; status: $Enums.ProcedureStatus;
}) => {
  if (row.status !== 'completed' || row.service_id == null || row.tooth_number == null) return;
  const teeth = [row.tooth_number, ...row.covered_teeth];
  const duplicate = await tx.procedure.findFirst({
    where: {
      encounter_id: row.encounter_id, service_id: row.service_id,
      status: 'completed', tooth_number: { not: null }, id: { not: row.id },
      OR: [{ tooth_number: { in: teeth } }, { covered_teeth: { hasSome: teeth } }],
    },
    select: { id: true },
  });
  if (duplicate) throw conflict('errors.duplicate_tooth_service');
};

export type ProcedureDetail = Prisma.ProcedureGetPayload<{ include: typeof PROCEDURE_INCLUDE }>;

/** A repeat of a request whose answer was lost: the row the first call created, and that nothing ran a second time. */
export interface ProcedureReplay {
  procedure: ProcedureDetail;
  replayed: boolean;
}

/**
 * 079 #146 (T127, §6.4): a procedure recorded at the `Idempotency-Key` of its request. The same key with the same request returns the row
 * the first call created and runs nothing again (no second line, no second delivery capture); the same key with a different request is
 * refused (`errors.idempotency_key_reused`) rather than quietly attached to the patient's bill. No key = a plain create, as before.
 */
export const createProcedure = async (
  data: Prisma.ProcedureUncheckedCreateInput,
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
  afterCreate?: (tx: Prisma.TransactionClient, created: ProcedureDetail) => Promise<unknown>,
  idempotency?: { key: string; hash: string },
): Promise<ProcedureReplay> => {
  const keyWhere = () => ({ organization_id: data.organization_id, idempotency_key: idempotency!.key });
  const replayOf = (row: ProcedureDetail): ProcedureReplay => {
    // The line was taken off the bill after it was recorded: replaying it would put a removed charge back in front of the person.
    if (row.removed_at) throw conflict('errors.idempotency_key_removed');
    // The key was first used for a different request: answering with this row would attach the wrong work to the patient's bill.
    if (!idempotency || row.idempotency_hash !== idempotency.hash) throw conflict('errors.idempotency_key_reused');
    return { procedure: row, replayed: true };
  };

  try {
    return await prisma.$transaction(async (tx) => {
      await lockCareEpisodeForEncounter(tx, data.encounter_id);
      await authorize?.(tx);
      await lockVisitProcedures(tx, data.encounter_id);
      if (idempotency) {
        const prior = await tx.procedure.findFirst({ where: keyWhere(), include: PROCEDURE_INCLUDE });
        if (prior) return replayOf(prior);
      }
      const created = await tx.procedure.create({
        data: { ...data, idempotency_key: idempotency?.key ?? null, idempotency_hash: idempotency?.hash ?? null },
        include: PROCEDURE_INCLUDE,
      });
      await assertAvailableToothService(tx, created);
      await afterCreate?.(tx, created);
      return { procedure: created, replayed: false };
    });
  } catch (err) {
    // Two callers holding one key at the same instant: the unique index decides, and the loser answers with the winner's row. Read in a
    // fresh statement, because a failed insert has already aborted its transaction - and the winner has committed by the time the index
    // refuses the loser.
    if (idempotency && (err as { code?: string }).code === 'P2002') {
      const prior = await prisma.procedure.findFirst({ where: keyWhere(), include: PROCEDURE_INCLUDE });
      if (prior) return replayOf(prior);
    }
    throw err;
  }
};

export const findProcedureById = (id: string) => prisma.procedure.findUnique({ where: { id, removed_at: null } });

export const findProcedureDetail = (id: string) => prisma.procedure.findUnique({ where: { id }, include: PROCEDURE_INCLUDE });

export const setProcedureExecutionProgress = (
  id: string, encounterId: string, doctorId: string, expected: Date, execution_progress: $Enums.ProcedureExecutionProgress,
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
) =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, encounterId);
    await authorize?.(tx);
    await lockVisitProcedures(tx, encounterId);
    const visits = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM encounters WHERE id = ${encounterId}::uuid AND provider_id = ${doctorId}::uuid
      AND status <> 'cancelled' FOR UPDATE`;
    if (!visits.length) return null;
    const changed = await tx.procedure.updateMany({
      where: { id, encounter_id: encounterId, updated_at: expected, status: 'completed' },
      data: { execution_progress },
    });
    return changed.count ? tx.procedure.findUniqueOrThrow({ where: { id }, include: PROCEDURE_INCLUDE }) : null;
  });

export const findProceduresByEncounter = (encounter_id: string) =>
  prisma.procedure.findMany({
    where: { encounter_id, removed_at: null },
    orderBy: { created_at: 'asc' },
    include: PROCEDURE_INCLUDE,
  });

/** Keep billing's guard and the tooth/service uniqueness check in the same transaction as the write. */
export const updateProcedureGuarded = (
  id: string, encounterId: string, expected: Date | null, data: Prisma.ProcedureUncheckedUpdateInput,
  guard?: (tx: Prisma.TransactionClient) => Promise<void>,
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
  afterUpdate?: (tx: Prisma.TransactionClient, previous: NonNullable<Awaited<ReturnType<typeof findProcedureById>>>, updated: ProcedureDetail) => Promise<unknown>,
) =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, encounterId);
    await authorize?.(tx);
    await lockVisitProcedures(tx, encounterId);
    const previous = await tx.procedure.findUnique({ where: { id, removed_at: null } });
    if (!previous) return null;
    if (expected && previous.updated_at.getTime() !== expected.getTime()) return null;
    await guard?.(tx);
    let updated: Awaited<ReturnType<typeof findProcedureDetail>>;
    if (expected) {
      const claimed = await tx.procedure.updateMany({ where: { id, updated_at: expected }, data: data as Prisma.ProcedureUncheckedUpdateManyInput });
      if (claimed.count === 0) return null;
      updated = await tx.procedure.findUniqueOrThrow({ where: { id }, include: PROCEDURE_INCLUDE });
    } else {
      updated = await tx.procedure.update({ where: { id }, data, include: PROCEDURE_INCLUDE });
    }
    // Preserve editing of older records whose service/tooth combination predates this check.
    if (updated.service_id !== previous.service_id || updated.tooth_number !== previous.tooth_number ||
        updated.status !== previous.status || updated.covered_teeth.join(',') !== previous.covered_teeth.join(',')) {
      await assertAvailableToothService(tx, updated);
    }
    await afterUpdate?.(tx, previous, updated);
    return updated;
  });

export const removeProcedure = (
  id: string,
  encounterId: string,
  expected: Date,
  reconcile: (tx: Prisma.TransactionClient, previous: NonNullable<Awaited<ReturnType<typeof findProcedureById>>>) => Promise<void>,
  authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
) => prisma.$transaction(async (tx) => {
  await lockCareEpisodeForEncounter(tx, encounterId);
  await authorize?.(tx);
  await lockVisitProcedures(tx, encounterId);
  const visits = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM encounters WHERE id = ${encounterId}::uuid AND status = 'in_progress' FOR UPDATE`;
  if (!visits.length) return false;
  const previous = await tx.procedure.findUnique({ where: { id, encounter_id: encounterId, removed_at: null } });
  if (!previous || previous.updated_at.getTime() !== expected.getTime()) return false;
  await tx.procedure.update({ where: { id }, data: { status: 'cancelled', removed_at: new Date() } });
  await reconcile(tx, previous);
  return true;
});

/** v1.63.8: the cancel of a procedure written inside the caller's transaction (a whole-line return, spec §12 rule 44). */
export const cancelProcedureWithin = (tx: Prisma.TransactionClient, id: string, data: Prisma.ProcedureUncheckedUpdateInput) =>
  tx.procedure.update({ where: { id }, data, include: PROCEDURE_INCLUDE });

export const findService = (id: string, branch_id: string) => prisma.service.findFirst({ where: { id, branch_id } });

/**
 * 021 hub summary: the patient's latest visits with their counts — live findings and procedures not cancelled.
 * `provider_id` narrows them for an own-scope reader.
 */
export const findRecentForPatient = (patient_id: string, organization_id: string, provider_id: string | undefined, take: number) =>
  prisma.encounter.findMany({
    where: { patient_id, branch: { organization_id }, ...(provider_id ? { provider_id } : {}) },
    select: {
      id: true, encounter_number: true, encounter_date: true, status: true, chief_complaint: true,
      provider: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      _count: { select: { diagnoses: { where: { deleted_at: null } }, procedures: { where: { status: { not: 'cancelled' } } } } },
    },
    orderBy: [{ encounter_date: 'desc' }, { start_time: 'desc' }],
    take,
  });

/**
 * 021 US17 (MVP v1.16 §6 rule 12): completed visits whose follow-up falls between two days (inclusive), of active
 * patients — the bell's `follow_up_due` candidates. `provider_id` narrows them for an own-scope reader.
 */
export const findFollowUpsDue = (organization_id: string, from: Date, to: Date, provider_id: string | undefined) =>
  prisma.encounter.findMany({
    where: {
      branch: { organization_id },
      status: 'completed',
      follow_up_needed: true,
      follow_up_date: { gte: from, lte: to },
      patient: { status: 'active' },
      ...(provider_id ? { provider_id } : {}),
    },
    select: {
      id: true, patient_id: true, provider_id: true, start_time: true, follow_up_date: true,
      patient: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    },
    orderBy: [{ follow_up_date: 'asc' }, { start_time: 'asc' }],
  });

/** The completed visits of these patients with these providers — a later one means the follow-up took place. */
export const findCompletedVisitStarts = (organization_id: string, patient_ids: string[], provider_ids: string[]) =>
  prisma.encounter.findMany({
    where: { branch: { organization_id }, status: 'completed', patient_id: { in: patient_ids }, provider_id: { in: provider_ids } },
    select: { patient_id: true, provider_id: true, start_time: true },
  });

/** Appointments of these patients with these providers from a day on that are still to come or under way — booked. */
export const findBookedPairs = (organization_id: string, patient_ids: string[], provider_ids: string[], from: Date) =>
  prisma.appointment.findMany({
    where: {
      branch: { organization_id },
      // 039 (MVP v1.35 §8 rule 22): a patient paying at the desk is booked too.
      status: { in: ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress'] },
      date: { gte: from },
      patient_id: { in: patient_ids },
      provider_id: { in: provider_ids },
    },
    select: { patient_id: true, provider_id: true },
  });

/** 021 hub summary: findings still suspected or provisional, outside cancelled visits, newest first. */
export const findOpenFindings = (patient_id: string, organization_id: string, provider_id: string | undefined, take: number) =>
  prisma.diagnosis.findMany({
    where: {
      patient_id,
      deleted_at: null,
      certainty: { in: ['suspected', 'provisional'] },
      encounter: { status: { not: 'cancelled' }, branch: { organization_id }, ...(provider_id ? { provider_id } : {}) },
    },
    // 021 US7: with the side of a finding without teeth.
    select: { id: true, name: true, name_ar: true, code: true, certainty: true, tooth_numbers: true, laterality: true, encounter_id: true, created_at: true },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take,
  });

/** 021 tooth history: the findings that name any of these teeth, newest first (deleted ones left out). */
export const findToothFindings = (patient_id: string, organization_id: string, teeth: readonly number[], provider_id: string | undefined) =>
  prisma.diagnosis.findMany({
    where: {
      patient_id,
      deleted_at: null,
      tooth_numbers: { hasSome: [...teeth] },
      encounter: { branch: { organization_id }, ...(provider_id ? { provider_id } : {}) },
    },
    select: {
      id: true, kind: true, name: true, name_ar: true, code: true, certainty: true, tooth_numbers: true, created_at: true,
      encounter: { select: { id: true, encounter_number: true, status: true } },
    },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });

/** Spec §9 research R7: the rows the patient-timeline source needs, newest first — one page (021 research R5). */
export const findForTimeline = (patient_id: string, page: TimelinePage) =>
  prisma.encounter.findMany({
    where: { patient_id, ...beforeDay<Prisma.EncounterWhereInput>('encounter_date', 'encounter', page) },
    orderBy: [{ encounter_date: 'desc' }, { id: 'desc' }],
    take: page.limit,
    include: {
      diagnoses: { where: { deleted_at: null }, select: { name: true, name_ar: true, kind: true, type: true } },
      procedures: { where: { removed_at: null }, select: { name: true } },
      // Audit 2026-10-19 (AUD-20): the provider, so the hub opens only the visits the reader may open.
      provider: { select: { id: true, first_name: true, last_name: true } },
      // 046 (MVP v1.44 §9 rule 25): the visit's latest reopen after completion.
      reopened_by_user: { select: { id: true, first_name: true, last_name: true } },
    },
  });
