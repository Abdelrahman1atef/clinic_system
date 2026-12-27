import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { AppError } from '../../shared/errors';
import { DEFAULT_WEEK_STARTS_ON } from '../../shared/time';
import { PERSON_SELECT } from '../../shared/person';
import { worksInBranch } from '../../shared/provider-branch';
import { nextSequence, nextSequenceTx, padSequence } from '../../shared/sequence';
import { invalidatePendingForAppointment } from '../care-episode/care-episode.lifecycle';
import { lockCareEpisodeByParent } from '../care-episode/care-episode.lock';
import { BLOCKING_STATUSES, type AppointmentStatus } from './appointment.constants';

export const APPOINTMENT_INCLUDE = {
  // 014 FR-028 (S008-5): the medical alerts travel with the appointment so the dialog can show them without a
  // separately audited patient read.
  patient: {
    select: {
      id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, phone: true, no_show_count: true,
      allergies: true, chronic_conditions: true, current_medications: true,
      // Audit 043 leftover: the medical notes an import or a registration left on the file sit beside the other alerts.
      medical_notes: true,
      // 026 (D21, FR-048a): whether the patient is *Incomplete* — computed in `appointment.service.ts` `serialize`.
      date_of_birth: true, gender: true,
    },
  },
  provider: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, specialty: true } },
  room: { select: { id: true, name: true, code: true } },
  service: { select: { id: true, name: true, duration: true } },
  // 021 research R7 (MVP v1.16 §8 rule 14): the appointment's visit — the encounter that is not cancelled (one at most).
  encounters: {
    where: { status: { not: 'cancelled' } },
    select: { id: true, encounter_number: true, status: true, start_time: true },
    orderBy: { created_at: 'desc' },
    take: 1,
  },
} as const;

/** A Prisma client or the transaction a caller runs in (021: the walk-in and the cancelled-visit moves). */
type Db = Prisma.TransactionClient;

export interface AppointmentEpisodeGuard {
  organizationId: string;
  authorize: (tx: Prisma.TransactionClient) => Promise<void>;
}

const lockAndAuthorizeEpisode = async (tx: Prisma.TransactionClient, appointmentId: string, guard?: AppointmentEpisodeGuard) => {
  if (!guard) return;
  await lockCareEpisodeByParent(tx, { type: 'appointment', id: appointmentId }, guard.organizationId);
  await guard.authorize(tx);
};

export const lockAndAuthorizeEpisodeWithin = lockAndAuthorizeEpisode;

export interface ListFilters {
  /** 047 (MVP v1.45 §6 rule 35): absent = every branch (a patient's own appointments — the patient file is clinic-wide). */
  branch_id?: string;
  organization_id: string;
  provider_id?: string;
  room_id?: string;
  patient_id?: string;
  status?: AppointmentStatus;
  from?: Date;
  to?: Date;
}

