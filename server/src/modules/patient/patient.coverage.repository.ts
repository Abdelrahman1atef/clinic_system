import type { $Enums, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';

/** MVP v1.16 §7 rule 13 (021 research R34): the patient's coverages — one current row, the replaced ones as history. */

const COVERAGE_INCLUDE = {
  insurance_company: { select: { id: true, name: true, name_ar: true, is_active: true } },
  recorder: { select: PERSON_SELECT },
} satisfies Prisma.PatientCoverageInclude;

export type CoverageRow = Prisma.PatientCoverageGetPayload<{ include: typeof COVERAGE_INCLUDE }>;

/** The stored fields of a coverage (rule 13); `is_current`, the dates and the recorder are this repository's to set. */
export type CoverageData = Omit<Prisma.PatientCoverageUncheckedCreateInput, 'id' | 'patient_id' | 'is_current' | 'valid_from' | 'valid_to' | 'created_at' | 'updated_at'>;

/** Appointment statuses that count as *booked* for the bell (MVP v1.16 §6 rule 12); 039: a patient paying at the desk too. */
const BOOKED: $Enums.AppointmentStatus[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress'];

export const findCurrent = (patient_id: string) => prisma.patientCoverage.findFirst({ where: { patient_id, is_current: true }, include: COVERAGE_INCLUDE });

/** Newest first: the current coverage, then the ones it replaced. */
export const findHistory = (patient_id: string) =>
  prisma.patientCoverage.findMany({
    where: { patient_id },
    include: COVERAGE_INCLUDE,
    orderBy: [{ is_current: 'desc' }, { valid_from: 'desc' }, { created_at: 'desc' }, { id: 'desc' }],
  });

/**
 * Rule 13: ends the current coverage (`valid_to` = `day`) and records the new one in one transaction. A patient-level
 * advisory lock serialises two saves of the same patient, so the partial unique index on the current row is never
 * hit; the replaced row is returned as it was, for the audit trail.
 */
/** 037 (MVP v1.33 §7 rule 13): the patient's ID number and its type — an insurance coverage needs both. */
export const findIdentity = (patient_id: string) =>
  prisma.patient.findUnique({ where: { id: patient_id }, select: { national_id: true, national_id_type: true } });

export interface IdentityUpdate {
  national_id: string;
  national_id_type: $Enums.NationalIdType;
}

export const replaceCurrent = (patient_id: string, data: CoverageData, day: Date, identity?: IdentityUpdate) =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`patient_coverage:${patient_id}`}))`;
    // 037: the ID the coverage request carried is written on the patient in the same transaction.
    if (identity) await tx.patient.update({ where: { id: patient_id }, data: identity });
    const previous = await tx.patientCoverage.findFirst({ where: { patient_id, is_current: true } });
    if (previous) await tx.patientCoverage.update({ where: { id: previous.id }, data: { is_current: false, valid_to: day } });
    const created = await tx.patientCoverage.create({ data: { ...data, patient_id, is_current: true, valid_from: day }, include: COVERAGE_INCLUDE });
    return { previous, created };
  });

/** The current coverage of each of these patients (the Today board's cards) — one query. */
export const findOnForPatients = (patient_ids: string[], day: Date) =>
  prisma.patientCoverage.findMany({
    where: { patient_id: { in: patient_ids }, valid_from: { lte: day }, OR: [{ valid_to: null }, { valid_to: { gt: day } }] },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    distinct: ['patient_id'],
    select: { patient_id: true, file_type: true, card_expiry: true, insurance_company: { select: { id: true, name: true, name_ar: true } } },
  });

/**
 * The bell (MVP v1.16 §6 rule 12): current insurance cards expiring by `expiryUntil` (expired ones included) of the
 * organisation's patients with an appointment booked between `from` and `to` — with `providerId` only theirs.
 */
export const findCardsDueForBooked = (p: { organization_id: string; from: Date; to: Date; expiryUntil: Date; providerId?: string }) =>
  prisma.patientCoverage.findMany({
    where: {
      is_current: true,
      file_type: 'insurance',
      card_expiry: { lte: p.expiryUntil },
      patient: {
        branch: { organization_id: p.organization_id },
        appointments: { some: { date: { gte: p.from, lte: p.to }, status: { in: BOOKED }, ...(p.providerId ? { provider_id: p.providerId } : {}) } },
      },
    },
    select: {
      patient_id: true,
      card_expiry: true,
      insurance_company: { select: { name: true, name_ar: true } },
      patient: { select: PERSON_SELECT },
    },
    orderBy: [{ card_expiry: 'asc' }, { patient_id: 'asc' }],
  });

export const findOrganizationTimezone = (id: string) => prisma.organization.findUnique({ where: { id }, select: { timezone: true } });

/**
 * 022 research R5: the coverage in force on `day` — `valid_from <= day < valid_to` (half-open; `valid_to` NULL = still
 * current), newest recorded first. A same-day replacement leaves a row with `valid_from = valid_to = day`, which the
 * half-open range skips.
 */
export const findOn = (patient_id: string, day: Date) =>
  prisma.patientCoverage.findFirst({
    where: { patient_id, valid_from: { lte: day }, OR: [{ valid_to: null }, { valid_to: { gt: day } }] },
    include: COVERAGE_INCLUDE,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });
