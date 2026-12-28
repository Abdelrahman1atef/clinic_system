import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERMANENT_TEETH, DECIDUOUS_TEETH } from '../../shared/teeth';
import { PERSON_SELECT } from '../../shared/person';
import type { SurfaceDetails } from '../../shared/dental-rules';
import { MOBILITY_CLEARED } from './dental.constants';
import { lockCareEpisodeForEncounter } from '../care-episode/care-episode.lock';

type EpisodeWriteAuthorization = (tx: Prisma.TransactionClient) => Promise<void>;

const authorizeEncounterWrite = async (tx: Prisma.TransactionClient, encounterId?: string | null, authorize?: EpisodeWriteAuthorization) => {
  if (!encounterId || !authorize) return;
  await lockCareEpisodeForEncounter(tx, encounterId);
  await authorize(tx);
};

/** 021: a condition write carries its per-surface caries detail as an object, or `null` to clear it. */
type WithSurfaceDetails<T> = Omit<T, 'surface_details'> & { surface_details?: SurfaceDetails | null };

const surfaceDetailsJson = (value: SurfaceDetails | null | undefined) =>
  value === undefined ? undefined : value === null ? Prisma.DbNull : (value as Prisma.InputJsonObject);

export const findPatient = (patient_id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id: patient_id, branch: { organization_id } }, select: { id: true, branch_id: true, status: true, date_of_birth: true } });

export const findChartByPatient = (patient_id: string) => prisma.dentalChart.findUnique({ where: { patient_id } });

/** 021 hub summary: the type and tooth of every condition of the patient's chart that is not treated. */
export const findOpenConditionsOfPatient = (patient_id: string, organization_id: string) =>
  prisma.toothCondition.findMany({
    where: { status: { not: 'treated' }, tooth_record: { dental_chart: { patient_id, patient: { branch: { organization_id } } } } },
    select: { condition: true, tooth_record_id: true, tooth_record: { select: { tooth_number: true } } },
  });

/** 019: tooth number + status of every stored tooth record of a patient's chart (none when there is no chart). */
export const listToothStatuses = (patient_id: string) =>
  prisma.toothRecord.findMany({ where: { dental_chart: { patient_id } }, select: { tooth_number: true, status: true } });

export const findChartById = (id: string, organization_id: string) =>
  prisma.dentalChart.findFirst({ where: { id, patient: { branch: { organization_id } } } });

export interface CreateChartInput {
  patient_id: string;
  chart_type: 'adult' | 'child';
  encounter_id?: string | null;
  authorize?: EpisodeWriteAuthorization;
}

/** Research R3: race-safe creation. `createMany skipDuplicates` on the unique `patient_id`, then seed
 * teeth only when this call actually created the chart (count === 1). */
export const createChartIfAbsent = async (input: CreateChartInput): Promise<{ created: boolean; chart: Prisma.DentalChartGetPayload<Record<string, never>> }> => {
  return prisma.$transaction(async (tx) => {
    await authorizeEncounterWrite(tx, input.encounter_id, input.authorize);
    const result = await tx.dentalChart.createMany({ data: [{ patient_id: input.patient_id, chart_type: input.chart_type }], skipDuplicates: true });
    const chart = await tx.dentalChart.findUniqueOrThrow({ where: { patient_id: input.patient_id } });
    if (result.count === 1) {
      const teeth = input.chart_type === 'adult' ? PERMANENT_TEETH : DECIDUOUS_TEETH;
      await tx.toothRecord.createMany({
        data: teeth.map((t) => ({ dental_chart_id: chart.id, tooth_number: t.number })),
        skipDuplicates: true,
      });
    }
    return { created: result.count === 1, chart };
  });
};

export const addMissingTeeth = async (dental_chart_id: string, numbers: readonly number[]) =>
  prisma.toothRecord.createMany({ data: numbers.map((n) => ({ dental_chart_id, tooth_number: n })), skipDuplicates: true });

/** FR-023: an empty `data` is a no-op for Prisma (no UPDATE, so `@updatedAt` never fires) — set it explicitly. */
export const touchChart = (id: string) => prisma.dentalChart.update({ where: { id }, data: { last_updated_at: new Date() } });

