import { Prisma, type $Enums } from '@prisma/client';
import prisma from '../../config/db';
import type { SiteCode } from '../../shared/perio';
import { beforeTimestamp, type TimelinePage } from '../../shared/timeline-page';
import { lockCareEpisodesForEncounters } from '../care-episode/care-episode.lock';
import { conflict } from '../../shared/errors';

/** The only file touching Prisma for periodontal exams (constitution VI). */

export type Tx = Prisma.TransactionClient;

const NAME_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } as const;

/** Header + examiner + the 32 readings with their sites — everything the detail and the live summary need. */
export const EXAM_INCLUDE = {
  examiner: { select: NAME_SELECT },
  teeth: { include: { sites: true }, orderBy: { tooth_number: 'asc' } },
} satisfies Prisma.PerioExamInclude;

export type ExamRow = Prisma.PerioExamGetPayload<{ include: typeof EXAM_INCLUDE }>;
export type ReadingRow = ExamRow['teeth'][number];

const scoped = (organization_id: string): Prisma.PerioExamWhereInput => ({
  deleted_at: null,
  branch: { organization_id },
});

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true, status: true } });

export const findEncounter = (id: string, organization_id: string, tx: Tx | typeof prisma = prisma) =>
  tx.encounter.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, patient_id: true, status: true } });

export const findUser = (id: string, organization_id: string, tx: Tx | typeof prisma = prisma) =>
  tx.user.findFirst({ where: { id, organization_id }, select: { id: true, is_provider: true, status: true } });

export const findOrganizationTimezone = (id: string) =>
  prisma.organization.findUnique({ where: { id }, select: { timezone: true } });

/** 021 US11 (FR-071): the patient's date of birth, for the grade's bone-loss/age ratio. */
export const findPatientDob = (id: string, organization_id: string, tx: Tx | typeof prisma = prisma) =>
  tx.patient.findFirst({ where: { id, branch: { organization_id } }, select: { date_of_birth: true } });

export const findById = (id: string, organization_id: string, tx: Tx | typeof prisma = prisma) =>
  tx.perioExam.findFirst({ where: { id, ...scoped(organization_id) }, include: EXAM_INCLUDE });

export const listForPatient = (patient_id: string, organization_id: string) =>
  prisma.perioExam.findMany({
    where: { patient_id, ...scoped(organization_id) },
    include: EXAM_INCLUDE,
    orderBy: [{ exam_date: 'desc' }, { created_at: 'desc' }],
  });

export const findCompletedForTimeline = (patient_id: string, organization_id: string, page: TimelinePage) =>
  prisma.perioExam.findMany({
    where: { patient_id, status: 'completed', ...scoped(organization_id), ...beforeTimestamp<Prisma.PerioExamWhereInput>('completed_at', 'perio_exam', page) },
    select: { id: true, exam_date: true, completed_at: true, summary: true, exam_type: true, exam_type_label: true, examiner: { select: NAME_SELECT } },
    orderBy: [{ completed_at: 'desc' }, { id: 'desc' }],
    take: page.limit,
  });

/** 021 hub summary: the two latest completed exams (by exam date), for the header and the change since the one before. */
export const findLatestCompleted = (patient_id: string, organization_id: string, take = 2) =>
  prisma.perioExam.findMany({
    where: { patient_id, status: 'completed', ...scoped(organization_id) },
    select: { id: true, exam_date: true, completed_at: true, summary: true, examiner: { select: NAME_SELECT } },
    orderBy: [{ exam_date: 'desc' }, { completed_at: 'desc' }],
    take,
  });

/** Audit F-019: the type of the patient last completed exam (by exam date), or null when there is none - the next exam default type follows from it. */
export const findLatestCompletedType = async (patient_id: string, organization_id: string) =>
  (
    await prisma.perioExam.findFirst({
      where: { patient_id, status: 'completed', deleted_at: null, ...scoped(organization_id) },
      select: { exam_type: true },
      orderBy: [{ exam_date: 'desc' }, { completed_at: 'desc' }],
    })
  )?.exam_type ?? null;

/** 021 US7 (research R15): the last completed exam (by exam date) with the mobility it graded per tooth (skipped teeth left out). */
export const findLastCompletedMobility = (patient_id: string, organization_id: string) =>
  prisma.perioExam.findFirst({
    where: { patient_id, status: 'completed', ...scoped(organization_id) },
    select: {
      id: true, exam_date: true, completed_at: true,
      teeth: { where: { skipped: false, mobility: { not: null } }, select: { tooth_number: true, mobility: true } },
    },
    orderBy: [{ exam_date: 'desc' }, { completed_at: 'desc' }],
  });