const whereOf = (f: ListFilters): Prisma.AppointmentWhereInput => ({
  ...(f.branch_id ? { branch_id: f.branch_id } : {}),
  branch: { organization_id: f.organization_id },
  ...(f.provider_id ? { provider_id: f.provider_id } : {}),
  ...(f.room_id ? { room_id: f.room_id } : {}),
  ...(f.patient_id ? { patient_id: f.patient_id } : {}),
  ...(f.status ? { status: f.status } : {}),
  ...(f.from || f.to ? { date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
});

/** `order` (021, FR-007): `desc` lists the newest first — the hub's past appointments. */
export const findMany = (filters: ListFilters, skip: number, take: number, order: 'asc' | 'desc' = 'asc') =>
  prisma.appointment.findMany({ where: whereOf(filters), include: APPOINTMENT_INCLUDE, orderBy: [{ date: order }, { start_time: order }], skip, take });

/** The statuses of an appointment still to come (021 hub summary); 039: a patient paying at the desk is still to be seen. */
const UPCOMING_STATUSES: AppointmentStatus[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress'];

/**
 * 021 hub summary (MVP v1.16 §7 rule 8): the patient's appointments dated `from` (the clinic's today) or later that
 * are not closed, earliest first — `provider_id` narrows them for an own-scope reader.
 */
export const findUpcomingForPatient = (patient_id: string, organization_id: string, from: Date, provider_id: string | undefined, take: number) =>
  prisma.appointment.findMany({
    where: { patient_id, branch: { organization_id }, date: { gte: from }, status: { in: UPCOMING_STATUSES }, ...(provider_id ? { provider_id } : {}) },
    select: {
      id: true, appointment_number: true, date: true, start_time: true, end_time: true, type: true, status: true,
      provider: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    },
    orderBy: [{ date: 'asc' }, { start_time: 'asc' }, { id: 'asc' }],
    take,
  });

export const findOrganizationTimezone = (id: string) => prisma.organization.findUnique({ where: { id }, select: { timezone: true } });

export const count = (filters: ListFilters) => prisma.appointment.count({ where: whereOf(filters) });

/** Calendar rows: everything in the range, no pagination. */
export const findInRange = (filters: ListFilters) =>
  prisma.appointment.findMany({ where: whereOf(filters), include: APPOINTMENT_INCLUDE, orderBy: [{ date: 'asc' }, { start_time: 'asc' }] });

export const findById = (id: string, organization_id: string, db: Db = prisma) =>
  db.appointment.findFirst({ where: { id, branch: { organization_id } }, include: APPOINTMENT_INCLUDE });

/** 021 research R9: what a rebooking checks of the appointment it names (scoped to the organisation). */
export const findRebookSource = (id: string, organization_id: string) =>
  prisma.appointment.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, status: true, patient_id: true, branch_id: true } });

/** Blocking appointments of a provider on a date (optionally ignoring one — the record being edited). */
export const findProviderBookings = (provider_id: string, date: Date, excludeId?: string, db: Db = prisma) =>
  db.appointment.findMany({
    where: { provider_id, date, status: { in: [...BLOCKING_STATUSES] }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, start_time: true, end_time: true },
  });

