import { Prisma, type $Enums } from '@prisma/client';
import prisma from '../../config/db';
import type { SiteCode } from '../../shared/perio';
import { beforeTimestamp, type TimelinePage } from '../../shared/timeline-page';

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

export const findEncounter = (id: string, organization_id: string) =>
  prisma.encounter.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, patient_id: true, status: true } });

export const findUser = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { id: true, is_provider: true, status: true } });

export const findOrganizationTimezone = (id: string) =>
  prisma.organization.findUnique({ where: { id }, select: { timezone: true } });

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
export const createWithReadings = (input: CreateExamInput) =>
  prisma.perioExam.create({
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

/** Research R2 — serialises complete / reopen / tooth saves / header edits of one exam. */
export const withExamLock = <T>(examId: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM perio_exams WHERE id = ${examId}::uuid FOR UPDATE`;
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
}

export interface SiteUpsert {
  site: SiteCode;
  probing_depth: number | null;
  gingival_margin: number | null;
  bleeding: boolean;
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