/** 021 US12 (FR-083, research R23): every completed exam, oldest first, for `GET /patients/:id/perio-history`. */
export const HISTORY_INCLUDE = {
  examiner: { select: NAME_SELECT },
  teeth: { include: { sites: true }, orderBy: { tooth_number: 'asc' } },
  assessment: true,
} satisfies Prisma.PerioExamInclude;

export type HistoryExamRow = Prisma.PerioExamGetPayload<{ include: typeof HISTORY_INCLUDE }>;

export const findCompletedForHistory = (patientId: string, organizationId: string) =>
  prisma.perioExam.findMany({
    where: { patient_id: patientId, status: 'completed', ...scoped(organizationId) },
    include: HISTORY_INCLUDE,
    orderBy: [{ exam_date: 'asc' }, { completed_at: 'asc' }],
  });

/** 021 tooth history: the readings of these teeth in every completed exam (skipped teeth left out), oldest exam first. */
export const findToothReadings = (patient_id: string, organization_id: string, teeth: readonly number[]) =>
  prisma.perioToothReading.findMany({
    where: { tooth_number: { in: [...teeth] }, skipped: false, exam: { patient_id, status: 'completed', ...scoped(organization_id) } },
    select: {
      id: true, tooth_number: true, implant: true, mobility: true, furcation_b: true, furcation_l: true, furcation_m: true, furcation_d: true,
      sites: { select: { site: true, probing_depth: true, gingival_margin: true, bleeding: true, suppuration: true } },
      exam: { select: { id: true, exam_date: true, completed_at: true } },
    },
    orderBy: [{ exam: { exam_date: 'asc' } }, { exam: { completed_at: 'asc' } }, { tooth_number: 'asc' }],
  });

export interface CreateExamInput {
  branch_id: string;
  patient_id: string;
  encounter_id: string | null;
  examiner_id: string;
  exam_date: Date;
  notes: string | null;
  exam_type: $Enums.PerioExamType;
  exam_type_label: string | null;
  readings: { tooth_number: number; skipped: boolean; implant: boolean }[];
}

/** One transaction: the exam and its 32 readings (rule P1). */
export const createWithReadings = (input: CreateExamInput, authorize?: (tx: Tx) => Promise<void>) =>
  prisma.$transaction(async (tx) => {
    await authorize?.(tx);
    return tx.perioExam.create({
    data: {
      branch_id: input.branch_id,
      patient_id: input.patient_id,
      encounter_id: input.encounter_id,
      examiner_id: input.examiner_id,
      exam_date: input.exam_date,
      notes: input.notes,
      exam_type: input.exam_type,
      exam_type_label: input.exam_type_label,
      teeth: { create: input.readings },
    },
    include: EXAM_INCLUDE,
    });
  });

/** Research R2 — serialises complete / reopen / tooth saves / header edits of one exam. */
export const withExamLock = <T>(
  examId: string,
  organizationId: string,
  extraEncounterIds: readonly string[],
  fn: (tx: Tx) => Promise<T>,
): Promise<T> =>
  prisma.$transaction(async (tx) => {
    const beforeLock = await tx.perioExam.findFirst({ where: { id: examId, organization_id: organizationId }, select: { encounter_id: true } });
    const expectedEncounterIds = [...new Set([beforeLock?.encounter_id, ...extraEncounterIds].filter((id): id is string => !!id))];
    await lockCareEpisodesForEncounters(tx, organizationId, expectedEncounterIds);
    await tx.$queryRaw`SELECT id FROM perio_exams WHERE id = ${examId}::uuid FOR UPDATE`;
    const afterLock = await tx.perioExam.findFirst({ where: { id: examId, organization_id: organizationId }, select: { encounter_id: true } });
    if (afterLock?.encounter_id && !expectedEncounterIds.includes(afterLock.encounter_id)) {
      throw conflict('errors.stale_update');
    }
    return fn(tx);
  });

export const updateHeader = (tx: Tx, id: string, data: Prisma.PerioExamUncheckedUpdateInput) =>
  tx.perioExam.update({ where: { id }, data, include: EXAM_INCLUDE });

