import prisma from '../../config/db';
import { Prisma } from '@prisma/client';

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true } });

const PATIENT_FULL_SELECT = {
  id: true,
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

export const updateImport = (id: string, data: Prisma.ClinicalImportUncheckedUpdateInput) =>
  prisma.clinicalImport.update({ where: { id }, data });

export const ensureChartIdForPatient = (patient_id: string) =>
  prisma.dentalChart.findUnique({ where: { patient_id }, select: { id: true } });
