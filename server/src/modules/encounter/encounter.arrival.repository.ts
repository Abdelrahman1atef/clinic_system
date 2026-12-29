/**
 * 054 (MVP v1.54 §9 rule 23): the arrivals the visit-category rule reads, and the lock that decides two arrivals of one patient
 * with one provider one after the other. Split from `encounter.repository.ts` (the visit reads there).
 */
import { Prisma, type $Enums } from '@prisma/client';
import prisma from '../../config/db';

const ARRIVED_STATUSES = ['awaiting_payment', 'checked_in', 'in_progress', 'completed'] as const;

const LIVE_VISIT_OF_ARRIVAL = {
  where: { status: { not: 'cancelled' as const } },
  orderBy: { start_time: 'asc' as const },
  take: 1,
  select: {
    visit_category: true,
    case_closed: true,
    follow_up_needed: true,
    follow_up_date: true,
    _count: { select: { procedures: { where: { status: 'completed' as const } } } },
  },
} as const;

export interface ArrivalHistoryQuery {
  organization_id: string;
  patient_ids: string[];
  provider_ids: string[];
  /** Arrivals on or before this local day (`YYYY-MM-DD`). */
  until?: string;
  /** Arrivals on or after this local day. */
  from?: string;
}

export interface ArrivalRow {
  id: string;
  patient_id: string;
  provider_id: string;
  day: string;
  at: Date;
  category: $Enums.VisitCategory;
  has_procedures: boolean;
  case_closed: boolean;
  window_days_snapshot: number | null;
  free_follow_ups_snapshot: number | null;
  follow_up_needed: boolean;
  follow_up_date: Date | null;
}

const dayText = (value: Date) => value.toISOString().slice(0, 10);

/**
 * Arrivals (appointments that reached Awaiting payment / Checked-in / In-progress / Completed with a category fixed) of these
 * patients with these providers — plus visits that have no appointment at all (older data), read as arrivals.
 */
export const findArrivalHistory = async (q: ArrivalHistoryQuery, client: Prisma.TransactionClient = prisma): Promise<ArrivalRow[]> => {
  const range = { ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}), ...(q.until ? { lte: new Date(`${q.until}T00:00:00Z`) } : {}) };
  const ranged = q.from || q.until;
  const [appointments, bare] = await Promise.all([
    client.appointment.findMany({
      where: {
        organization_id: q.organization_id,
        patient_id: { in: q.patient_ids },
        provider_id: { in: q.provider_ids },
        status: { in: [...ARRIVED_STATUSES] },
        ...(ranged ? { date: range } : {}),
      },
      select: {
        id: true,
        patient_id: true,
        provider_id: true,
        date: true,
        check_in_time: true,
        created_at: true,
        visit_category: true,
        follow_up_entitlement: { select: { window_days: true, allowed_count: true } },
        encounters: LIVE_VISIT_OF_ARRIVAL,
      },
    }),
    client.encounter.findMany({
      where: {
        branch: { organization_id: q.organization_id },
        appointment_id: null,
        patient_id: { in: q.patient_ids },
        provider_id: { in: q.provider_ids },
        status: { not: 'cancelled' },
        ...(ranged ? { encounter_date: range } : {}),
      },
      select: {
        id: true,
        patient_id: true,
        provider_id: true,
        encounter_date: true,
        start_time: true,
        visit_category: true,
        case_closed: true,
        follow_up_needed: true,
        follow_up_date: true,
        _count: { select: { procedures: { where: { status: 'completed' as const } } } },
      },
    }),
  ]);
  const fromAppointments: ArrivalRow[] = appointments.flatMap((a) => {
    const visit = a.encounters[0];
    // An arrival that fixed nothing (older data) reads as its live visit's category; with neither it is not counted.
    const category = a.visit_category ?? visit?.visit_category ?? null;
    if (!category) return [];
    return [{
      id: a.id,
      patient_id: a.patient_id,
      provider_id: a.provider_id,
      day: dayText(a.date),
      at: a.check_in_time ?? a.created_at,
      category,
      has_procedures: (visit?._count.procedures ?? 0) > 0,
      case_closed: visit?.case_closed ?? false,
      window_days_snapshot: a.follow_up_entitlement?.window_days ?? null,
      free_follow_ups_snapshot: a.follow_up_entitlement ? a.follow_up_entitlement.allowed_count : null,
      follow_up_needed: visit?.follow_up_needed ?? false,
      follow_up_date: visit?.follow_up_date ?? null,
    }];
  });
  const fromVisits: ArrivalRow[] = bare.map((e) => ({
    id: e.id,
    patient_id: e.patient_id,
    provider_id: e.provider_id,
    day: dayText(e.encounter_date),
    at: e.start_time,
    category: e.visit_category,
    has_procedures: e._count.procedures > 0,
    case_closed: e.case_closed,
    window_days_snapshot: null,
    free_follow_ups_snapshot: null,
    follow_up_needed: e.follow_up_needed,
    follow_up_date: e.follow_up_date,
  }));
  return [...fromAppointments, ...fromVisits];
};