/** 067 (MVP v1.66 §8 rule 33): the patient's open arrivals of a day in a branch - at the desk, waiting or in the chair. */
export const findOpenArrivals = (patient_id: string, branch_id: string, date: Date, excludeId?: string, db: Db = prisma) =>
  db.appointment.findMany({
    where: {
      patient_id, branch_id, date, status: { in: ['awaiting_payment', 'checked_in', 'in_progress'] },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: {
      id: true, ticket_number: true, status: true, check_in_time: true, checked_in_by: true,
      provider: { select: PERSON_SELECT },
    },
    orderBy: [{ check_in_time: 'asc' }, { id: 'asc' }],
  });

/** The people named on those arrivals (who checked them in). */
export const findPeople = (ids: string[], db: Db = prisma) =>
  ids.length ? db.user.findMany({ where: { id: { in: ids } }, select: { ...PERSON_SELECT, employee_number: true } }) : Promise.resolve([]);

export const findRoomBookings = (room_id: string, date: Date, excludeId?: string, db: Db = prisma) =>
  db.appointment.findMany({
    where: { room_id, date, status: { in: [...BLOCKING_STATUSES] }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, start_time: true, end_time: true },
  });

/**
 * Spec §8: APT-00001 from the per-organisation `appointments` counter (never a row count) — unique per organisation,
 * like the patient, visit and plan numbers (tenant_numbering migration; it replaced the database-wide sequence).
 */
export const nextAppointmentNumber = async (organization_id: string, db?: Db): Promise<string> =>
  // AUD-14 / TEN-04: inside a caller's transaction the counter moves on that transaction (a rolled-back visit gives its number back).
  `APT-${padSequence(db ? await nextSequenceTx(db, organization_id, 'appointments') : await nextSequence(organization_id, 'appointments'))}`;

/** The booking's day as the lock keys write it. */
const lockDay = (date: string | Date): string => new Date(date).toISOString().slice(0, 10);

/**
 * Audit G7 (MVP §5 rule 7): the locks a booking takes before it checks its conflicts - one per provider and day (a provider is never double-booked)
 * and, when it names a room, one per room and day (room capacity). The room check used to run under the provider's lock only, so two
 * DIFFERENT providers booking the same room at the same time could both pass it. Transaction-scoped advisory locks (a session-level one would not
 * survive a transaction pooler), taken in sorted key order so two writers that need both never wait on each other in opposite order.
 */
const lockSlot = async (tx: Prisma.TransactionClient, slot: { provider_id: string; date: string | Date; room_id?: string | null }) => {
  const day = lockDay(slot.date);
  const keys = [`${slot.provider_id}:${day}`, ...(slot.room_id ? [`room:${slot.room_id}:${day}`] : [])].sort();
  for (const key of keys) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
};

/**
 * Creates the appointment inside a transaction that serialises bookings per provider and date (and per room and date, G7) with
 * Postgres advisory locks, so two racing requests cannot both pass the conflict check (research R3).
 * `conflicts()` runs inside the locks and returns a message key when the slot is no longer free.
 */
export const createLocked = (
  data: Prisma.AppointmentUncheckedCreateInput,
  conflicts: (tx: Db) => Promise<string | null>,
  afterCreate?: (tx: Prisma.TransactionClient, created: { id: string }) => Promise<void>,
  responsibleReceptionistId: string | null = null,
  recordAssignmentHistory = true,
) =>
  prisma.$transaction(async (tx) => {
    await lockSlot(tx, { provider_id: data.provider_id, date: data.date as string | Date, room_id: data.room_id });
    const clash = await conflicts(tx);
    if (clash) throw new BookingConflict(clash);
    const created = await tx.appointment.create({ data, include: APPOINTMENT_INCLUDE });
    await createInitialCareEpisode(tx, created.id, data, responsibleReceptionistId, recordAssignmentHistory);
    if (afterCreate) await afterCreate(tx, created);
    return created;
  });

/**
 * 015 R8: reschedule = create the new appointment and cancel the old one in one advisory-locked transaction
 * (the lock keys on the new provider and date, like `createLocked`). The old row's status is re-checked
 * inside the transaction; 0 rows updated rolls everything back.
 */
export const rescheduleLocked = (
  data: Prisma.AppointmentUncheckedCreateInput,
  oldId: string,
  cancelData: Prisma.AppointmentUncheckedUpdateManyInput,
  conflicts: (tx: Db) => Promise<string | null>,
  responsibleReceptionistId: string | null = null,
  episodeGuard?: AppointmentEpisodeGuard,
) =>
  prisma.$transaction(async (tx) => {
    await lockAndAuthorizeEpisode(tx, oldId, episodeGuard);
    await lockSlot(tx, { provider_id: data.provider_id, date: data.date as string | Date, room_id: data.room_id });
    const clash = await conflicts(tx);
    if (clash) throw new BookingConflict(clash);
    const created = await tx.appointment.create({ data, include: APPOINTMENT_INCLUDE });
    // A reschedule is a person's action, so its evidence is always written; only `createLocked` carries the seed flag (#108).
    await createInitialCareEpisode(tx, created.id, data, responsibleReceptionistId);
    const { count } = await tx.appointment.updateMany({ where: { id: oldId, status: { in: ['scheduled', 'confirmed'] } }, data: cancelData });
    if (count === 0) throw new AppError(409, 'errors.invalid_transition');
    await invalidatePendingForAppointment(tx, oldId);
    return created;
  });

/** Establish the responsibility root at the same commit as every newly booked appointment. */
export const createInitialCareEpisode = async (
  tx: Prisma.TransactionClient,
  appointmentId: string,
  data: Prisma.AppointmentUncheckedCreateInput,
  responsibleReceptionistId: string | null = null,
  // #108: demo seed data only. A booking made by a person writes the initial-assignment evidence; a demo appointment, which nobody assigned,
  // must not, because that evidence is append-only (BEFORE DELETE triggers, migration 20261208130000) and would make the demo unresetable.
  // The trigger is untouched: this decides whether the app writes the row, not whether the row can be deleted.
  recordAssignmentHistory = true,
) => {
  const result = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO care_episodes (
      id, organization_id, branch_id, patient_id, appointment_id,
      responsible_receptionist_id, responsible_provider_id, booked_provider_id,
      financial_provider_id, financial_attribution_source, status, revision, created_at, updated_at
    )
    SELECT gen_random_uuid(), b.organization_id, ${data.branch_id}::uuid, ${data.patient_id}::uuid, ${appointmentId}::uuid,
      ${responsibleReceptionistId}::uuid,
      ${data.provider_id}::uuid, ${data.provider_id}::uuid, ${data.provider_id}::uuid, 'appointment',
      CASE WHEN ${responsibleReceptionistId}::uuid IS NULL THEN 'assignment_required'::"CareEpisodeStatus" ELSE 'active'::"CareEpisodeStatus" END,
      1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM branches b WHERE b.id = ${data.branch_id}::uuid
    RETURNING id`;
  const episode = result[0];
  if (!episode) throw new Error('Failed to establish care episode for appointment');
  if (!recordAssignmentHistory) return;
  await tx.$executeRaw`
    INSERT INTO care_episode_assignment_history (
      id, organization_id, episode_id, mode, actor_id, receptionist_after_id,
      provider_after_id, responsibility_revision, created_at
    ) VALUES (
      gen_random_uuid(), (SELECT organization_id FROM branches WHERE id = ${data.branch_id}::uuid), ${episode.id}::uuid,
      'initial_assignment'::"CareEpisodeAssignmentMode", ${data.created_by}::uuid,
      (SELECT responsible_receptionist_id FROM care_episodes WHERE id = ${episode.id}::uuid),
      ${data.provider_id}::uuid, 1, CURRENT_TIMESTAMP
    )`;
};

/** Attach a started visit to its appointment's responsibility root; legacy appointments are made explicitly unresolved. */
export const attachCareEpisodeEncounter = async (
  tx: Prisma.TransactionClient,
  appointmentId: string,
  encounter: { id: string; created_by: string },
) => {
  const inserted = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO care_episodes (
      id, organization_id, branch_id, patient_id, appointment_id,
      responsible_receptionist_id, responsible_provider_id, booked_provider_id,
      financial_provider_id, financial_attribution_source, status, revision, created_at, updated_at
    )
    SELECT gen_random_uuid(), ap.organization_id, ap.branch_id, ap.patient_id, ap.id,
      NULL, ap.provider_id, ap.provider_id, ap.provider_id, 'appointment',
      'assignment_required'::"CareEpisodeStatus", 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM appointments ap
    WHERE ap.id = ${appointmentId}::uuid
      AND NOT EXISTS (SELECT 1 FROM care_episodes ce WHERE ce.appointment_id = ap.id)
    ON CONFLICT (appointment_id) DO NOTHING
    RETURNING id`;
  if (inserted[0]) {
    await tx.$executeRaw`
      INSERT INTO care_episode_assignment_history (
        id, organization_id, episode_id, mode, actor_id, provider_after_id, responsibility_revision, created_at
      ) SELECT gen_random_uuid(), ce.organization_id, ce.id, 'initial_assignment'::"CareEpisodeAssignmentMode",
        ${encounter.created_by}::uuid, ce.responsible_provider_id, 1, CURRENT_TIMESTAMP
        FROM care_episodes ce WHERE ce.id = ${inserted[0].id}::uuid`;
  }
  const attached = await tx.$executeRaw`
    UPDATE care_episodes SET encounter_id = ${encounter.id}::uuid, updated_at = CURRENT_TIMESTAMP
    WHERE appointment_id = ${appointmentId}::uuid
      AND (
        encounter_id IS NULL
        OR encounter_id = ${encounter.id}::uuid
        OR EXISTS (
          SELECT 1 FROM encounters prior
          WHERE prior.id = care_episodes.encounter_id
            AND prior.appointment_id = ${appointmentId}::uuid
            AND prior.status = 'cancelled'::"EncounterStatus"
        )
      )`;
  if (attached !== 1) throw new Error('Care episode is already linked to a different visit');
};

export class BookingConflict extends Error {
  constructor(public readonly key: string) {
    super(key);
    this.name = 'BookingConflict';
  }
}

export const update = (id: string, data: Prisma.AppointmentUncheckedUpdateInput, db: Db = prisma) =>
  db.appointment.update({ where: { id }, data, include: APPOINTMENT_INCLUDE });

/**
 * Audit 2026-10-19 (AUD-13, spec §21 case 8): `PUT /appointments/:id` checked its conflicts and then wrote with no lock,
 * so a move and a booking (or two moves) could take the same slot, and the optimistic lock was check-then-write. A move
 * now takes the same advisory locks as a booking on its *target* provider-day and room-day (`lockOn`, G7) and checks its conflicts
 * again inside them; every change is written only while the row is still the one that was read (`updated_at`) — 0 rows → 409
 * `errors.stale_write` (079 aligned the key with the other guarded writes; it was this surface's own `errors.stale_update`).
 */
export const updateLocked = (
  id: string,
  readAt: Date,
  data: Prisma.AppointmentUncheckedUpdateManyInput,
  lockOn: { provider_id: string; date: string; room_id?: string | null } | null,
  conflicts: (tx: Db) => Promise<string | null>,
  /** 046 (MVP v1.44 §8 rule 29): a no-show re-booked in place lowers this patient's count in the same transaction. */
  noShowUndoneOf: string | null = null,
  guard?: AppointmentEpisodeGuard,
) =>
  prisma.$transaction(async (tx) => {
    await lockAndAuthorizeEpisode(tx, id, guard);
    if (lockOn) {
      await lockSlot(tx, lockOn);
      const clash = await conflicts(tx);
      if (clash) throw new BookingConflict(clash);
    }
    const { count } = await tx.appointment.updateMany({ where: { id, updated_at: readAt }, data: { ...data, updated_at: new Date() } });
    if (count === 0) throw new AppError(409, 'errors.stale_write');
    if (noShowUndoneOf) await lowerNoShowCount(tx, noShowUndoneOf);
    return tx.appointment.findUniqueOrThrow({ where: { id }, include: APPOINTMENT_INCLUDE });
  });

/** 046 (MVP v1.44 §8 rule 29): one no-show less for the patient, never below 0. */
const lowerNoShowCount = (tx: Db, patient_id: string) =>
  tx.patient.updateMany({ where: { id: patient_id, no_show_count: { gt: 0 } }, data: { no_show_count: { decrement: 1 } } });

/**
 * 046 (MVP v1.44 §8 rule 29): *Undo no-show* — No-show → Scheduled at its own day and time, the marker cleared and the
 * patient's count lowered in the same transaction; written only while it is still a no-show (else 409 `errors.stale_write`).
 */
export const undoNoShow = (id: string, patient_id: string, guard?: AppointmentEpisodeGuard) =>
  prisma.$transaction(async (tx) => {
    await lockAndAuthorizeEpisode(tx, id, guard);
    // What the re-book in place clears (rule 17) — the ticket and who made the arrival are kept (rule 24).
    const { count } = await tx.appointment.updateMany({
      where: { id, status: 'no_show' },
      data: { status: 'scheduled', no_show_marked_by: null, check_in_time: null, check_out_time: null, unpaid_admission_reason: null, updated_at: new Date() },
    });
    if (count === 0) throw new AppError(409, 'errors.stale_write');
    await lowerNoShowCount(tx, patient_id);
    return tx.appointment.findUniqueOrThrow({ where: { id }, include: APPOINTMENT_INCLUDE });
  });

/** 021 research R8: the walk-in appointment of a visit, written in the visit's transaction. */
export const createWithin = async (db: Db, data: Prisma.AppointmentUncheckedCreateInput, responsibleReceptionistId: string | null = null) => {
  const appointment = await db.appointment.create({ data, include: APPOINTMENT_INCLUDE });
  await createInitialCareEpisode(db as Prisma.TransactionClient, appointment.id, data, responsibleReceptionistId);
  return appointment;
};

/**
 * Live walk 2026-10-20 (spec §8 transitions): a status change is written only while the appointment still has the status
 * it was read with — 0 rows → 409 `errors.stale_write` — and a no-show raises the patient's count in the same
 * transaction, so a double click counts once and a cancel never overwrites a check-in made meanwhile.
 */
export const updateFromStatusWithin = async (
  tx: Prisma.TransactionClient,
  id: string,
  from: AppointmentStatus,
  data: Prisma.AppointmentUncheckedUpdateManyInput,
  noShowOf: string | null,
  date?: Date,
  afterUpdate?: (tx: Prisma.TransactionClient, updated: { id: string }) => Promise<void>,
  guard?: AppointmentEpisodeGuard,
) => {
  await lockAndAuthorizeEpisode(tx, id, guard);
  const { count } = await tx.appointment.updateMany({ where: { id, status: from, date }, data: { ...data, updated_at: new Date() } });
  if (count === 0) throw new AppError(409, 'errors.stale_write');
  if (noShowOf) await tx.patient.update({ where: { id: noShowOf }, data: { no_show_count: { increment: 1 } } });
  const updated = await tx.appointment.findUniqueOrThrow({ where: { id }, include: APPOINTMENT_INCLUDE });
  if (afterUpdate) await afterUpdate(tx, updated);
  return updated;
};

export const updateFromStatus = (
  id: string, from: AppointmentStatus, data: Prisma.AppointmentUncheckedUpdateManyInput, noShowOf: string | null, date?: Date,
  afterUpdate?: (tx: Prisma.TransactionClient, updated: { id: string }) => Promise<void>,
  guard?: AppointmentEpisodeGuard,
) => prisma.$transaction((tx) => updateFromStatusWithin(tx, id, from, data, noShowOf, date, afterUpdate, guard));

/** 054 (MVP v1.54 §9 rule 23): an arrival's decision (history read under the lock) and its status write commit together. */
export const inTransaction = <T>(run: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(run);

// ---- lookups needed by the booking rules (all scoped) -----------------------------------------

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true, status: true, no_show_count: true } });

