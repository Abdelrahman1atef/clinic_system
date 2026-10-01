import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { AppError } from '../../shared/errors';
import { BLOCKING_STATUSES, type AppointmentStatus } from './appointment.constants';

export const APPOINTMENT_INCLUDE = {
  // 014 FR-028 (S008-5): the medical alerts travel with the appointment so the dialog can show them without a
  // separately audited patient read.
  patient: {
    select: {
      id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, phone: true, no_show_count: true,
      allergies: true, chronic_conditions: true, current_medications: true,
    },
  },
  provider: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, specialty: true } },
  room: { select: { id: true, name: true, code: true } },
  service: { select: { id: true, name: true, duration: true } },
} as const;

export interface ListFilters {
  branch_id: string;
  organization_id: string;
  provider_id?: string;
  room_id?: string;
  patient_id?: string;
  status?: AppointmentStatus;
  from?: Date;
  to?: Date;
}

const whereOf = (f: ListFilters): Prisma.AppointmentWhereInput => ({
  branch_id: f.branch_id,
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

/** The statuses of an appointment still to come (021 hub summary). */
const UPCOMING_STATUSES: AppointmentStatus[] = ['scheduled', 'confirmed', 'checked_in', 'in_progress'];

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

export const findById = (id: string, organization_id: string) =>
  prisma.appointment.findFirst({ where: { id, branch: { organization_id } }, include: APPOINTMENT_INCLUDE });

/** Blocking appointments of a provider on a date (optionally ignoring one — the record being edited). */
export const findProviderBookings = (provider_id: string, date: Date, excludeId?: string) =>
  prisma.appointment.findMany({
    where: { provider_id, date, status: { in: [...BLOCKING_STATUSES] }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, start_time: true, end_time: true },
  });

export const findRoomBookings = (room_id: string, date: Date, excludeId?: string) =>
  prisma.appointment.findMany({
    where: { room_id, date, status: { in: [...BLOCKING_STATUSES] }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, start_time: true, end_time: true },
  });

/** Spec §8: APT-00001 from a Postgres sequence (never a row count). */
export const nextAppointmentNumber = async (): Promise<string> => {
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT nextval('appointment_number_seq') AS n`;
  return `APT-${String(rows[0].n).padStart(5, '0')}`;
};

/**
 * Creates the appointment inside a transaction that serialises bookings per provider and date with a
 * Postgres advisory lock, so two racing requests cannot both pass the conflict check (research R3).
 * `conflicts()` runs inside the lock and returns a message key when the slot is no longer free.
 */
export const createLocked = (
  data: Prisma.AppointmentUncheckedCreateInput,
  conflicts: () => Promise<string | null>,
  afterCreate?: (tx: Prisma.TransactionClient, created: { id: string }) => Promise<void>
) =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${data.provider_id}:${new Date(data.date as string | Date).toISOString().slice(0, 10)}`}))`;
    const clash = await conflicts();
    if (clash) throw new BookingConflict(clash);
    const created = await tx.appointment.create({ data, include: APPOINTMENT_INCLUDE });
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
  conflicts: () => Promise<string | null>
) =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${data.provider_id}:${new Date(data.date as string | Date).toISOString().slice(0, 10)}`}))`;
    const clash = await conflicts();
    if (clash) throw new BookingConflict(clash);
    const created = await tx.appointment.create({ data, include: APPOINTMENT_INCLUDE });
    const { count } = await tx.appointment.updateMany({ where: { id: oldId, status: { in: ['scheduled', 'confirmed'] } }, data: cancelData });
    if (count === 0) throw new AppError(409, 'errors.invalid_transition');
    return created;
  });

export class BookingConflict extends Error {
  constructor(public readonly key: string) {
    super(key);
    this.name = 'BookingConflict';
  }
}

export const update = (id: string, data: Prisma.AppointmentUncheckedUpdateInput) =>
  prisma.appointment.update({ where: { id }, data, include: APPOINTMENT_INCLUDE });

export const incrementNoShow = (patient_id: string) => prisma.patient.update({ where: { id: patient_id }, data: { no_show_count: { increment: 1 } } });

// ---- lookups needed by the booking rules (all scoped) -----------------------------------------

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true, status: true, no_show_count: true } });

export const findProvider = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { id: true, is_provider: true, status: true, branch_id: true } });

export const findRoom = (id: string, branch_id: string) => prisma.room.findFirst({ where: { id, branch_id }, select: { id: true, status: true, capacity: true } });

export const findService = (id: string, branch_id: string) => prisma.service.findFirst({ where: { id, branch_id }, select: { id: true, duration: true } });

export const findBranchWithOrganization = (id: string, organization_id: string) =>
  prisma.branch.findFirst({ where: { id, organization_id }, select: { id: true, status: true, organization: { select: { timezone: true } } } });

export const findWorkingHours = (branch_id: string, day_of_week: number) =>
  prisma.workingHours.findMany({ where: { branch_id, day_of_week, is_open: true } });

export const findHoliday = (branch_id: string, date: Date) =>
  prisma.holiday.findFirst({ where: { branch_id, date } });

/** Recurring holidays: same month and day in any earlier year. */
export const findRecurringHolidays = (branch_id: string) => prisma.holiday.findMany({ where: { branch_id, is_recurring: true }, select: { date: true } });

export const findProviderSchedule = (user_id: string, branch_id: string, day_of_week: number) =>
  prisma.providerSchedule.findMany({ where: { user_id, branch_id, day_of_week, is_available: true } });

export const providerHasSchedule = async (user_id: string, branch_id: string) =>
  (await prisma.providerSchedule.count({ where: { user_id, branch_id } })) > 0;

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
      OR: [{ branch_id }, { provider_schedules: { some: { branch_id } } }],
    },
    select: { id: true, first_name: true, last_name: true },
    orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }],
  });

export const findActiveProvidersByIds = (organization_id: string, ids: string[]) =>
  prisma.user.findMany({
    where: { id: { in: ids }, organization_id, is_provider: true, status: 'active' },
    select: { id: true, first_name: true, last_name: true },
  });

export const findActiveRooms = (branch_id: string) =>
  prisma.room.findMany({ where: { branch_id, status: 'active' }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