export interface ReadingUpdate {
  skipped?: boolean;
  mobility?: number | null;
  furcation_b?: number | null;
  furcation_l?: number | null;
  furcation_m?: number | null;
  furcation_d?: number | null;
  notes?: string | null;
  implant_status?: $Enums.ImplantPerioStatus | null;
  phenotype?: $Enums.GingivalPhenotype | null;
  ktw_b?: number | null;
  ktw_l?: number | null;
  miller_b?: number | null;
  miller_l?: number | null;
  cej_visible_b?: boolean | null;
  cej_visible_l?: boolean | null;
  step_b?: boolean | null;
  step_l?: boolean | null;
  /** 021 US10 (R21): saveTooth removes a layer here when any of its values changes for this tooth. */
  copied_layers?: string[];
}

export interface SiteUpsert {
  site: SiteCode;
  probing_depth: number | null;
  gingival_margin: number | null;
  bleeding: boolean | null;
  suppuration: boolean;
  plaque: boolean | null;
  plaque_index: number | null;
  gingival_index: number | null;
  mpi: number | null;
  mbi: number | null;
}

/** Research R4 step 4-5: the reading and its given sites, inside the caller's lock. */
export const saveReading = async (tx: Tx, readingId: string, update: ReadingUpdate, sites: SiteUpsert[]) => {
  for (const s of sites) {
    const { site, ...values } = s;
    await tx.perioSite.upsert({
      where: { tooth_reading_id_site: { tooth_reading_id: readingId, site } },
      create: { tooth_reading_id: readingId, site, ...values },
      update: values,
    });
  }
  return tx.perioToothReading.update({
    where: { id: readingId },
    // Always stamp updated_at: it is the overwrite-notice token (research R4), even when only sites changed.
    data: { ...update, updated_at: new Date() },
    include: { sites: true },
  });
};

/** 021 US10 (R21): the exam to copy from — a named completed exam of the same patient, or the latest one. */
export const findCompletedForCopy = (patientId: string, organizationId: string, sourceExamId: string | null, excludeId: string, tx: Tx | typeof prisma = prisma) =>
  sourceExamId
    ? tx.perioExam.findFirst({ where: { id: sourceExamId, patient_id: patientId, status: 'completed', ...scoped(organizationId) }, include: EXAM_INCLUDE })
    : tx.perioExam.findFirst({
        where: { patient_id: patientId, status: 'completed', id: { not: excludeId }, ...scoped(organizationId) },
        include: EXAM_INCLUDE,
        orderBy: [{ exam_date: 'desc' }, { completed_at: 'desc' }],
      });

export interface CopyReadingUpdate extends ReadingUpdate {
  implant?: boolean;
  copied_layers?: string[];
}

/** 021 US10 (R21): one reading's copied fields + its sites, union-merging `copied_layers` (never overwrites it wholesale). */
export const copyIntoReading = async (
  tx: Tx,
  readingId: string,
  update: CopyReadingUpdate,
  sites: { site: SiteCode; values: Partial<SiteUpsert> }[],
  addLayers: readonly string[]
) => {
  for (const s of sites) {
    await tx.perioSite.upsert({
      where: { tooth_reading_id_site: { tooth_reading_id: readingId, site: s.site } },
      create: {
        tooth_reading_id: readingId,
        site: s.site,
        probing_depth: s.values.probing_depth ?? null,
        gingival_margin: s.values.gingival_margin ?? null,
        bleeding: s.values.bleeding ?? null,
        suppuration: s.values.suppuration ?? false,
        plaque: s.values.plaque ?? null,
        plaque_index: s.values.plaque_index ?? null,
        gingival_index: s.values.gingival_index ?? null,
        mpi: s.values.mpi ?? null,
        mbi: s.values.mbi ?? null,
      },
      update: s.values,
    });
  }
  const current = await tx.perioToothReading.findUniqueOrThrow({ where: { id: readingId }, select: { copied_layers: true } });
  const nextLayers = Array.from(new Set([...current.copied_layers, ...addLayers]));
  return tx.perioToothReading.update({
    where: { id: readingId },
    data: { ...update, copied_layers: nextLayers, updated_at: new Date() },
    include: { sites: true },
  });
};

/** 021 US10 (R21): removes layers from `copied_layers` and clears the values they still hold (DELETE /copy). */
export const clearCopiedLayers = async (
  tx: Tx,
  readingId: string,
  layers: readonly string[],
  clearedFields: Partial<ReadingUpdate> & { implant?: boolean },
  clearedSiteFields: Partial<Pick<SiteUpsert, 'probing_depth' | 'gingival_margin' | 'bleeding' | 'plaque'>>
) => {
  const current = await tx.perioToothReading.findUniqueOrThrow({ where: { id: readingId }, select: { copied_layers: true } });
  const remaining = current.copied_layers.filter((l) => !layers.includes(l));
  if (Object.keys(clearedSiteFields).length > 0) {
    await tx.perioSite.updateMany({ where: { tooth_reading_id: readingId }, data: clearedSiteFields });
  }
  return tx.perioToothReading.update({
    where: { id: readingId },
    data: { ...clearedFields, copied_layers: remaining, updated_at: new Date() },
    include: { sites: true },
  });
};