export const findProvider = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { id: true, is_provider: true, status: true, branch_id: true } });

export const findRoom = (id: string, branch_id: string) => prisma.room.findFirst({ where: { id, branch_id }, select: { id: true, status: true, capacity: true } });

export const findService = (id: string, branch_id: string) => prisma.service.findFirst({ where: { id, branch_id }, select: { id: true, duration: true } });

export const findBranchWithOrganization = (id: string, organization_id: string, db: Db | typeof prisma = prisma) =>
  db.branch.findFirst({ where: { id, organization_id }, select: { id: true, status: true, call_mode: true, organization: { select: { timezone: true } } } });

/**
 * The clinic's first day of the week (0 Sunday … 6 Saturday) — the first column of the calendar's week view (owner
 * decision 2026-12-22; `Organization.week_starts_on`, Saturday by default).
 */
export const findWeekStartsOn = async (organization_id: string): Promise<number> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { week_starts_on: true } }))?.week_starts_on ?? DEFAULT_WEEK_STARTS_ON;

export const findWorkingHours = (branch_id: string, day_of_week: number) =>
  prisma.workingHours.findMany({ where: { branch_id, day_of_week, is_open: true } });

export const findHoliday = (branch_id: string, date: Date) =>
  prisma.holiday.findFirst({ where: { branch_id, date } });

