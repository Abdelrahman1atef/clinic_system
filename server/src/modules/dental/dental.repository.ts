import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERMANENT_TEETH, DECIDUOUS_TEETH } from '../../shared/teeth';

export const findPatient = (patient_id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id: patient_id, branch: { organization_id } }, select: { id: true, branch_id: true, status: true, date_of_birth: true } });

export const findChartByPatient = (patient_id: string) => prisma.dentalChart.findUnique({ where: { patient_id } });

/** 021 hub summary: the type and tooth of every condition of the patient's chart that is not treated. */
export const findOpenConditionsOfPatient = (patient_id: string, organization_id: string) =>
  prisma.toothCondition.findMany({
    where: { status: { not: 'treated' }, tooth_record: { dental_chart: { patient_id, patient: { branch: { organization_id } } } } },
    select: { condition: true, tooth_record_id: true },
  });

/** 019: tooth number + status of every stored tooth record of a patient's chart (none when there is no chart). */
export const listToothStatuses = (patient_id: string) =>
  prisma.toothRecord.findMany({ where: { dental_chart: { patient_id } }, select: { tooth_number: true, status: true } });

export const findChartById = (id: string, organization_id: string) =>
  prisma.dentalChart.findFirst({ where: { id, patient: { branch: { organization_id } } } });

export interface CreateChartInput {
  patient_id: string;
  chart_type: 'adult' | 'child';
}

/** Research R3: race-safe creation. `createMany skipDuplicates` on the unique `patient_id`, then seed
 * teeth only when this call actually created the chart (count === 1). */
export const createChartIfAbsent = async (input: CreateChartInput): Promise<{ created: boolean; chart: Prisma.DentalChartGetPayload<Record<string, never>> }> => {
  return prisma.$transaction(async (tx) => {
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

export const updateChart = (id: string, data: Prisma.DentalChartUncheckedUpdateInput) => prisma.dentalChart.update({ where: { id }, data });

export const findChartWithPatient = (id: string, organization_id: string) =>
  prisma.dentalChart.findFirst({
    where: { id, patient: { branch: { organization_id } } },
    include: { patient: { select: { id: true, status: true } } },
  });

export const findTeethInChart = (ids: readonly string[], dental_chart_id: string) =>
  prisma.toothRecord.findMany({ where: { id: { in: [...ids] }, dental_chart_id }, select: { id: true, tooth_number: true } });

/** Spec §10 rule 9: every row or none. */
export const createConditionsBulk = (rows: Prisma.ToothConditionCreateManyInput[]) =>
  prisma.$transaction((tx) => tx.toothCondition.createManyAndReturn({ data: rows }));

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

/** 015 R12: one transaction; only rows whose status differs are written (the caller filters). */
export const updateTeethStatusTx = (ids: readonly string[], status: Prisma.ToothRecordUncheckedUpdateInput['status']) =>
  prisma.$transaction(async (tx) => {
    await tx.toothRecord.updateMany({ where: { id: { in: [...ids] } }, data: { status } });
    return tx.toothRecord.findMany({ where: { id: { in: [...ids] } } });
  });

export const findTeethStatusInChart = (ids: readonly string[], dental_chart_id: string) =>
  prisma.toothRecord.findMany({ where: { id: { in: [...ids] }, dental_chart_id }, select: { id: true, tooth_number: true, status: true } });

const TEETH_LIST_INCLUDE = {
  conditions: {
    orderBy: { diagnosed_at: 'desc' as const },
    include: { encounter: { select: { id: true, encounter_number: true } } },
  },
  // FR-036: the tooth's existing work — non-cancelled entries still linked to it, oldest first.
  procedures: {
    where: { deleted_at: null, procedure: { status: { not: 'cancelled' } } },
    select: { id: true, kind: true, surfaces: true },
    orderBy: { performed_at: 'asc' as const },
  },
} as const;

export const listTeeth = (dental_chart_id: string) =>
  prisma.toothRecord.findMany({ where: { dental_chart_id }, include: TEETH_LIST_INCLUDE, orderBy: { tooth_number: 'asc' } });

export const findConditionScoped = (id: string, organization_id: string) =>
  prisma.toothCondition.findFirst({
    where: { id, tooth_record: { dental_chart: { patient: { branch: { organization_id } } } } },
    include: { tooth_record: { include: { dental_chart: { include: { patient: { select: { id: true, status: true } } } } } } },
  });

export const createCondition = (data: Prisma.ToothConditionUncheckedCreateInput) => prisma.toothCondition.create({ data });

export const updateCondition = (id: string, data: Prisma.ToothConditionUncheckedUpdateInput) => prisma.toothCondition.update({ where: { id }, data });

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