export const removeChartWorkWithin = async (tx: Prisma.TransactionClient, procedureId: string) => {
  const work = await tx.toothProcedure.findUnique({
    where: { procedure_id: procedureId },
    select: { id: true, deleted_at: true, tooth_record: { select: { dental_chart_id: true } } },
  });
  if (!work || work.deleted_at) return;
  const now = new Date();
  await tx.toothProcedure.update({ where: { id: work.id }, data: { deleted_at: now } });
  await tx.dentalChart.update({ where: { id: work.tooth_record.dental_chart_id }, data: { last_updated_at: now } });
};

export const updateChart = (id: string, data: Prisma.DentalChartUncheckedUpdateInput) => prisma.dentalChart.update({ where: { id }, data });

/**
 * The chart settings write, with the version check inside it when the caller names one: the `where` carries `updated_at`, so two receptionists
 * holding the same version cannot both win - the second answers null and the service turns that into `errors.stale_write`. The teeth the chart type
 * adds are created in the same transaction, so a refused write leaves no half-changed chart behind.
 */
export const updateChartWithContext = (
  id: string,
  data: Prisma.DentalChartUncheckedUpdateInput,
  missingTeeth: readonly number[],
  encounterId?: string | null,
  authorize?: EpisodeWriteAuthorization,
  expected?: Date | null,
) => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  if (expected) {
    const claimed = await tx.dentalChart.updateMany({ where: { id, last_updated_at: expected }, data });
    if (claimed.count === 0) return null;
  } else {
    await tx.dentalChart.update({ where: { id }, data });
  }
  if (missingTeeth.length > 0) {
    await tx.toothRecord.createMany({ data: missingTeeth.map((tooth_number) => ({ dental_chart_id: id, tooth_number })), skipDuplicates: true });
  }
  return tx.dentalChart.findUniqueOrThrow({ where: { id } });
});

export const findChartWithPatient = (id: string, organization_id: string) =>
  prisma.dentalChart.findFirst({
    where: { id, patient: { branch: { organization_id } } },
    include: { patient: { select: { id: true, status: true } } },
  });

export const findTeethInChart = (ids: readonly string[], dental_chart_id: string) =>
  prisma.toothRecord.findMany({ where: { id: { in: [...ids] }, dental_chart_id }, select: { id: true, tooth_number: true, status: true } });

/** Spec §10 rule 9: every row or none (whole-tooth rows: no surface details). */
export const createConditionsBulk = (
  rows: Omit<Prisma.ToothConditionCreateManyInput, 'surface_details'>[],
  encounterId?: string | null,
  authorize?: EpisodeWriteAuthorization,
) => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  return tx.toothCondition.createManyAndReturn({ data: rows });
});

/** 021 rule 19: the kinds of the existing work on these teeth (non-cancelled entries still linked), per tooth record. */
export const findWorkKindsOfTeeth = (tooth_record_ids: readonly string[]) =>
  prisma.toothProcedure.findMany({
    where: { tooth_record_id: { in: [...tooth_record_ids] }, deleted_at: null, procedure: { status: { not: 'cancelled' } } },
    select: { tooth_record_id: true, kind: true },
  });

export const findToothById = (id: string) => prisma.toothRecord.findUnique({ where: { id }, include: { dental_chart: true } });

export const findToothScoped = (id: string, organization_id: string) =>
  prisma.toothRecord.findFirst({
    where: { id, dental_chart: { patient: { branch: { organization_id } } } },
    include: { dental_chart: { include: { patient: { select: { id: true, status: true } } } } },
  });

export const findToothByChartAndNumber = (dental_chart_id: string, tooth_number: number) =>
  prisma.toothRecord.findUnique({ where: { dental_chart_id_tooth_number: { dental_chart_id, tooth_number } } });

export const ensureToothRecord = async (dental_chart_id: string, tooth_number: number) => {
  await prisma.toothRecord.createMany({ data: [{ dental_chart_id, tooth_number }], skipDuplicates: true });
  return prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id, tooth_number } } });
};