/** 056: the status of a plan (a session counts only for an Accepted / In-progress one). */
export const findPlanStatus = (tx: Prisma.TransactionClient, id: string) => tx.treatmentPlan.findUnique({ where: { id }, select: { status: true } });

/** Owner review 2026-10-31: does the patient have an Accepted / In-progress plan (the arrival then waits for the doctor's classification)? */
export const hasOpenPlan = async (tx: Prisma.TransactionClient, patient_id: string) =>
  (await tx.treatmentPlan.count({ where: { patient_id, status: { in: ['accepted', 'in_progress'] } } })) > 0;

/**
 * Owner walk 2026-10-31 (D6): what the Today board needs to predict a card before the patient arrives - which of these appointments
 * are booked as a session of an Accepted / In-progress plan, which are linked to nothing, and which patients have such a plan.
 */
export const findPlanContext = async (organization_id: string, appointment_ids: string[], patient_ids: string[]) => {
  const open = { in: ['accepted', 'in_progress'] as ('accepted' | 'in_progress')[] };
  const [appointments, plans] = await Promise.all([
    prisma.appointment.findMany({ where: { organization_id, id: { in: appointment_ids } }, select: { id: true, treatment_plan_id: true, treatment_plan: { select: { status: true } } } }),
    prisma.treatmentPlan.findMany({ where: { organization_id, patient_id: { in: patient_ids }, status: open }, select: { patient_id: true }, distinct: ['patient_id'] }),
  ]);
  return {
    linkedToOpenPlan: new Set(appointments.filter((a) => a.treatment_plan && (open.in as string[]).includes(a.treatment_plan.status)).map((a) => a.id)),
    unlinked: new Set(appointments.filter((a) => !a.treatment_plan_id).map((a) => a.id)),
    patientsWithOpenPlan: new Set(plans.map((p) => p.patient_id)),
  };
};

/** The anchor's doctor, named in both languages (the alert says *with Dr …*). */
export const findProviderNames = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } });

/** FR-004b (FU-003 / FU-008): two arrivals of one patient with one provider are decided one after the other. */
export const lockArrivals = async (tx: Prisma.TransactionClient, organization_id: string, patient_id: string, provider_id: string) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${organization_id}:${patient_id}:${provider_id}`}, 0))`;
};

/** The consultation fee the arrival's provider asks (their own, else the clinic's default) - snapshotted on a new entitlement. */
export const findConsultationFee = async (tx: Prisma.TransactionClient, organization_id: string, provider_id: string): Promise<Prisma.Decimal | null> => {
  const [provider, org] = await Promise.all([
    tx.user.findFirst({ where: { id: provider_id, organization_id }, select: { new_consultation_fee: true } }),
    tx.organization.findUnique({ where: { id: organization_id }, select: { default_new_consultation_fee: true } }),
  ]);
  return provider?.new_consultation_fee ?? org?.default_new_consultation_fee ?? null;
};

/** The follow-up records of an arrival (owner review 2026-10-31) are replaced when the same appointment arrives again. */
export const clearRecordsOf = async (tx: Prisma.TransactionClient, appointment_id: string) => {
  await tx.followUpRedemption.deleteMany({ where: { appointment_id } });
  await tx.followUpEntitlement.deleteMany({ where: { anchor_appointment_id: appointment_id } });
};

