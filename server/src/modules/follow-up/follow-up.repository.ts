import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/** The only file touching Prisma for the follow-up list (constitution VI). Read-only: a row is derived, never stored. */

export const findOrganizationTimezone = (id: string) => prisma.organization.findUnique({ where: { id }, select: { timezone: true } });

const PATIENT_SELECT = {
  id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, phone: true,
} as const;

const PROVIDER_SELECT = { id: true, first_name: true, last_name: true } as const;

/** Only what a row needs: no complaint, note, finding or any other visit content leaves the repository (FR-014). */
const CANDIDATE_SELECT = {
  id: true,
  // 047 (MVP v1.45 §6 rule 35): the visit's branch — a branch-limited member's list keeps their branches' rows.
  branch_id: true,
  patient_id: true,
  provider_id: true,
  start_time: true,
  encounter_date: true,
  follow_up_date: true,
  follow_up_notes: true,
  patient: { select: PATIENT_SELECT },
  provider: { select: PROVIDER_SELECT },
} satisfies Prisma.EncounterSelect;

export type CandidateRow = Prisma.EncounterGetPayload<{ select: typeof CANDIDATE_SELECT }>;

export interface CandidateFilters {
  organization_id: string;
  provider_id?: string;
  /** Rows dated before this day (the follow-up date, or the visit date without one) are left out; omitted = no limit. */
  notBefore?: Date;
  /** 023: only the follow-ups dated this day (the *Follow-up due* message). */
  followUpDate?: Date;
}

/**
 * Research R7 query 1 — completed visits whose follow-up was requested, of active patients, in the caller's reach.
 * The `(branch_id, follow_up_needed, follow_up_date)` index keeps it off a full scan.
 */
export const findCandidates = (f: CandidateFilters) =>
  prisma.encounter.findMany({
    where: {
      branch: { organization_id: f.organization_id },
      follow_up_needed: true,
      status: 'completed',
      patient: { status: 'active' },
      ...(f.provider_id ? { provider_id: f.provider_id } : {}),
      ...(f.followUpDate ? { follow_up_date: f.followUpDate } : {}),
      ...(f.notBefore
        ? { OR: [{ follow_up_date: { gte: f.notBefore } }, { follow_up_date: null, encounter_date: { gte: f.notBefore } }] }
        : {}),
    },
    select: CANDIDATE_SELECT,
  });

/** Research R7 query 2 — the completed visits of the candidates' patients with their providers (the "done" check). */
export const findCompletedVisits = (organization_id: string, patientIds: string[], providerIds: string[]) =>
  prisma.encounter.findMany({
    where: { branch: { organization_id }, status: 'completed', patient_id: { in: patientIds }, provider_id: { in: providerIds } },
    select: { patient_id: true, provider_id: true, start_time: true },
  });

/** Research R7 query 3 — scheduled or confirmed appointments dated `from` or later, earliest first. */
export const findUpcomingAppointments = (organization_id: string, patientIds: string[], providerIds: string[], from: Date) =>
  prisma.appointment.findMany({
    where: {
      branch: { organization_id },
      status: { in: ['scheduled', 'confirmed'] },
      date: { gte: from },
      patient_id: { in: patientIds },
      provider_id: { in: providerIds },
    },
    select: { id: true, patient_id: true, provider_id: true, date: true, start_time: true },
    orderBy: [{ date: 'asc' }, { start_time: 'asc' }],
  });