export const updateTooth = (id: string, data: Prisma.ToothRecordUncheckedUpdateInput) => prisma.toothRecord.update({ where: { id }, data });

/** 021 US7: `PUT /teeth/:id` answers with who recorded the chart mobility (the panel names them). */
export const updateToothWithRecorder = (id: string, data: Prisma.ToothRecordUncheckedUpdateInput) =>
  prisma.toothRecord.update({ where: { id }, data, include: { mobility_recorder: { select: PERSON_SELECT } } });

export const updateToothWithRecorderInEpisode = (
  id: string,
  data: Prisma.ToothRecordUncheckedUpdateInput,
  encounterId: string | null,
  authorize?: EpisodeWriteAuthorization,
) => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  return tx.toothRecord.update({ where: { id }, data, include: { mobility_recorder: { select: PERSON_SELECT } } });
});

/** Audit CLN-04: the tooth update only when the record is still at the version the writer read; `null` when someone changed it first. */
export const updateToothIfCurrent = async (id: string, expected: Date, data: Prisma.ToothRecordUncheckedUpdateInput) => {
  const claimed = await prisma.toothRecord.updateMany({ where: { id, updated_at: expected }, data: data as Prisma.ToothRecordUncheckedUpdateManyInput });
  return claimed.count === 1 ? prisma.toothRecord.findUniqueOrThrow({ where: { id }, include: { mobility_recorder: { select: PERSON_SELECT } } }) : null;
};

export const updateToothIfCurrentInEpisode = async (
  id: string,
  expected: Date,
  data: Prisma.ToothRecordUncheckedUpdateInput,
  encounterId: string | null,
  authorize?: EpisodeWriteAuthorization,
) => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  const claimed = await tx.toothRecord.updateMany({ where: { id, updated_at: expected }, data: data as Prisma.ToothRecordUncheckedUpdateManyInput });
  return claimed.count === 1 ? tx.toothRecord.findUniqueOrThrow({ where: { id }, include: { mobility_recorder: { select: PERSON_SELECT } } }) : null;
});

/** 015 R12: one transaction; only rows whose status differs are written (the caller filters). 021: a status change
 * clears the missing-tooth detail (MVP v1.16 §10, `missing_detail` only while missing); US7: a tooth set missing loses
 * its chart mobility. */
export const updateTeethStatusTx = (ids: readonly string[], status: Prisma.ToothRecordUncheckedUpdateInput['status'], encounterId?: string | null, authorize?: EpisodeWriteAuthorization) =>
  prisma.$transaction(async (tx) => {
    await authorizeEncounterWrite(tx, encounterId, authorize);
    await tx.toothRecord.updateMany({ where: { id: { in: [...ids] } }, data: { status, missing_detail: null, ...(status === 'missing' ? MOBILITY_CLEARED : {}) } });
    return tx.toothRecord.findMany({ where: { id: { in: [...ids] } } });
  });

export const findTeethStatusInChart = (ids: readonly string[], dental_chart_id: string) =>
  prisma.toothRecord.findMany({
    where: { id: { in: [...ids] }, dental_chart_id },
    select: { id: true, tooth_number: true, status: true, missing_detail: true, mobility: true },
  });

/** 021 US6 (rule 15): the state of these teeth of a chart — status and the types of their open conditions. */
export const findToothStates = (dental_chart_id: string, numbers: readonly number[]) =>
  prisma.toothRecord.findMany({
    where: { dental_chart_id, tooth_number: { in: [...numbers] } },
    select: { id: true, tooth_number: true, status: true, conditions: { where: { status: { not: 'treated' } }, select: { condition: true } } },
  });

/** 011: the kind a planned item gives the procedure that completes it (the treatment-plan hook derives it later). */
export const findPlannedKind = (id: string) => prisma.plannedProcedure.findUnique({ where: { id }, select: { dental_kind: true } });

