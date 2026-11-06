import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/** The only file touching Prisma for visit intakes (constitution VI). Rows are never deleted (020 research R1). */

const NAME_SELECT = { id: true, first_name: true, last_name: true } as const;

export const INTAKE_INCLUDE = {
  recorder: { select: NAME_SELECT },
  updater: { select: NAME_SELECT },
} satisfies Prisma.VisitIntakeInclude;

export type IntakeRow = Prisma.VisitIntakeGetPayload<{ include: typeof INTAKE_INCLUDE }>;

/** The row an appointment carries (unique `appointment_id`). */
export const findByAppointment = (appointment_id: string) =>
  prisma.visitIntake.findUnique({ where: { appointment_id }, include: INTAKE_INCLUDE });

/** The row of a visit that has no appointment (unique `encounter_id`). */
export const findByEncounter = (encounter_id: string) =>
  prisma.visitIntake.findUnique({ where: { encounter_id }, include: INTAKE_INCLUDE });

/** 021 research R10: which of these appointments carry an intake — one query for the whole Today board. */
export const findAppointmentIdsWithIntake = async (appointmentIds: readonly string[]): Promise<string[]> => {
  if (appointmentIds.length === 0) return [];
  const rows = await prisma.visitIntake.findMany({ where: { appointment_id: { in: [...appointmentIds] } }, select: { appointment_id: true } });
  return rows.map((r) => r.appointment_id).filter((id): id is string => id !== null);
};

/** The patient's most recent intake, whichever parent carries it. */
export const latestForPatient = (patient_id: string) =>
  prisma.visitIntake.findFirst({ where: { patient_id }, orderBy: { created_at: 'desc' }, include: INTAKE_INCLUDE });

/** 053 (MVP v1.51 §28 RX7): the patient's most recent recorded weight and when it was recorded. */
export const latestWeightForPatient = (patient_id: string) =>
  prisma.visitIntake.findFirst({ where: { patient_id, weight: { not: null } }, orderBy: { updated_at: 'desc' }, select: { weight: true, updated_at: true } });

/**
 * First save. Answers `null` when another request created the row for the same parent a moment earlier (the
 * unique index refused this one) — the caller then replaces that row instead.
 */
export const create = async (data: Prisma.VisitIntakeUncheckedCreateInput): Promise<IntakeRow | null> => {
  try {
    return await prisma.visitIntake.create({ data, include: INTAKE_INCLUDE });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
};

export const update = (id: string, data: Prisma.VisitIntakeUncheckedUpdateInput) =>
  prisma.visitIntake.update({ where: { id }, data, include: INTAKE_INCLUDE });

/** Audit CLN-04: the replace only when the row is still at the version the writer read; `null` when someone saved first. */
export const updateIfCurrent = async (id: string, expected: Date, data: Prisma.VisitIntakeUncheckedUpdateInput) => {
  const claimed = await prisma.visitIntake.updateMany({ where: { id, updated_at: expected }, data: data as Prisma.VisitIntakeUncheckedUpdateManyInput });
  return claimed.count === 1 ? prisma.visitIntake.findUniqueOrThrow({ where: { id }, include: INTAKE_INCLUDE }) : null;
};

// ---- lookups the save rules need ----------------------------------------------------------------------------

export const findPatientStatus = (id: string) => prisma.patient.findUnique({ where: { id }, select: { status: true } });

/** The branch's calendar day is read in its organisation's time zone (spec §5; branches carry no zone of their own). */
export const findBranchTimezone = async (branch_id: string): Promise<string> => {
  const branch = await prisma.branch.findUnique({ where: { id: branch_id }, select: { organization: { select: { timezone: true } } } });
  return branch?.organization.timezone ?? 'UTC';
};
