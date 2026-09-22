import type { Prisma } from '@prisma/client';
import { AppError, badRequest, conflict, forbidden, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { remember, invalidatePrefix } from '../../shared/cache';
import { addDays, fromMinutes, isoDate, nowInZone, parseDate, startOfWeek, toMinutes, weekdayOf, type Interval } from '../../shared/time';
import * as repo from './appointment.repository';
import * as availability from './appointment.availability';
import * as permissionService from '../permission/permission.service';
import { invalidatePatient } from '../patient/patient.service';
import {
  APPOINTMENT_CREATE_FIELDS, APPOINTMENT_UPDATE_FIELDS, BLOCKING_STATUSES, CACHE_TTL_SECONDS, CANCELLED_FOR_RESCHEDULE, DEFAULT_DURATION,
  NO_SHOW_FLAG_THRESHOLD, PUT_STATUSES, TRANSITIONS, cacheKeys, type AppointmentStatus,
} from './appointment.constants';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

/** `own` = spec §20 qualifier (a): doctors/assistants only see and edit their own appointments. */
export type Scope = 'all' | 'own';

type AppointmentRow = NonNullable<Awaited<ReturnType<typeof repo.findById>>>;

const OVERRIDE_ROLES = ['owner', 'admin'];

/** Adds the §21 edge-case-4 flag so the UI can warn the receptionist about repeat no-shows. */
export const serialize = <T extends { patient: { no_show_count: number } }>(row: T) => ({
  ...row,
  patient: { ...row.patient, no_show_flag: row.patient.no_show_count >= NO_SHOW_FLAG_THRESHOLD },
});

const invalidate = async (branch_id: string, patient_id?: string) => {
  await Promise.all([
    invalidatePrefix(cacheKeys.branch(branch_id)),
    invalidatePrefix(cacheKeys.slotsPrefix(branch_id)),
    ...(patient_id ? [invalidatePatient(patient_id)] : []),
  ]);
};

// ---- context loading ---------------------------------------------------------------------------

interface BookingContext {
  branch: { id: string; timezone: string };
  patient: { id: string; branch_id: string };
  provider: { id: string };
  room?: { id: string; capacity: number } | null;
  service?: { id: string; duration: number } | null;
}

const loadContext = async (input: { branch_id: string; patient_id: string; provider_id: string; room_id?: string | null; service_id?: string | null }, organization_id: string): Promise<BookingContext> => {
  const branch = await repo.findBranchWithOrganization(input.branch_id, organization_id);
  if (!branch || branch.status !== 'active') throw notFound('errors.branch_not_found');

  const patient = await repo.findPatient(input.patient_id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  if (patient.status !== 'active') throw badRequest('errors.patient_inactive');

  const provider = await repo.findProvider(input.provider_id, organization_id);
  if (!provider || !provider.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.provider_not_found' }]);
  if (provider.status !== 'active') throw validationError([{ field: 'provider_id', key: 'errors.provider_inactive' }]);

  let room: BookingContext['room'] = null;
  if (input.room_id) {
    const found = await repo.findRoom(input.room_id, branch.id);
    if (!found) throw validationError([{ field: 'room_id', key: 'errors.room_not_found' }]);
    if (found.status !== 'active') throw validationError([{ field: 'room_id', key: 'errors.room_inactive' }]);
    room = { id: found.id, capacity: found.capacity };
  }

  let service: BookingContext['service'] = null;
  if (input.service_id) {
    const found = await repo.findService(input.service_id, branch.id);
    if (!found) throw validationError([{ field: 'service_id', key: 'errors.service_not_found' }]);
    service = { id: found.id, duration: found.duration };
  }

  return { branch: { id: branch.id, timezone: branch.organization.timezone }, patient: { id: patient.id, branch_id: patient.branch_id }, provider: { id: provider.id }, room, service };
};

const loadAvailability = async (branch_id: string, provider_id: string, date: string, excludeId?: string): Promise<availability.AvailabilityInput> => {
  const day = weekdayOf(date);
  const [hours, schedule, exact, recurring, bookings] = await Promise.all([
    repo.findWorkingHours(branch_id, day),
    repo.findProviderSchedule(provider_id, branch_id, day),
    repo.findHoliday(branch_id, parseDate(date)),
    repo.findRecurringHolidays(branch_id),
    repo.findProviderBookings(provider_id, parseDate(date), excludeId),
  ]);
  return { hours, schedule, holiday: !!exact || availability.matchesRecurring(date, recurring), bookings };
};

/** Spec §8 rule 2: explicit duration → service duration → provider slot_duration → 30. */
const resolveDuration = (explicit: unknown, ctx: BookingContext, schedule: availability.ScheduleRow[]) => {
  if (typeof explicit === 'number' && explicit > 0) return explicit;
  if (ctx.service?.duration) return ctx.service.duration;
  return availability.slotStep(schedule, DEFAULT_DURATION);
};

const REFUSAL_KEYS: Record<Exclude<availability.Refusal, null>, string> = {
  holiday: 'errors.booking_on_holiday',
  outside_hours: 'errors.booking_outside_hours',
  outside_schedule: 'errors.booking_outside_schedule',
};

/**
 * Spec §8 rule 1 + §21 cases 2, 3, 7: refuses past slots, holidays, closed hours and schedule gaps.
 * Returns the availability so the caller can run the conflict checks with the same data.
 */
const assertBookable = async (ctx: BookingContext, date: string, candidate: Interval, excludeId?: string) => {
  const now = nowInZone(ctx.branch.timezone);
  if (date < now.date || (date === now.date && candidate.start < now.minutes)) {
    throw validationError([{ field: 'start_time', key: 'errors.booking_in_past' }]);
  }
  const avail = await loadAvailability(ctx.branch.id, ctx.provider.id, date, excludeId);
  const refusal = availability.refusalFor(avail, candidate);
  if (refusal) throw validationError([{ field: refusal === 'holiday' ? 'date' : 'start_time', key: REFUSAL_KEYS[refusal] }]);
  return avail;
};

/** Provider double-booking (overridable by Owner/Admin — rule 3) and room occupancy vs capacity (rule 7). */
const conflictKey = async (ctx: BookingContext, date: string, candidate: Interval, override: boolean, excludeId?: string): Promise<string | null> => {
  const providerBookings = await repo.findProviderBookings(ctx.provider.id, parseDate(date), excludeId);
  if (!override && availability.clashes(providerBookings, candidate)) return 'errors.provider_double_booked';
  if (ctx.room) {
    const roomBookings = await repo.findRoomBookings(ctx.room.id, parseDate(date), excludeId);
    const concurrent = roomBookings.filter((b) => availability.clashes([b], candidate)).length;
    if (concurrent >= ctx.room.capacity) return 'errors.room_occupied';
  }
  return null;
};

const canOverride = async (actorId: string) => (await permissionService.rolesOfUser(actorId)).some((r) => OVERRIDE_ROLES.includes(r));

// ---- booking -----------------------------------------------------------------------------------

export const createAppointment = async (body: Record<string, unknown>, actor: Actor) => {
  const data = pick(body, APPOINTMENT_CREATE_FIELDS) as Record<string, unknown>;
  const branch_id = (data.branch_id as string | undefined) ?? actor.branch_id;
  const ctx = await loadContext({ branch_id, patient_id: data.patient_id as string, provider_id: data.provider_id as string, room_id: data.room_id as string | undefined, service_id: data.service_id as string | undefined }, actor.organization_id);

  const date = data.date as string;
  const start = toMinutes(data.start_time as string);
  const avail = await loadAvailability(ctx.branch.id, ctx.provider.id, date);
  const duration = resolveDuration(data.duration, ctx, avail.schedule);
  const candidate: Interval = { start, end: start + duration };
  await assertBookable(ctx, date, candidate);

  const override = body.override_conflicts === true;
  if (override && !(await canOverride(actor.id))) throw forbidden('errors.override_not_allowed');

  const appointment_number = await repo.nextAppointmentNumber();
  try {
    const created = await repo.createLocked(
      {
        branch_id: ctx.branch.id,
        patient_id: ctx.patient.id,
        provider_id: ctx.provider.id,
        room_id: ctx.room?.id ?? null,
        service_id: ctx.service?.id ?? null,
        appointment_number,
        date: parseDate(date),
        start_time: fromMinutes(start),
        end_time: fromMinutes(candidate.end),
        duration,
        type: (data.type as Prisma.AppointmentUncheckedCreateInput['type']) ?? 'new',
        priority: (data.priority as Prisma.AppointmentUncheckedCreateInput['priority']) ?? 'normal',
        source: (data.source as Prisma.AppointmentUncheckedCreateInput['source']) ?? 'walk_in',
        chief_complaint: (data.chief_complaint as string | undefined) ?? null,
        notes: (data.notes as string | undefined) ?? null,
        rescheduled_from: (body.rescheduled_from as string | undefined) ?? null,
        created_by: actor.id,
      },
      () => conflictKey(ctx, date, candidate, override)
    );
    await invalidate(ctx.branch.id, ctx.patient.id);
    return serialize(created);
  } catch (err) {
    if (err instanceof repo.BookingConflict) throw conflict(err.key);
    throw err;
  }
};

// ---- reading -----------------------------------------------------------------------------------

const scoped = (filters: repo.ListFilters, scope: Scope, actor: Actor): repo.ListFilters =>
  scope === 'own' ? { ...filters, provider_id: actor.id } : filters;

export interface ListQuery {
  branch_id?: string;
  provider_id?: string;
  room_id?: string;
  patient_id?: string;
  status?: AppointmentStatus;
  date?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

export const listAppointments = async (q: ListQuery, actor: Actor, scope: Scope) => {
  const filters = scoped(
    {
      branch_id: q.branch_id ?? actor.branch_id,
      organization_id: actor.organization_id,
      provider_id: q.provider_id,
      room_id: q.room_id,
      patient_id: q.patient_id,
      status: q.status,
      from: q.date ? parseDate(q.date) : q.from ? parseDate(q.from) : undefined,
      to: q.date ? parseDate(q.date) : q.to ? parseDate(q.to) : undefined,
    },
    scope,
    actor
  );
  const skip = q.skip ?? 0;
  const take = q.take ?? 50;
  const load = async () => {
    const [items, total] = await Promise.all([repo.findMany(filters, skip, take), repo.count(filters)]);
    return { items: items.map(serialize), total, skip, take };
  };
  // Spec §8 caching: the default single-day list per branch (today on the dashboard) — 60 s, invalidated on writes.
  const cacheable = !!q.date && !q.provider_id && !q.room_id && !q.patient_id && !q.status && skip === 0 && scope === 'all';
  return cacheable ? remember(cacheKeys.today(filters.branch_id, q.date as string), CACHE_TTL_SECONDS, load) : load();
};

export const getAppointment = async (id: string, actor: Actor, scope: Scope) => {
  const row = await repo.findById(id, actor.organization_id);
  if (!row || (scope === 'own' && row.provider_id !== actor.id)) throw notFound('errors.appointment_not_found');
  return serialize(row);
};

export interface CalendarQuery {
  view: 'day' | 'week';
  date: string;
  branch_id?: string;
  provider_id?: string;
  room_id?: string;
  group_by?: 'provider' | 'room';
}

/** Spec §8 "Calendar Views": day (grouped by provider or room) and week (one provider). */
export const calendar = async (q: CalendarQuery, actor: Actor, scope: Scope) => {
  const from = q.view === 'week' ? startOfWeek(q.date) : q.date;
  const to = q.view === 'week' ? addDays(from, 6) : q.date;
  const filters = scoped(
    { branch_id: q.branch_id ?? actor.branch_id, organization_id: actor.organization_id, provider_id: q.provider_id, room_id: q.room_id, from: parseDate(from), to: parseDate(to) },
    scope,
    actor
  );
  const rows = (await repo.findInRange(filters)).map(serialize);
  const groupBy = q.group_by ?? 'provider';
  const groups = new Map<string, { key: string; label: string; items: ReturnType<typeof serialize<AppointmentRow>>[] }>();
  for (const row of rows) {
    const key = groupBy === 'room' ? row.room?.id ?? 'unassigned' : row.provider.id;
    const label = groupBy === 'room' ? row.room?.name ?? '' : `${row.provider.first_name} ${row.provider.last_name}`;
    const group = groups.get(key) ?? { key, label, items: [] };
    group.items.push(row);
    groups.set(key, group);
  }
  const days = Array.from({ length: q.view === 'week' ? 7 : 1 }, (_, i) => addDays(from, i));
  return { view: q.view, from, to, days, group_by: groupBy, groups: [...groups.values()], total: rows.length };
};

export interface SlotsQuery {
  provider_id: string;
  date: string;
  branch_id?: string;
  service_id?: string;
  duration?: number;
}

/** Spec §8 "Available slots for a provider+date" — cached 60 s per branch/provider/date/duration. */
export const availableSlots = async (q: SlotsQuery, actor: Actor) => {
  const branch_id = q.branch_id ?? actor.branch_id;
  const branch = await repo.findBranchWithOrganization(branch_id, actor.organization_id);
  if (!branch) throw notFound('errors.branch_not_found');
  const provider = await repo.findProvider(q.provider_id, actor.organization_id);
  if (!provider || !provider.is_provider) throw notFound('errors.provider_not_found');
  const service = q.service_id ? await repo.findService(q.service_id, branch_id) : null;

  const avail = await loadAvailability(branch_id, q.provider_id, q.date);
  const duration = q.duration ?? service?.duration ?? availability.slotStep(avail.schedule, DEFAULT_DURATION);
  const step = availability.slotStep(avail.schedule, DEFAULT_DURATION);
  const now = nowInZone(branch.organization.timezone);
  const notBefore = q.date < now.date ? Number.POSITIVE_INFINITY : q.date === now.date ? now.minutes : 0;

  return remember(cacheKeys.slots(branch_id, q.provider_id, q.date, duration), CACHE_TTL_SECONDS, async () => ({
    date: q.date,
    provider_id: q.provider_id,
    duration,
    step,
    holiday: avail.holiday,
    slots: availability.slots(avail, duration, step, notBefore).map((start) => ({ start_time: start, end_time: fromMinutes(toMinutes(start) + duration) })),
  }));
};

// ---- updates and the state machine -------------------------------------------------------------

const assertFresh = (row: { updated_at: Date }, body: Record<string, unknown>) => {
  // Spec §21 case 8: optimistic locking — the client sends the updated_at it last saw.
  if (typeof body.updated_at === 'string' && new Date(body.updated_at).getTime() !== row.updated_at.getTime()) {
    throw conflict('errors.stale_update');
  }
};

const assertTransition = (from: AppointmentStatus, to: AppointmentStatus) => {
  if (!TRANSITIONS[from].includes(to)) throw new AppError(409, 'errors.invalid_transition', undefined, { from, to });
};

export const updateAppointment = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getAppointment(id, actor, scope);
  assertFresh(existing, body);
  const data = pick(body, APPOINTMENT_UPDATE_FIELDS) as Record<string, unknown>;

  const nextStatus = data.status as AppointmentStatus | undefined;
  if (nextStatus && nextStatus !== existing.status) {
    if (!PUT_STATUSES.includes(nextStatus)) throw badRequest('errors.use_action_endpoint');
    assertTransition(existing.status, nextStatus);
  } else if (!BLOCKING_STATUSES.includes(existing.status)) {
    // Terminal states are read-only except for the re-book transition above.
    throw conflict('errors.appointment_locked');
  }

  const rebooking = nextStatus === 'scheduled' && existing.status !== 'scheduled';
  const timingChanged = ['provider_id', 'room_id', 'service_id', 'date', 'start_time', 'duration'].some((k) => k in data);

  const merged = {
    branch_id: existing.branch_id,
    patient_id: existing.patient_id,
    provider_id: (data.provider_id as string | undefined) ?? existing.provider_id,
    room_id: data.room_id === undefined ? existing.room_id : (data.room_id as string | null),
    service_id: data.service_id === undefined ? existing.service_id : (data.service_id as string | null),
  };
  const date = (data.date as string | undefined) ?? isoDate(existing.date);
  const start = toMinutes((data.start_time as string | undefined) ?? existing.start_time);

  const update: Prisma.AppointmentUncheckedUpdateInput = {
    ...(nextStatus ? { status: nextStatus } : {}),
    ...(data.type !== undefined ? { type: data.type as Prisma.AppointmentUncheckedUpdateInput['type'] } : {}),
    ...(data.priority !== undefined ? { priority: data.priority as Prisma.AppointmentUncheckedUpdateInput['priority'] } : {}),
    ...(data.source !== undefined ? { source: data.source as Prisma.AppointmentUncheckedUpdateInput['source'] } : {}),
    ...(data.chief_complaint !== undefined ? { chief_complaint: data.chief_complaint as string | null } : {}),
    ...(data.notes !== undefined ? { notes: data.notes as string | null } : {}),
  };

  if (timingChanged || rebooking) {
    const ctx = await loadContext(merged, actor.organization_id);
    const avail = await loadAvailability(ctx.branch.id, ctx.provider.id, date, id);
    const duration = typeof data.duration === 'number' ? data.duration : timingChanged && data.service_id ? resolveDuration(undefined, ctx, avail.schedule) : existing.duration;
    const candidate: Interval = { start, end: start + duration };
    await assertBookable(ctx, date, candidate, id);
    const override = body.override_conflicts === true;
    if (override && !(await canOverride(actor.id))) throw forbidden('errors.override_not_allowed');
    const clash = await conflictKey(ctx, date, candidate, override, id);
    if (clash) throw conflict(clash);
    Object.assign(update, {
      provider_id: merged.provider_id,
      room_id: merged.room_id,
      service_id: merged.service_id,
      date: parseDate(date),
      start_time: fromMinutes(start),
      end_time: fromMinutes(candidate.end),
      duration,
      ...(rebooking ? { cancellation_reason: null, cancelled_by: null, no_show_marked_by: null, check_in_time: null, check_out_time: null } : {}),
    });
  }

  const updated = await repo.update(id, update);
  await invalidate(existing.branch_id, existing.patient_id);
  return serialize(updated);
};

/** One action endpoint = one transition with its spec §8 side effects (rules 4–7). */
export const transition = async (id: string, to: AppointmentStatus, actor: Actor, scope: Scope, extra: { cancellation_reason?: string } = {}) => {
  const existing = await getAppointment(id, actor, scope);
  assertTransition(existing.status, to);
  const data: Prisma.AppointmentUncheckedUpdateInput = { status: to };
  if (to === 'checked_in') data.check_in_time = new Date();
  if (to === 'completed') data.check_out_time = new Date();
  if (to === 'cancelled') {
    if (!extra.cancellation_reason?.trim()) throw validationError([{ field: 'cancellation_reason', key: 'validation.required' }]);
    data.cancellation_reason = extra.cancellation_reason.trim();
    data.cancelled_by = actor.id;
  }
  if (to === 'no_show') {
    data.no_show_marked_by = actor.id;
    await repo.incrementNoShow(existing.patient_id);
  }
  const updated = await repo.update(id, data);
  await invalidate(existing.branch_id, existing.patient_id);
  return serialize(updated);
};

/**
 * Spec §9 research R2: a narrow transition used only by the encounter service — opening a visit moves
 * a `checked_in` appointment to `in_progress`, completing it moves an `in_progress` appointment to
 * `completed`. Not a public endpoint: the user-facing `TRANSITIONS` map and `transition()` stay untouched.
 */
export interface EncounterTransitionResult {
  appointment: AppointmentRow | null;
  applied: boolean;
}

export const applyEncounterTransition = async (appointment_id: string, to: 'in_progress' | 'completed', actor: Actor): Promise<EncounterTransitionResult> => {
  const existing = await repo.findById(appointment_id, actor.organization_id);
  if (!existing) return { appointment: null, applied: false };
  if (existing.status === to) return { appointment: existing, applied: true };

  const sourceOk = to === 'in_progress' ? ['checked_in', 'completed'].includes(existing.status) : existing.status === 'in_progress';
  if (!sourceOk) return { appointment: existing, applied: false };

  const data: Prisma.AppointmentUncheckedUpdateInput = { status: to };
  if (to === 'in_progress') {
    data.check_in_time = existing.check_in_time ?? new Date();
    data.check_out_time = null;
  }
  if (to === 'completed') data.check_out_time = new Date();
  const updated = await repo.update(appointment_id, data);
  await invalidate(existing.branch_id, existing.patient_id);
  return { appointment: updated, applied: true };
};

/** Spec §8 rule 8: reschedule = cancel the old one + create a new one linked via rescheduled_from. */
export const reschedule = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getAppointment(id, actor, scope);
  if (!['scheduled', 'confirmed'].includes(existing.status)) throw new AppError(409, 'errors.invalid_transition', undefined, { from: existing.status, to: 'cancelled' });
  const created = await createAppointment(
    {
      branch_id: existing.branch_id,
      patient_id: existing.patient_id,
      provider_id: body.provider_id ?? existing.provider_id,
      room_id: body.room_id === undefined ? existing.room_id : body.room_id,
      service_id: existing.service_id,
      date: body.date ?? isoDate(existing.date),
      start_time: body.start_time ?? existing.start_time,
      duration: body.duration ?? existing.duration,
      type: existing.type,
      priority: existing.priority,
      source: existing.source,
      chief_complaint: existing.chief_complaint,
      notes: existing.notes,
      override_conflicts: body.override_conflicts,
      rescheduled_from: existing.id,
    },
    actor
  );
  await repo.update(existing.id, {
    status: 'cancelled',
    cancellation_reason: (body.reason as string | undefined)?.trim() || CANCELLED_FOR_RESCHEDULE,
    cancelled_by: actor.id,
  });
  await invalidate(existing.branch_id, existing.patient_id);
  return created;
};
