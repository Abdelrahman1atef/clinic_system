import prisma from '../../config/db';
import { Prisma } from '@prisma/client';
import { PERMANENT_TEETH, DECIDUOUS_TEETH } from '../../shared/teeth';

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true } });

const PATIENT_FULL_SELECT = {
  id: true,
  branch_id: true,
  patient_number: true,
  first_name: true,
  middle_name: true,
  last_name: true,
  first_name_ar: true,
  last_name_ar: true,
  national_id: true,
  nationality: true,
  phone: true,
  phone_secondary: true,
  whatsapp_number: true,
  email: true,
  address: true,
  emergency_contact_name: true,
  emergency_contact_phone: true,
  medical_notes: true,
  date_of_birth: true,
  gender: true,
} as const;

export const findPatientFull = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: PATIENT_FULL_SELECT });

/** Doctor "own" scope (research R29): has an encounter of this patient as provider. */
export const hasEncounterAsProvider = async (patient_id: string, provider_id: string): Promise<boolean> => {
  const row = await prisma.encounter.findFirst({ where: { patient_id, provider_id }, select: { id: true } });
  return !!row;
};

export const findConditionsForPatient = (patient_id: string) =>
  prisma.toothCondition.findMany({
    where: { tooth_record: { dental_chart: { patient_id } } },
    include: { tooth_record: { select: { tooth_number: true } } },
    orderBy: { diagnosed_at: 'asc' },
  });

export const findProceduresForPatient = (patient_id: string) =>
  prisma.toothProcedure.findMany({
    where: { tooth_record: { dental_chart: { patient_id } }, deleted_at: null },
    include: { tooth_record: { select: { tooth_number: true } } },
    orderBy: { performed_at: 'asc' },
  });

export const findPerioExamsForPatient = (patient_id: string) =>
  prisma.perioExam.findMany({
    where: { patient_id, deleted_at: null },
    include: { teeth: { include: { sites: true } } },
    orderBy: { exam_date: 'asc' },
  });

/** Audit F-004 (D20, MVP v1.61.5 section 10 X2): the cohort export rows - the patient is read only for the birth year, the sex and one stable token per file. */
const COHORT_PATIENT = { select: { id: true, date_of_birth: true, gender: true } } as const;

/** The clinic's time zone - the cohort range is read as the clinic's own calendar days. */
export const findOrganizationTimezone = (id: string) => prisma.organization.findUnique({ where: { id }, select: { timezone: true } });

/** `from` inclusive, `to` exclusive: instants (the start of the first day, the start of the day after the last), in the clinic's time zone. */
export const findCohortConditions = (organization_id: string, from: Date, to: Date) =>
  prisma.toothCondition.findMany({
    where: { diagnosed_at: { gte: from, lt: to }, tooth_record: { dental_chart: { patient: { branch: { organization_id } } } } },
    include: { tooth_record: { select: { tooth_number: true, dental_chart: { select: { patient: COHORT_PATIENT } } } } },
    orderBy: { diagnosed_at: 'asc' },
  });

export const findCohortProcedures = (organization_id: string, from: Date, to: Date) =>
  prisma.toothProcedure.findMany({
    where: { performed_at: { gte: from, lt: to }, deleted_at: null, tooth_record: { dental_chart: { patient: { branch: { organization_id } } } } },
    include: { tooth_record: { select: { tooth_number: true, dental_chart: { select: { patient: COHORT_PATIENT } } } } },
    orderBy: { performed_at: 'asc' },
  });

/** Completed periodontal exams dated inside the range (`exam_date` is a plain date: both days included), optionally of one type. */
export const findCohortPerioExams = (organization_id: string, from: Date, to: Date, exam_type?: string) =>
  prisma.perioExam.findMany({
    where: {
      deleted_at: null,
      status: 'completed',
      exam_date: { gte: from, lte: to },
      branch: { organization_id },
      ...(exam_type ? { exam_type: exam_type as never } : {}),
    },
    include: { patient: COHORT_PATIENT, teeth: { include: { sites: true } } },
    orderBy: { exam_date: 'asc' },
  });

export const findPerioExamById = (id: string, organization_id: string) =>
  prisma.perioExam.findFirst({
    where: { id, branch: { organization_id } },
    include: { teeth: { include: { sites: true } } },
  });

// ---- imports ---------------------------------------------------------------------------------

export const createImport = (data: Prisma.ClinicalImportUncheckedCreateInput) => prisma.clinicalImport.create({ data });