/** Recurring holidays: same month and day in any earlier year. */
export const findRecurringHolidays = (branch_id: string) => prisma.holiday.findMany({ where: { branch_id, is_recurring: true }, select: { date: true } });

export const findProviderSchedule = (user_id: string, branch_id: string, day_of_week: number, db: Db = prisma) =>
  db.providerSchedule.findMany({ where: { user_id, branch_id, day_of_week, is_available: true } });

/** Audit 2026-10-19 (A2-1): any schedule row at the branch, available or not — once set, the schedule is the whole week. */
export const providerHasSchedule = async (user_id: string, branch_id: string) =>
  (await prisma.providerSchedule.count({ where: { user_id, branch_id } })) > 0;

/** The same for several providers at once (the calendar). */
export const findScheduledProviderIds = async (user_ids: string[], branch_id: string): Promise<Set<string>> =>
  new Set(
    (await prisma.providerSchedule.findMany({ where: { user_id: { in: user_ids }, branch_id }, select: { user_id: true }, distinct: ['user_id'] })).map((r) => r.user_id)
  );

// ---- next available / calendar availability (015) ----------------------------------------------

/** Every open working-hours row of the branch, all weekdays. */
export const findOpenHoursAllDays = (branch_id: string) => prisma.workingHours.findMany({ where: { branch_id, is_open: true } });