const TEETH_LIST_INCLUDE = {
  conditions: {
    orderBy: { diagnosed_at: 'desc' as const },
    // Audit C4-18: who recorded the condition.
    include: { encounter: { select: { id: true, encounter_number: true } }, recorder: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } },
  },
  // FR-036: the tooth's existing work — non-cancelled entries still linked to it, oldest first. 021 US6: with the
  // material (structured and free text), the pin and the teeth spanning work covers.
  procedures: {
    where: { deleted_at: null, procedure: { status: { not: 'cancelled' } } },
    select: { id: true, kind: true, surfaces: true, material: true, material_code: true, parapulpal_pin: true, covered_teeth: true },
    orderBy: { performed_at: 'asc' as const },
  },
  // 021 US7: who recorded the chart mobility — named with the latest mobility (the record itself is not returned).
  mobility_recorder: { select: PERSON_SELECT },
} as const;

export const listTeeth = (dental_chart_id: string) =>
  prisma.toothRecord.findMany({ where: { dental_chart_id }, include: TEETH_LIST_INCLUDE, orderBy: { tooth_number: 'asc' } });

export const findConditionScoped = (id: string, organization_id: string) =>
  prisma.toothCondition.findFirst({
    where: { id, tooth_record: { dental_chart: { patient: { branch: { organization_id } } } } },
    include: { tooth_record: { include: { dental_chart: { include: { patient: { select: { id: true, status: true } } } } } } },
  });

export const createCondition = ({ surface_details, ...data }: WithSurfaceDetails<Prisma.ToothConditionUncheckedCreateInput>, authorize?: EpisodeWriteAuthorization) =>
  prisma.$transaction(async (tx) => {
    await authorizeEncounterWrite(tx, data.encounter_id, authorize);
    return tx.toothCondition.create({
      data: { ...data, surface_details: surfaceDetailsJson(surface_details) },
    include: { recorder: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } },
    });
  });

export const updateCondition = (
  id: string,
  { surface_details, ...data }: WithSurfaceDetails<Prisma.ToothConditionUncheckedUpdateInput>,
  encounterId?: string | null,
  authorize?: EpisodeWriteAuthorization,
) => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  return tx.toothCondition.update({ where: { id }, data: { ...data, surface_details: surfaceDetailsJson(surface_details) } });
});

export const findEncounterForLink = (encounter_id: string, patient_id: string) =>
  prisma.encounter.findFirst({ where: { id: encounter_id, patient_id }, select: { id: true, patient_id: true, status: true } });

// ---- tooth procedures -----------------------------------------------------------------------------

export const findToothProcedureByProcedure = (procedure_id: string) => prisma.toothProcedure.findUnique({ where: { procedure_id } });

export const findServiceKind = (id: string) => prisma.service.findUnique({ where: { id }, select: { dental_kind: true } });

export const upsertToothProcedure = (procedure_id: string, tooth_record_id: string, data: Omit<Prisma.ToothProcedureUncheckedCreateInput, 'tooth_record_id' | 'procedure_id'>) =>
  prisma.toothProcedure.upsert({
    where: { procedure_id },
    create: { procedure_id, tooth_record_id, ...data },
    update: { tooth_record_id, deleted_at: null, ...data },
  });

export const softRemoveToothProcedure = (procedure_id: string) =>
  prisma.toothProcedure.updateMany({ where: { procedure_id }, data: { deleted_at: new Date() } });

export const findConditionsForResolve = (ids: readonly string[], tooth_record_id: string) =>
  prisma.toothCondition.findMany({
    where: { id: { in: [...ids] }, tooth_record_id, status: { not: 'treated' } },
  });

export const resolveConditions = (ids: readonly string[], at: Date) =>
  prisma.toothCondition.updateMany({ where: { id: { in: [...ids] } }, data: { status: 'treated', resolved_at: at } });

// ---- 021 chart-derived suggestions (MVP v1.16 §9 rule 22) --------------------------------------------

/**
 * The teeth of the patient's chart a visit touched — a condition linked to it, or a tooth procedure of it that is still on
 * the tooth (procedure not cancelled) — with their status and the conditions the rule table reads: the open ones and any
 * linked to the visit (a caries diagnosed and treated in the same visit is still that visit's diagnosis). Chart order.
 */