export const complete = (tx: Tx, id: string, data: { summary: Prisma.InputJsonValue; completed_by: string }) =>
  updateHeader(tx, id, {
    status: 'completed',
    summary: data.summary,
    completed_at: new Date(),
    completed_by: data.completed_by,
    was_completed: true,
  });

export const reopen = (tx: Tx, id: string) =>
  updateHeader(tx, id, { status: 'draft', summary: Prisma.DbNull, completed_at: null, completed_by: null });

export const softDelete = (tx: Tx, id: string) =>
  tx.perioExam.update({ where: { id }, data: { deleted_at: new Date() }, select: { id: true, deleted_at: true } });

// ---- assessment (021 US11, MVP v1.16 §10 rule P19/P20) --------------------------------------------------

export const findAssessmentByExamId = (examId: string, tx: Tx | typeof prisma = prisma) =>
  tx.perioAssessment.findUnique({ where: { perio_exam_id: examId } });

/** The patient's most recent assessment before this exam (for FR-072's risk-factor prefill), any status. */
export const findPreviousAssessment = (patientId: string, organizationId: string, excludeExamId: string, tx: Tx | typeof prisma = prisma) =>
  tx.perioAssessment.findFirst({
    where: { patient_id: patientId, branch: { organization_id: organizationId }, perio_exam_id: { not: excludeExamId } },
    orderBy: { created_at: 'desc' },
  });

export interface CreateAssessmentInput {
  perio_exam_id: string;
  patient_id: string;
  branch_id: string;
  suggested: Prisma.InputJsonValue;
  smoking?: $Enums.SmokingStatus | null;
  diabetes?: $Enums.DiabetesStatus | null;
  hba1c?: Prisma.Decimal | number | null;
  hba1c_date?: Date | null;
  teeth_lost_perio?: number | null;
}

export const createAssessment = (tx: Tx, input: CreateAssessmentInput) => tx.perioAssessment.create({ data: input });

export const updateAssessment = (tx: Tx | typeof prisma, id: string, data: Prisma.PerioAssessmentUncheckedUpdateInput) =>
  // A Json column needs Prisma.DbNull, not a plain `null`, to actually clear it.
  tx.perioAssessment.update({ where: { id }, data: { ...data, override_reasons: data.override_reasons === null ? Prisma.DbNull : data.override_reasons } });

export const resetAssessmentToSuggested = (tx: Tx, examId: string) =>
  tx.perioAssessment.updateMany({ where: { perio_exam_id: examId }, data: { status: 'suggested' } });

/**
 * 021 US11 (FR-076, research R2) — confirmed assessments with a recall date, for the follow-up list and the
 * `recall_due` alert. The caller filters out any whose exam is no longer the patient's latest completed one
 * (a later exam superseded it) using {@link findLatestCompletedExamIds}.
 */
export const findRecallCandidates = (organization_id: string, filters: { provider_id?: string; notBefore?: Date }) =>
  prisma.perioAssessment.findMany({
    where: {
      status: 'confirmed',
      next_recall_date: { not: null, ...(filters.notBefore ? { gte: filters.notBefore } : {}) },
      branch: { organization_id },
      ...(filters.provider_id ? { exam: { examiner_id: filters.provider_id } } : {}),
    },
    select: {
      id: true,
      perio_exam_id: true,
      next_recall_date: true,
      exam: {
        select: {
          examiner: { select: NAME_SELECT },
          patient: {
            select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, phone: true },
          },
        },
      },
    },
  });

/** The id of the latest completed exam of every patient in this organisation (one query, used to drop superseded recalls). */
export const findLatestCompletedExamIds = async (organization_id: string): Promise<Map<string, string>> => {
  const rows = await prisma.perioExam.findMany({
    where: { status: 'completed', ...scoped(organization_id) },
    select: { id: true, patient_id: true, exam_date: true, completed_at: true },
    orderBy: [{ exam_date: 'desc' }, { completed_at: 'desc' }],
  });
  const latest = new Map<string, string>();
  for (const row of rows) if (!latest.has(row.patient_id)) latest.set(row.patient_id, row.id);
  return latest;
};