/** The provider's available schedule rows, all weekdays. */
export const findScheduleAllDays = (user_id: string, branch_id: string) =>
  prisma.providerSchedule.findMany({ where: { user_id, branch_id, is_available: true } });

export const findHolidaysBetween = (branch_id: string, from: Date, to: Date) =>
  prisma.holiday.findMany({ where: { branch_id, date: { gte: from, lte: to } }, select: { date: true, name: true } });

/** Recurring holidays with their names (calendar header). */
export const findRecurringHolidaysNamed = (branch_id: string) =>
  prisma.holiday.findMany({ where: { branch_id, is_recurring: true }, select: { date: true, name: true } });

export const findProviderBookingsBetween = (provider_id: string, from: Date, to: Date) =>
  prisma.appointment.findMany({
    where: { provider_id, date: { gte: from, lte: to }, status: { in: [...BLOCKING_STATUSES] } },
    select: { date: true, start_time: true, end_time: true },
  });

/** Every provider schedule row of the given users at the branch (calendar shading). */
export const findSchedulesOf = (user_ids: string[], branch_id: string) =>
  prisma.providerSchedule.findMany({ where: { user_id: { in: user_ids }, branch_id, is_available: true } });

/** Active providers of the organisation working at the branch (own branch or a schedule there). */
export const findActiveProviders = (organization_id: string, branch_id: string) =>
  prisma.user.findMany({
    where: {
      organization_id, is_provider: true, status: 'active',
      // The branch's providers by the one rule (shared/provider-branch.ts), and anyone with a schedule there.
      OR: [...worksInBranch(branch_id), { provider_schedules: { some: { branch_id } } }],
    },
    select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true },
    orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }],
  });