export const findTeethTouchedBy = (encounter_id: string, patient_id: string) =>
  prisma.toothRecord.findMany({
    where: {
      dental_chart: { patient_id },
      OR: [
        { conditions: { some: { encounter_id } } },
        { procedures: { some: { deleted_at: null, procedure: { encounter_id, status: { not: 'cancelled' } } } } },
      ],
    },
    select: {
      tooth_number: true,
      status: true,
      conditions: {
        where: { OR: [{ status: { not: 'treated' } }, { encounter_id }] },
        select: { condition: true, detail: true, lesion_type: true, surface_details: true },
      },
    },
    orderBy: { tooth_number: 'asc' },
  });

// ---- 021 tooth history (MVP v1.16 §7 rule 10) ------------------------------------------------------

const VISIT_REF = { select: { id: true, encounter_number: true } } as const;

/** The patient's chart, scoped to the organisation (null when the patient has none). */
export const findChartOfPatient = (patient_id: string, organization_id: string) =>
  prisma.dentalChart.findFirst({ where: { patient_id, patient: { branch: { organization_id } } }, select: { id: true } });

export const findTeethOfChart = (dental_chart_id: string, numbers: readonly number[]) =>
  prisma.toothRecord.findMany({ where: { dental_chart_id, tooth_number: { in: [...numbers] } }, select: { id: true, tooth_number: true } });

/** Every condition of these tooth records — treated ones too: the history keeps them. */
export const findConditionsOfTeeth = (tooth_record_ids: readonly string[]) =>
  prisma.toothCondition.findMany({
    where: { tooth_record_id: { in: [...tooth_record_ids] } },
    select: {
      id: true, tooth_record_id: true, condition: true, surfaces: true, severity: true, description: true, status: true, diagnosed_at: true, resolved_at: true,
      detail: true, lesion_type: true, surface_details: true, secondary: true, under_crown: true,
      encounter: VISIT_REF,
    },
  });

/**
 * The tooth procedures that touch these teeth of the chart: the rows placed on one of them, and (021 US6) spanning work
 * — dentures, overdentures, bars — whose `covered_teeth` include one of them although its row sits on another tooth.
 * The history source labels such a row `covered`.
 */
const touchingTeeth = (dental_chart_id: string, numbers: readonly number[]): Prisma.ToothProcedureWhereInput[] => [
  { tooth_record: { dental_chart_id, tooth_number: { in: [...numbers] } } },
  { tooth_record: { dental_chart_id }, covered_teeth: { hasSome: [...numbers] } },
];

/** Cancelled procedures included (shown with that state, §21 hub case 5); a row whose procedure left the tooth is not. */
export const findToothProceduresTouching = (dental_chart_id: string, numbers: readonly number[]) =>
  prisma.toothProcedure.findMany({
    where: { deleted_at: null, OR: touchingTeeth(dental_chart_id, numbers) },
    select: {
      id: true, kind: true, surfaces: true, material: true, material_code: true, parapulpal_pin: true, covered_teeth: true, shade: true, performed_at: true,
      tooth_record: { select: { tooth_number: true } },
      procedure: { select: { id: true, name: true, status: true, encounter: VISIT_REF, provider: { select: PERSON_SELECT } } },
    },
  });

/** The visit of each procedure — for audit entries a procedure caused (`procedure:<id>`). */
export const findProcedureVisits = (procedure_ids: readonly string[]) =>
  prisma.procedure.findMany({ where: { id: { in: [...procedure_ids] } }, select: { id: true, encounter: VISIT_REF } });

export const listToothProcedures = (tooth_record_id: string) =>
  prisma.toothProcedure.findMany({
    where: { tooth_record_id, deleted_at: null },
    orderBy: { performed_at: 'desc' },
    include: {
      procedure: {
        select: {
          id: true, name: true, status: true, performed_at: true,
          encounter: { select: { id: true, encounter_number: true } },
          provider: { select: { id: true, first_name: true, last_name: true } },
        },
      },
    },
  });