export interface NewEntitlement {
  organization_id: string;
  patient_id: string;
  provider_id: string;
  anchor_appointment_id: string;
  window_days: number;
  allowed_count: number | null;
  fee_snapshot: Prisma.Decimal | null;
  starts_on: string;
  ends_on: string;
}

export const createEntitlement = (tx: Prisma.TransactionClient, e: NewEntitlement) =>
  tx.followUpEntitlement.create({
    data: { ...e, starts_on: new Date(`${e.starts_on}T00:00:00Z`), ends_on: new Date(`${e.ends_on}T00:00:00Z`) },
    select: { id: true },
  });

/** The next slot of an entitlement, taken under the arrivals lock (the unique (entitlement, sequence) is the second guard). */
export const redeem = async (tx: Prisma.TransactionClient, organization_id: string, anchor_appointment_id: string, appointment_id: string) => {
  const entitlement = await tx.followUpEntitlement.findUnique({ where: { anchor_appointment_id }, select: { id: true } });
  if (!entitlement) return null;
  const last = await tx.followUpRedemption.aggregate({ where: { entitlement_id: entitlement.id }, _max: { sequence: true } });
  return tx.followUpRedemption.create({
    data: { organization_id, entitlement_id: entitlement.id, appointment_id, sequence: (last._max.sequence ?? 0) + 1 },
    select: { id: true },
  });
};

/**
 * Owner decision 2026-12-29: the number of the follow-up a window will hand its next arrival (1 = the first). `null` = the patient
 * has no open window with this provider, so there is no follow-up to number and the clinic's single fee prices the visit.
 *
 * The number is the redemptions already taken plus one, read from the same rows the arrival writes - never recomputed from the
 * history, so the price a follow-up is given and the slot it uses can never disagree.
 */
export const nextFollowUpSequence = async (
  patient_id: string,
  provider_id: string,
  client: Prisma.TransactionClient = prisma,
): Promise<number | null> => {
  const entitlement = await client.followUpEntitlement.findFirst({
    where: { patient_id, provider_id, closed_at: null },
    orderBy: { starts_on: 'desc' },
    select: { id: true, _count: { select: { redemptions: true } } },
  });
  return entitlement === null ? null : entitlement._count.redemptions + 1;
};

/**
 * The number this appointment is inside its window: the redemption it was given at its arrival, else - when it is stamped a
 * follow-up but has not arrived yet - the number the open window will hand it. `null` = it is not a follow-up, or it has no open
 * window, and the clinic's single fee applies.
 */
export const followUpSequenceOf = async (appointment_id: string, client: Prisma.TransactionClient = prisma): Promise<number | null> => {
  const redemption = await client.followUpRedemption.findUnique({ where: { appointment_id }, select: { sequence: true } });
  if (redemption !== null) return redemption.sequence;
  const appointment = await client.appointment.findUnique({
    where: { id: appointment_id },
    select: { patient_id: true, provider_id: true, visit_category: true },
  });
  if (appointment === null || appointment.visit_category !== 'follow_up') return null;
  return nextFollowUpSequence(appointment.patient_id, appointment.provider_id, client);
};

/** An entitlement a later arrival found ended (window passed, allowance used, case closed) is marked closed, once. */
export const closeEntitlement = (tx: Prisma.TransactionClient, anchor_appointment_id: string, reason: string) =>
  tx.followUpEntitlement.updateMany({ where: { anchor_appointment_id, closed_at: null }, data: { closed_at: new Date(), closed_reason: reason } });

/** Owner review 2026-10-31: the doctor's classification of a pending visit is decided and written in one transaction. */
export const inTransaction = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(fn);

export const findVisitForClassification = (tx: Prisma.TransactionClient, id: string) =>
  tx.encounter.findUnique({
    where: { id },
    select: { id: true, status: true, visit_category: true, patient_id: true, provider_id: true, appointment_id: true, encounter_date: true, appointment: { select: { date: true } } },
  });

export const applyClassification = async (
  tx: Prisma.TransactionClient,
  id: string,
  appointment_id: string | null,
  data: { visit_category: $Enums.VisitCategory; treatment_plan_id?: string },
) => {
  await tx.encounter.update({ where: { id }, data });
  if (appointment_id) await tx.appointment.update({ where: { id: appointment_id }, data });
};