export const findActiveProvidersByIds = (organization_id: string, ids: string[]) =>
  prisma.user.findMany({
    where: { id: { in: ids }, organization_id, is_provider: true, status: 'active' },
    select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true },
  });

export const findActiveRooms = (branch_id: string) =>
  prisma.room.findMany({ where: { branch_id, status: 'active' }, select: { id: true, name: true }, orderBy: { name: 'asc' } });

// ---- Today board (021 research R10) -------------------------------------------------------------

const NAME_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } as const;

/**
 * MVP v1.16 §8 rule 18: every appointment of a branch on a date (any status — the board folds the closed ones), with
 * what a card shows: the patient's name, number and alert lists, the provider, the room and the visit (the encounter
 * that is not cancelled — its status, start and follow-up flag).
 */
export const findForBoard = (branch_id: string, organization_id: string, date: Date, provider_id?: string) =>
  prisma.appointment.findMany({
    where: { branch_id, branch: { organization_id }, date, ...(provider_id ? { provider_id } : {}) },
    select: {
      id: true, appointment_number: true, status: true, date: true, start_time: true, end_time: true, type: true, check_in_time: true,
      patient_id: true, provider_id: true, branch_id: true,
      // 041 (MVP v1.40 §8 rules 24–26): the ticket, who made the arrival, the last call.
      ticket_number: true, checked_in_by: true, called_at: true, call_count: true,
      // 046 (MVP v1.44 §8 rule 28): an arrival on another day — never let in without payment.
      early_from_date: true,
      patient: {
        select: {
          ...NAME_SELECT, patient_number: true, no_show_count: true, allergies: true, chronic_conditions: true, current_medications: true,
          // 021 US18 (MVP v1.16 §8 rule 19): the pre-visit panel's photo and nationality.
          photo_key: true, nationality: true,
          // 026 (D21, FR-048a): whether the patient is *Incomplete* — computed in `appointment.today.ts`.
          date_of_birth: true, gender: true,
        },
      },
      // 021 US18: the treating doctor's card — photo, specialty and usual room.
      provider: { select: { ...NAME_SELECT, avatar: true, specialty: true, default_room: { select: { id: true, name: true, branch_id: true } } } },
      care_episode: {
        select: {
          status: true,
          receptionist: { select: NAME_SELECT },
        },
      },
      room: { select: { id: true, name: true } },
      encounters: {
        where: { status: { not: 'cancelled' } },
        select: { id: true, status: true, start_time: true, created_by: true, follow_up_needed: true, follow_up_date: true },
        orderBy: { created_at: 'desc' },
        take: 1,
      },
    },
    orderBy: [{ start_time: 'asc' }, { appointment_number: 'asc' }],
  });