export const findImportById = (id: string, organization_id: string) =>
  prisma.clinicalImport.findFirst({ where: { id, branch: { organization_id } } });

/** Serialize apply/discard against the import row and commit every imported dental row with its terminal status. */
export const applyImportAtomically = async (input: {
  id: string;
  organization_id: string;
  user_id: string;
  confirm_mismatch: boolean;
  item_ids: readonly string[];
  chart_type: Prisma.DentalChartCreateManyInput['chart_type'];
  allowed_branch_ids?: readonly string[];
}) => prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM clinical_imports WHERE id = ${input.id}::uuid FOR UPDATE`;
  const row = await tx.clinicalImport.findFirst({ where: { id: input.id, branch: { organization_id: input.organization_id } } });
  if (!row || (input.allowed_branch_ids && !input.allowed_branch_ids.includes(row.branch_id))) return { kind: 'not_found' as const };
  if (row.status !== 'previewed') return { kind: 'not_previewed' as const };
  if (row.patient_mismatch && !input.confirm_mismatch) return { kind: 'mismatch' as const };

  const chartInsert = await tx.dentalChart.createMany({
    data: [{ patient_id: row.patient_id, chart_type: input.chart_type }],
    skipDuplicates: true,
  });
  const chart = await tx.dentalChart.findUniqueOrThrow({ where: { patient_id: row.patient_id } });
  if (chartInsert.count === 1) {
    const teeth = input.chart_type === 'adult' ? PERMANENT_TEETH : DECIDUOUS_TEETH;
    await tx.toothRecord.createMany({ data: teeth.map((tooth) => ({ dental_chart_id: chart.id, tooth_number: tooth.number })), skipDuplicates: true });
  }

  const items = row.items as Array<{
    id: string;
    kind: string;
    mappable: boolean;
    toothNumber?: number | null;
    conditionType?: string | null;
    result_id?: string;
    accepted?: boolean;
  }>;
  const selected = new Set(input.item_ids);
  const chosen = items.filter((item) => selected.has(item.id) && item.mappable && item.kind === 'condition' && item.toothNumber && item.conditionType);
  if (chosen.length) {
    const toothNumbers = [...new Set(chosen.map((item) => item.toothNumber!))];
    await tx.toothRecord.createMany({ data: toothNumbers.map((tooth_number) => ({ dental_chart_id: chart.id, tooth_number })), skipDuplicates: true });
    const teethByNumber = await tx.toothRecord.findMany({ where: { dental_chart_id: chart.id, tooth_number: { in: toothNumbers } }, select: { id: true, tooth_number: true } });
    const toothIds = new Map(teethByNumber.map((tooth) => [tooth.tooth_number, tooth.id]));
    for (const item of chosen) {
      const condition = await tx.toothCondition.create({
        data: {
          tooth_record_id: toothIds.get(item.toothNumber!)!,
          condition: item.conditionType as Prisma.ToothConditionUncheckedCreateInput['condition'],
          severity: 'mild',
          surfaces: [],
          description: null,
          detail: null,
          lesion_type: null,
          secondary: false,
          under_crown: false,
          clinical_import_id: row.id,
          recorded_by: input.user_id,
        },
      });
      item.result_id = condition.id;
      item.accepted = true;
    }
  }

  const updated = await tx.clinicalImport.update({
    where: { id: row.id },
    data: { status: 'applied', applied_at: new Date(), items: items as unknown as Prisma.InputJsonValue },
  });
  return { kind: 'applied' as const, row: updated, items, chart_created: chartInsert.count === 1, chart_id: chart.id, branch_id: row.branch_id };
});

export const discardImportAtomically = async (id: string, organization_id: string, allowed_branch_ids?: readonly string[]) => prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM clinical_imports WHERE id = ${id}::uuid FOR UPDATE`;
  const row = await tx.clinicalImport.findFirst({ where: { id, branch: { organization_id } } });
  if (!row || (allowed_branch_ids && !allowed_branch_ids.includes(row.branch_id))) return { kind: 'not_found' as const };
  if (row.status !== 'previewed') return { kind: 'not_previewed' as const };
  const updated = await tx.clinicalImport.update({ where: { id: row.id }, data: { status: 'discarded' } });
  return { kind: 'discarded' as const, row: updated, branch_id: row.branch_id };
});

export const ensureChartIdForPatient = (patient_id: string) =>
  prisma.dentalChart.findUnique({ where: { patient_id }, select: { id: true } });