export type BoardRow = Awaited<ReturnType<typeof findForBoard>>[number];

/**
 * 041 (MVP v1.40 §8 rule 26): the calls of a branch-day, newest first. **No patient field is selected** — the waiting-hall
 * screen shows this to everyone in the room.
 */
export const findCalls = (branch_id: string, organization_id: string, date: Date, provider_id: string | undefined, take: number) =>
  prisma.appointment.findMany({
    where: { branch_id, branch: { organization_id }, date, called_at: { not: null }, ...(provider_id ? { provider_id } : {}) },
    select: { id: true, ticket_number: true, called_at: true, call_count: true, called_by: true, provider: { select: NAME_SELECT }, room: { select: { id: true, name: true } } },
    orderBy: [{ called_at: 'desc' }, { id: 'asc' }],
    take,
  });

/** 041 (MVP v1.40 §8 rule 25): the staff named on the board — who checked patients in — with their employee number. */
export const findStaffNames = (ids: string[], organization_id: string) =>
  ids.length === 0 ? Promise.resolve([]) : prisma.user.findMany({ where: { id: { in: ids }, organization_id }, select: { ...NAME_SELECT, employee_number: true } });

/** The name of the branch's holiday on a date — an exact one, else a recurring one on the same month and day. */
export const findHolidayName = async (branch_id: string, date: Date): Promise<string | null> => {
  const exact = await prisma.holiday.findFirst({ where: { branch_id, date }, select: { name: true } });
  if (exact) return exact.name;
  const monthDay = date.toISOString().slice(5, 10);
  const recurring = await prisma.holiday.findMany({ where: { branch_id, is_recurring: true }, select: { date: true, name: true } });
  return recurring.find((h) => h.date.toISOString().slice(5, 10) === monthDay)?.name ?? null;
};

/** 021 US17 (MVP v1.16 §6 rule 12): the provider's patients checked in on a date and not yet in the chair, longest wait first. */
export const findWaitingForProvider = (organization_id: string, provider_id: string, date: Date) =>
  prisma.appointment.findMany({
    where: { branch: { organization_id }, provider_id, date, status: 'checked_in' },
    select: { id: true, check_in_time: true, patient: { select: NAME_SELECT } },
    orderBy: [{ check_in_time: 'asc' }, { start_time: 'asc' }],
  });

/** Providers for the board's filter: the branch's active providers (as for the calendar). */
export const findBoardProviders = (organization_id: string, branch_id: string, ids?: string[]) =>
  prisma.user.findMany({
    where: {
      organization_id, is_provider: true,
      ...(ids ? { id: { in: ids } } : { status: 'active', OR: [...worksInBranch(branch_id), { provider_schedules: { some: { branch_id } } }] }),
    },
    select: NAME_SELECT,
    orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }],
  });

/** 046 (MVP v1.44 §8 rule 30): the appointments a bulk reschedule names, of this organisation only. */
export const findManyForBulk = (ids: string[], organization_id: string) =>
  prisma.appointment.findMany({
    where: { id: { in: ids }, branch: { organization_id } },
    select: {
      id: true, branch_id: true, patient_id: true, provider_id: true, room_id: true, service_id: true, date: true, start_time: true, end_time: true,
      duration: true, status: true, appointment_number: true, updated_at: true,
    },
  });

/** 046 (MVP v1.44 §8 rule 29): a live booking that replaced this no-show (rule 17), if any — *Undo no-show* is refused then. */
export const findLiveRebookOf = (id: string) =>
  prisma.appointment.findFirst({ where: { rebooked_from: id, status: { notIn: ['cancelled', 'no_show'] } }, select: { id: true, appointment_number: true } });
