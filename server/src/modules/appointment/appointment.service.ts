import type { Prisma } from '@prisma/client';
import { assertCurrent, requiredVersion } from '../../shared/version';
import { announceArrival } from '../../shared/billing-events';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { assertAppointmentOpenForSystemTransition, assertAppointmentTeamResponsible } from '../care-episode/care-episode.policy';
import { AppError, badRequest, conflict, forbidden, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { remember, invalidateDashboard, invalidatePrefix, availabilityPrefixes, appointmentsTodayKey, slotsKey } from '../../shared/cache';
import { announceVisitActivity, type ActivityKind } from '../../shared/visit-activity';
import { emitAppointmentEvent, type AppointmentEventKind, type AppointmentEventPrevious } from '../../shared/appointment-events';
import { assertWalkInFeeSet, checkInPaymentDue } from '../../shared/checkin-payment';
import { decideArrival } from '../../shared/arrival-category';
import { assertSessionPlan, sessionLabelsOfAppointments } from '../../shared/session-plan';
import { DEFAULT_WEEK_STARTS_ON, addDays, dateInZone, fromMinutes, isoDate, nowInZone, parseDate, startOfWeek, toMinutes, weekdayOf, type Interval } from '../../shared/time';
import * as repo from './appointment.repository';
import { personRef } from '../../shared/person';
import * as availability from './appointment.availability';
import * as permissionService from '../permission/permission.service';
import { invalidatePendingForAppointment } from '../care-episode/care-episode.lifecycle';
import * as auditService from '../audit/audit.service';
import * as waitlistRepository from '../waitlist/waitlist.repository';
import * as onboardingService from '../onboarding/onboarding.service';
import { detailsIncomplete, invalidatePatient } from '../patient/patient.service';
import { branchInScope, providerWorksIn, worksIn } from '../branch/branch.service';
import {
  APPOINTMENT_CREATE_FIELDS, APPOINTMENT_UPDATE_FIELDS, AUDIT_ADMITTED_PAID, AUDIT_WALK_IN, AUDIT_WALK_IN_CHECKIN, BLOCKING_STATUSES, CACHE_TTL_SECONDS, CANCELLED_FOR_RESCHEDULE, DEFAULT_DURATION,
  LAST_MINUTE_OF_DAY, NEXT_AVAILABLE_DAYS, NO_SHOW_FLAG_THRESHOLD, PUT_STATUSES, REBOOKABLE_STATUSES, TRANSITIONS, WALK_IN_DEFAULT_TYPE,
  type AppointmentStatus, type AppointmentType,
} from './appointment.constants';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
  roles?: string[];
}

/** `own` = spec §20 qualifier (a): doctors/assistants only see and edit their own appointments. */
export type Scope = 'all' | 'own';

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

const NO_META: RequestMeta = { ip_address: null, user_agent: null };

type AppointmentRow = NonNullable<Awaited<ReturnType<typeof repo.findById>>>;

/** The transaction a caller runs in (021: a walk-in appointment and a cancelled visit change with their encounter). */
export type Db = Prisma.TransactionClient;

/**
 * Adds the §21 edge-case-4 flag so the UI can warn the receptionist about repeat no-shows, and (021 research R7,
 * MVP v1.16 §8 rule 14) the appointment's visit as `encounter` — the one encounter that is not cancelled, or null.
 */
export const serialize = <T extends { patient: { no_show_count: number; date_of_birth?: unknown; gender?: unknown }; encounters: unknown[] }>(row: T) => {
  const { encounters, ...rest } = row;
  return {
    ...rest,
    patient: {
      ...row.patient,
      no_show_flag: row.patient.no_show_count >= NO_SHOW_FLAG_THRESHOLD,
      // 026 (D21, FR-048a): the booking dialog and the check-in flow show *Incomplete* from here.
      details_incomplete: detailsIncomplete(row.patient),
    },
    encounter: (encounters[0] as T['encounters'][number] | undefined) ?? null,
  };
};

/** What a caller may see of an appointment beyond Appointments Read (MVP v1.16 §8 rule 14). */
export interface Viewer {
  /** Encounters Read is held — the appointment's visit is shown. */
  encounters: boolean;
}

/** The appointment as this viewer may see it: without `encounter` unless they may read encounters. */
export const present = <T extends { encounter?: unknown }>(appointment: T, viewer: Viewer) => {
  if (viewer.encounters) return appointment;
  const { encounter: _hidden, ...rest } = appointment;
  return rest;
};

const invalidate = async (organization_id: string, branch_id: string, patient_id?: string) => {
  const [apptPrefix, slotsPrefix] = availabilityPrefixes(organization_id, branch_id);
  await Promise.all([
    invalidatePrefix(apptPrefix),
    invalidatePrefix(slotsPrefix),
    // 025 (research R7, FR-032): the branch's dashboard figures (every day and scope).
    invalidateDashboard(organization_id, branch_id),
    ...(patient_id ? [invalidatePatient(patient_id, branch_id, organization_id)] : []),
  ]);
};

/** What an appointment event needs of the row (the created, moved or cancelled appointment as it now stands). */
interface AnnouncedRow {
  id: string;
  branch_id: string;
  patient_id: string;
  provider_id: string;
  date: Date;
  start_time: string;
  status: string;
}

const previousOf = (row: Pick<AnnouncedRow, 'id' | 'date' | 'start_time' | 'provider_id'>): AppointmentEventPrevious => ({
  id: row.id,
  date: isoDate(row.date),
  start_time: row.start_time,
  provider_id: row.provider_id,
});

/**
 * 023 research R6 (MVP v1.18 §13 rule 23 (a)): tells the registered listeners (the notification module) what happened,
 * once the write has committed. Never awaited — the request does not wait for, and cannot be failed by, a listener
 * (`emitAppointmentEvent` logs and swallows their errors).
 */
const announce = (kind: AppointmentEventKind, row: AnnouncedRow, actor: Actor, previous?: AppointmentEventPrevious, unpaid_admission_reason?: string) => {
  void emitAppointmentEvent({
    kind,
    id: row.id,
    organization_id: actor.organization_id,
    branch_id: row.branch_id,
    patient_id: row.patient_id,
    provider_id: row.provider_id,
    date: isoDate(row.date),
    start_time: row.start_time,
    status: row.status,
    actor_id: actor.id,
    ...(unpaid_admission_reason ? { unpaid_admission_reason, admission_event_id: `${row.id}:${new Date().toISOString()}` } : {}),
    ...(previous ? { previous } : {}),
  });
};

const announceStatus = (row: AnnouncedRow, actor: Actor, kind: ActivityKind, providerAlreadyNotified = false) =>
  announceVisitActivity({
    kind, organization_id: actor.organization_id, branch_id: row.branch_id, patient_id: row.patient_id,
    provider_id: providerAlreadyNotified ? null : row.provider_id, actor_id: actor.id,
    appointment_id: row.id, day: isoDate(row.date),
  });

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
  // 047 (MVP v1.45 §6 rule 35): booking, moving or walking in happens in the member's branches only.
  if (!branch || branch.status !== 'active' || !worksIn(branch.id)) throw notFound('errors.branch_not_found');

  const patient = await repo.findPatient(input.patient_id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  if (patient.status !== 'active') throw badRequest('errors.patient_inactive');

  const provider = await repo.findProvider(input.provider_id, organization_id);
  if (!provider || !provider.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.provider_not_found' }]);
  if (provider.status !== 'active') throw validationError([{ field: 'provider_id', key: 'errors.provider_inactive' }]);
  // 2026-11-13 (owner): a booking names only a provider who works in its branch, so reception never picks a doctor the branch cannot use.
  if (!(await providerWorksIn(provider.id, organization_id, branch.id))) throw validationError([{ field: 'provider_id', key: 'errors.provider_not_in_branch' }]);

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
  const [hours, schedule, exact, recurring, bookings, scheduled] = await Promise.all([
    repo.findWorkingHours(branch_id, day),
    repo.findProviderSchedule(provider_id, branch_id, day),
    repo.findHoliday(branch_id, parseDate(date)),
    repo.findRecurringHolidays(branch_id),
    repo.findProviderBookings(provider_id, parseDate(date), excludeId),
    repo.providerHasSchedule(provider_id, branch_id),
  ]);
  return { hours, schedule, scheduled, holiday: !!exact || availability.matchesRecurring(date, recurring), bookings };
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
// Audit 2026-10-19 (AUD-14): `db` = the booking transaction when the check runs inside its lock (never a second connection).
const conflictKey = async (ctx: BookingContext, date: string, candidate: Interval, override: boolean, excludeId?: string, db?: Prisma.TransactionClient): Promise<string | null> => {
  const providerBookings = await repo.findProviderBookings(ctx.provider.id, parseDate(date), excludeId, db);
  if (!override && availability.clashes(providerBookings, candidate)) return 'errors.provider_double_booked';
  if (ctx.room) {
    const roomBookings = await repo.findRoomBookings(ctx.room.id, parseDate(date), excludeId, db);
    const concurrent = roomBookings.filter((b) => availability.clashes([b], candidate)).length;
    if (concurrent >= ctx.room.capacity) return 'errors.room_occupied';
  }
  return null;
};

const canOverride = (actorId: string) => permissionService.isApprover(actorId);

// ---- booking -----------------------------------------------------------------------------------

/** 015 R10: the waitlist entry a booking may consume — same branch and patient, still open, and the caller may update it. */
const assertWaitlistBookable = async (waitlistId: string, ctx: BookingContext, actor: Actor) => {
  const entry = await waitlistRepository.findById(waitlistId, actor.organization_id);
  if (!entry || entry.branch_id !== ctx.branch.id || entry.patient_id !== ctx.patient.id || !['waiting', 'contacted'].includes(entry.status)) {
    throw conflict('errors.waitlist_not_bookable');
  }
  const grants = (await permissionService.effectivePermissions(actor.id)) ?? [];
  if (!grants.some((g) => g.resource === 'appointments' && g.action === 'update')) throw forbidden('errors.forbidden');
  return entry;
};

/**
 * 021 research R9 (MVP v1.16 §8 rule 17): the appointment a booking replaces must be a no-show or cancelled
 * appointment of the same patient and branch. It is only linked — never changed.
 */
const assertRebookable = async (id: string, ctx: BookingContext, actor: Actor) => {
  const source = await repo.findRebookSource(id, actor.organization_id);
  if (!source || !REBOOKABLE_STATUSES.includes(source.status) || source.patient_id !== ctx.patient.id || source.branch_id !== ctx.branch.id) {
    throw new AppError(422, 'appointment.rebook_invalid', [{ field: 'rebooked_from', key: 'appointment.rebook_invalid' }]);
  }
  return source.id;
};

/**
 * `opts.previous` (023): the appointment a reschedule replaces as it was — the `rescheduled` event's `previous`
 * (a booking without `rescheduledFrom` is announced as `created`).
 */
export const createAppointment = async (
  body: Record<string, unknown>,
  actor: Actor,
  meta: RequestMeta = NO_META,
  opts: {
    rescheduledFrom?: string;
    cancelOld?: Prisma.AppointmentUncheckedUpdateInput;
    previous?: AppointmentEventPrevious;
    /**
     * #108: the demo seed books appointments nobody assigned, so its care episodes are created without the initial-assignment evidence. That
     * row is append-only, and a demo that carries it cannot be rebuilt. Never set by a request: the controller does not pass `opts`.
     */
    synthetic?: boolean;
  } = {}
) => {
  const data = pick(body, APPOINTMENT_CREATE_FIELDS) as Record<string, unknown>;
  const branch_id = (data.branch_id as string | undefined) ?? actor.branch_id;
  const ctx = await loadContext({ branch_id, patient_id: data.patient_id as string, provider_id: data.provider_id as string, room_id: data.room_id as string | undefined, service_id: data.service_id as string | undefined }, actor.organization_id);
  const rebooked_from = typeof data.rebooked_from === 'string' ? await assertRebookable(data.rebooked_from, ctx, actor) : null;
  // 056 (MVP v1.56 §8): a booking may be a session of an open treatment plan of the patient (any doctor).
  const treatment_plan_id = typeof data.treatment_plan_id === 'string' ? (await assertSessionPlan(data.treatment_plan_id, ctx.patient.id, actor.organization_id)).id : null;

  const date = data.date as string;
  const start = toMinutes(data.start_time as string);
  const avail = await loadAvailability(ctx.branch.id, ctx.provider.id, date);
  const duration = resolveDuration(data.duration, ctx, avail.schedule);
  const candidate: Interval = { start, end: start + duration };
  const excludeId = opts.rescheduledFrom;
  await assertBookable(ctx, date, candidate, excludeId);

  const waitlistId = typeof body.waitlist_id === 'string' ? body.waitlist_id : null;
  const waitlistEntry = waitlistId ? await assertWaitlistBookable(waitlistId, ctx, actor) : null;

  const override = body.override_conflicts === true;
  if (override && !(await canOverride(actor.id))) throw forbidden('errors.override_not_allowed');

  const appointment_number = await repo.nextAppointmentNumber(actor.organization_id);
  try {
    const createData: Prisma.AppointmentUncheckedCreateInput = {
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
        rescheduled_from: opts.rescheduledFrom ?? null,
        rebooked_from,
        treatment_plan_id,
        created_by: actor.id,
    };
    const conflicts = (tx: Prisma.TransactionClient) => conflictKey(ctx, date, candidate, override, excludeId, tx);
    const created = opts.rescheduledFrom && opts.cancelOld
      ? await repo.rescheduleLocked(
        createData, opts.rescheduledFrom, opts.cancelOld, conflicts,
        actor.roles?.includes('receptionist') ? actor.id : null,
        episodeGuard(opts.rescheduledFrom, actor),
      )
      : await repo.createLocked(
      createData,
      conflicts,
      waitlistEntry
        ? async (tx, appointment) => {
            const { count } = await waitlistRepository.markBookedTx(tx, waitlistEntry.id, appointment.id);
            if (count === 0) throw new repo.BookingConflict('errors.waitlist_not_bookable');
          }
        : undefined,
      actor.roles?.includes('receptionist') ? actor.id : null,
      opts.synthetic !== true,
    );
    if (waitlistEntry) {
      await auditService.record({
        organization_id: actor.organization_id,
        branch_id: ctx.branch.id,
        user_id: actor.id,
        action: 'update',
        entity_type: 'waitlist_entry',
        entity_id: waitlistEntry.id,
        description: `booked:${created.appointment_number}`,
        changes: { status: { before: waitlistEntry.status, after: 'booked' }, appointment_id: { before: null, after: created.id } },
        ip_address: meta.ip_address,
        user_agent: meta.user_agent,
      });
    }
    await invalidate(actor.organization_id, ctx.branch.id, ctx.patient.id);
    if (opts.rescheduledFrom) announce('rescheduled', created, actor, opts.previous);
    else {
      announce('created', created, actor);
      // 031 (MVP v1.26 §26 G23): the clinic's first booking, once — the funnel's minutes from sign-up.
      await onboardingService.markFirstAppointment(actor.organization_id);
    }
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
  /** 021 (FR-007): `desc` = newest first (the hub's past appointments); oldest first by default. */
  order?: 'asc' | 'desc';
  skip?: number;
  take?: number;
}

/** Walk 2026-11-01 (W1): an appointment booked for a plan carries `plan_session`, as the Today card does (the others are left as they are). */
const withPlanSession = async <T extends { id: string; treatment_plan_id?: string | null }>(rows: T[], organization_id: string) => {
  const labels = await sessionLabelsOfAppointments(rows, organization_id);
  return rows.map((r) => (r.treatment_plan_id ? { ...r, plan_session: labels.get(r.id) ?? null } : r));
};

export const listAppointments = async (q: ListQuery, actor: Actor, scope: Scope) => {
  // Tenant isolation before the per-branch cache is read: another organisation's branch is a 404. 047 (MVP v1.45 §6 rule 35):
  // one patient's appointments (the hub) cover every branch unless a branch is named — the patient file is clinic-wide.
  const branch_id = q.patient_id && !q.branch_id ? undefined : await branchInScope(q.branch_id, actor);
  const filters = scoped(
    {
      branch_id,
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
    const [items, total] = await Promise.all([repo.findMany(filters, skip, take, q.order ?? 'asc'), repo.count(filters)]);
    return { items: await withPlanSession(items.map(serialize), actor.organization_id), total, skip, take };
  };
  // Spec §8 caching: the default single-day list per branch (today on the dashboard) — 60 s, invalidated on writes.
  const cacheable = !!q.date && !q.provider_id && !q.room_id && !q.patient_id && !q.status && !q.order && skip === 0 && scope === 'all';
  return cacheable && branch_id ? remember(appointmentsTodayKey(actor.organization_id, branch_id, q.date as string), CACHE_TTL_SECONDS, load) : load();
};

export const getAppointment = async (id: string, actor: Actor, scope: Scope) => {
  const row = await repo.findById(id, actor.organization_id);
  if (!row || (scope === 'own' && row.provider_id !== actor.id)) throw notFound('errors.appointment_not_found');
  return (await withPlanSession([serialize(row)], actor.organization_id))[0];
};

/**
 * 047 (MVP v1.45 §6 rule 35): an appointment to act on. Reading one stays clinic-wide (the patient file); acting on one of a
 * branch the member does not work in reads as "not one of yours" (404, the own-scope convention).
 */
const getAppointmentForAction = async (id: string, actor: Actor, scope: Scope) => {
  const row = await getAppointment(id, actor, scope);
  if (!worksIn(row.branch_id)) throw notFound('errors.appointment_not_found');
  await assertAppointmentTeamResponsible(id, actor);
  return row;
};

const episodeGuard = (id: string, actor: Actor) => ({
  organizationId: actor.organization_id,
  authorize: (tx: Prisma.TransactionClient) => assertAppointmentTeamResponsible(id, actor, tx),
});

export interface CalendarQuery {
  view: 'day' | 'week';
  date: string;
  branch_id?: string;
  provider_id?: string;
  room_id?: string;
  group_by?: 'provider' | 'room';
}

const toWire = (i: Interval) => ({ start_time: fromMinutes(i.start), end_time: fromMinutes(i.end) });

/** A person's Arabic first and last name, when they have one. */
const arabicName = (p: { first_name_ar?: string | null; last_name_ar?: string | null }) =>
  [p.first_name_ar, p.last_name_ar].map((part) => part?.trim()).filter(Boolean).join(' ') || null;

interface CalendarGroup {
  key: string;
  label: string;
  /** The provider's Arabic name (the Arabic interface shows it first — 021 smoke walk 1); `null` for a room or without one. */
  label_ar: string | null;
  items: ReturnType<typeof serialize<AppointmentRow>>[];
}

/**
 * Spec §8 "Calendar Views": day (grouped by provider or room) and week (one provider), plus (015 R7) the branch's and each
 * shown provider's available intervals per day and an empty group for every provider/room that could be booked that day.
 */
export const calendar = async (q: CalendarQuery, actor: Actor, scope: Scope) => {
  // Tenant isolation: the branch's hours, holidays and rooms are read below — another organisation's branch is a 404.
  const branch_id = await branchInScope(q.branch_id, actor);
  // Owner decision 2026-12-22: the week is the clinic's week — its seven columns start on the clinic's first day of the
  // week (Saturday by default), not on Sunday. `from` is that day, so `days` and the range the grid covers follow it.
  const week_starts_on = q.view === 'week' ? await repo.findWeekStartsOn(actor.organization_id) : DEFAULT_WEEK_STARTS_ON;
  const from = q.view === 'week' ? startOfWeek(q.date, week_starts_on) : q.date;
  const to = q.view === 'week' ? addDays(from, 6) : q.date;
  const filters = scoped(
    { branch_id, organization_id: actor.organization_id, provider_id: q.provider_id, room_id: q.room_id, from: parseDate(from), to: parseDate(to) },
    scope,
    actor
  );
  // todo-later 475: a block that is a session of an open plan carries `plan_session` too - one batched lookup for the whole calendar (no read per block)
  const rows = await withPlanSession((await repo.findInRange(filters)).map(serialize), actor.organization_id);
  const groupBy = q.group_by ?? 'provider';
  const groups = new Map<string, CalendarGroup>();
  for (const row of rows) {
    const key = groupBy === 'room' ? row.room?.id ?? 'unassigned' : row.provider.id;
    const label = groupBy === 'room' ? row.room?.name ?? '' : `${row.provider.first_name} ${row.provider.last_name}`;
    const label_ar = groupBy === 'room' ? null : arabicName(row.provider);
    const group = groups.get(key) ?? { key, label, label_ar, items: [] };
    group.items.push(row);
    groups.set(key, group);
  }
  const days = Array.from({ length: q.view === 'week' ? 7 : 1 }, (_, i) => addDays(from, i));

  // Availability inputs, loaded once per request.
  const filterProviderId = filters.provider_id;
  const candidateRows = filterProviderId
    ? (await repo.findActiveProvidersByIds(actor.organization_id, [filterProviderId]))
    : groupBy === 'provider'
      ? await repo.findActiveProviders(actor.organization_id, branch_id)
      : [];
  const candidates = candidateRows.map((p) => p.id);
  const [hours, exactHolidays, recurring, schedules, scheduledIds] = await Promise.all([
    repo.findOpenHoursAllDays(branch_id),
    repo.findHolidaysBetween(branch_id, parseDate(from), parseDate(to)),
    repo.findRecurringHolidaysNamed(branch_id),
    candidates.length ? repo.findSchedulesOf(candidates, branch_id) : Promise.resolve([]),
    candidates.length ? repo.findScheduledProviderIds(candidates, branch_id) : Promise.resolve(new Set<string>()),
  ]);
  const holidayName = (date: string) =>
    exactHolidays.find((h) => isoDate(h.date) === date)?.name ?? recurring.find((h) => isoDate(h.date).slice(5) === date.slice(5))?.name ?? null;
  const inputOf = (date: string, providerId: string | null): availability.AvailabilityInput => {
    const day = weekdayOf(date);
    return {
      hours: hours.filter((h) => h.day_of_week === day),
      schedule: providerId ? schedules.filter((s) => s.user_id === providerId && s.day_of_week === day) : [],
      scheduled: providerId ? scheduledIds.has(providerId) : false,
      holiday: holidayName(date) !== null,
      bookings: [],
    };
  };
  const providerIntervals = (date: string, providerId: string) => availability.availableIntervals(inputOf(date, providerId));

  if (groupBy === 'provider') {
    const names = new Map(candidateRows.map((p) => [p.id, { label: `${p.first_name} ${p.last_name}`, label_ar: arabicName(p) }]));
    for (const id of candidates) {
      if (groups.has(id)) continue;
      const bookable = filterProviderId === id || days.some((d) => providerIntervals(d, id).length > 0);
      if (!bookable) continue;
      groups.set(id, { key: id, label: names.get(id)?.label ?? '', label_ar: names.get(id)?.label_ar ?? null, items: [] });
    }
  } else {
    for (const room of await repo.findActiveRooms(branch_id)) {
      if (q.room_id && q.room_id !== room.id) continue;
      if (!groups.has(room.id)) groups.set(room.id, { key: room.id, label: room.name, label_ar: null, items: [] });
    }
  }

  const shownProviders = groupBy === 'provider' ? [...groups.keys()].filter((k) => k !== 'unassigned') : candidates;
  const availabilityByDay = days.map((date) => {
    const holiday = holidayName(date);
    const open = holiday ? [] : availability.openIntervals(inputOf(date, null).hours);
    const providers: Record<string, { start_time: string; end_time: string }[]> = {};
    for (const id of shownProviders) providers[id] = providerIntervals(date, id).map(toWire);
    return { date, holiday, open: open.map(toWire), providers };
  });

  const ordered = [...groups.values()].sort((a, b) => (a.key === 'unassigned' ? 1 : b.key === 'unassigned' ? -1 : a.label.localeCompare(b.label)));
  return { view: q.view, from, to, days, group_by: groupBy, groups: ordered, availability: availabilityByDay, total: rows.length };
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
  if (branch && !worksIn(branch_id)) throw notFound('errors.branch_not_found');
  if (!branch) throw notFound('errors.branch_not_found');
  const provider = await repo.findProvider(q.provider_id, actor.organization_id);
  if (!provider || !provider.is_provider) throw notFound('errors.provider_not_found');
  const service = q.service_id ? await repo.findService(q.service_id, branch_id) : null;

  const avail = await loadAvailability(branch_id, q.provider_id, q.date);
  const duration = q.duration ?? service?.duration ?? availability.slotStep(avail.schedule, DEFAULT_DURATION);
  const step = availability.slotStep(avail.schedule, DEFAULT_DURATION);
  const now = nowInZone(branch.organization.timezone);
  const notBefore = q.date < now.date ? Number.POSITIVE_INFINITY : q.date === now.date ? now.minutes : 0;

  return remember(slotsKey(actor.organization_id, branch_id, q.provider_id, q.date, duration), CACHE_TTL_SECONDS, async () => ({
    date: q.date,
    provider_id: q.provider_id,
    duration,
    step,
    holiday: avail.holiday,
    slots: availability.slots(avail, duration, step, notBefore).map((start) => ({ start_time: start, end_time: fromMinutes(toMinutes(start) + duration) })),
  }));
};

export interface NextAvailableQuery {
  provider_id: string;
  from?: string;
  duration?: number;
  service_id?: string;
  branch_id?: string;
}

/** Spec §8 "Next available" (015 R6): the first free slot within NEXT_AVAILABLE_DAYS, with the date-independent inputs loaded once. */
export const nextAvailable = async (q: NextAvailableQuery, actor: Actor) => {
  const branch_id = q.branch_id ?? actor.branch_id;
  const branch = await repo.findBranchWithOrganization(branch_id, actor.organization_id);
  if (branch && !worksIn(branch_id)) throw notFound('errors.branch_not_found');
  if (!branch) throw notFound('errors.branch_not_found');
  const provider = await repo.findProvider(q.provider_id, actor.organization_id);
  if (!provider || !provider.is_provider) throw notFound('errors.provider_not_found');
  const service = q.service_id ? await repo.findService(q.service_id, branch_id) : null;

  const now = nowInZone(branch.organization.timezone);
  const from = q.from && q.from > now.date ? q.from : now.date;
  const to = addDays(from, NEXT_AVAILABLE_DAYS - 1);
  const [hours, schedule, exact, recurring, bookings, scheduled] = await Promise.all([
    repo.findOpenHoursAllDays(branch_id),
    repo.findScheduleAllDays(q.provider_id, branch_id),
    repo.findHolidaysBetween(branch_id, parseDate(from), parseDate(to)),
    repo.findRecurringHolidays(branch_id),
    repo.findProviderBookingsBetween(q.provider_id, parseDate(from), parseDate(to)),
    repo.providerHasSchedule(q.provider_id, branch_id),
  ]);
  const exactDates = new Set(exact.map((h) => isoDate(h.date)));
  const duration = q.duration ?? service?.duration ?? availability.slotStep(schedule, DEFAULT_DURATION);

  function* walk(): Generator<availability.DayAvailability> {
    for (let i = 0; i < NEXT_AVAILABLE_DAYS; i += 1) {
      const date = addDays(from, i);
      const day = weekdayOf(date);
      yield {
        date,
        input: {
          hours: hours.filter((h) => h.day_of_week === day),
          schedule: schedule.filter((s) => s.day_of_week === day),
          scheduled,
          holiday: exactDates.has(date) || availability.matchesRecurring(date, recurring),
          bookings: bookings.filter((b) => isoDate(b.date) === date),
        },
      };
    }
  }
  return availability.firstFreeSlot(walk(), duration, (rows) => availability.slotStep(rows, DEFAULT_DURATION), now);
};

// ---- updates and the state machine -------------------------------------------------------------

/**
 * Spec §21 case 8: optimistic locking - the client sends the version it last saw. 079 aligned the field and the key with the other guarded writes:
 * `expected_updated_at`, required (428 when absent, like every other edit of a record that already exists), and 409 `errors.stale_write` rather than
 * this surface's own `errors.stale_update`. A client written against the other eight routes used to send the wrong field here and get a 200.
 */
const assertFresh = (row: { updated_at: Date }, body: Record<string, unknown>) => {
  assertCurrent(row.updated_at, requiredVersion(body));
};

const assertTransition = (from: AppointmentStatus, to: AppointmentStatus) => {
  if (!TRANSITIONS[from].includes(to)) throw new AppError(409, 'errors.invalid_transition', undefined, { from, to });
};

export const updateAppointment = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getAppointmentForAction(id, actor, scope);
  assertFresh(existing, body);
  const data = pick(body, APPOINTMENT_UPDATE_FIELDS) as Record<string, unknown>;
  if (CARE_EPISODE_POLICY_MODE === 'strict' && typeof data.provider_id === 'string' && data.provider_id !== existing.provider_id) {
    throw conflict('errors.care_episode_transfer_required');
  }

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
  // 056: the plan link changes only while the appointment has not arrived; an unlink is always allowed.
  if (data.treatment_plan_id !== undefined) {
    if (!['scheduled', 'confirmed'].includes(existing.status)) throw conflict('errors.appointment_locked');
    update.treatment_plan_id = data.treatment_plan_id === null ? null : (await assertSessionPlan(data.treatment_plan_id as string, existing.patient_id, actor.organization_id)).id;
  }

  let recheck: ((tx?: Prisma.TransactionClient) => Promise<string | null>) | null = null;
  if (timingChanged || rebooking) {
    const ctx = await loadContext(merged, actor.organization_id);
    const avail = await loadAvailability(ctx.branch.id, ctx.provider.id, date, id);
    const duration = typeof data.duration === 'number' ? data.duration : timingChanged && data.service_id ? resolveDuration(undefined, ctx, avail.schedule) : existing.duration;
    const candidate: Interval = { start, end: start + duration };
    await assertBookable(ctx, date, candidate, id);
    const override = body.override_conflicts === true;
    if (override && !(await canOverride(actor.id))) throw forbidden('errors.override_not_allowed');
    recheck = (tx) => conflictKey(ctx, date, candidate, override, id, tx);
    const clash = await recheck();
    if (clash) throw conflict(clash);
    Object.assign(update, {
      provider_id: merged.provider_id,
      room_id: merged.room_id,
      service_id: merged.service_id,
      date: parseDate(date),
      start_time: fromMinutes(start),
      end_time: fromMinutes(candidate.end),
      duration,
      ...(rebooking
        ? { cancellation_reason: null, cancelled_by: null, no_show_marked_by: null, check_in_time: null, check_out_time: null, unpaid_admission_reason: null, early_from_date: null, visit_category: null }
        : {}),
      // 046 (MVP v1.44 §8 rule 31): a move to another day clears the ticket (and an early arrival's booked day); its next arrival
      // takes that day's number — an appointment that already arrived is numbered on its new day at once (the trigger runs again).
      ...(date !== isoDate(existing.date)
        ? { ticket_number: null, early_from_date: null, ...(!rebooking && existing.check_in_time ? { check_in_time: existing.check_in_time } : {}) }
        : {}),
    });
  }

  // Audit 2026-10-19 (AUD-13): a move is written under the target provider-day's booking lock with its conflicts checked
  // again there, and any change only while the row is still the one read above (else 409 `errors.stale_write`).
  let updated: Awaited<ReturnType<typeof repo.updateLocked>>;
  try {
    updated = await repo.updateLocked(
      id,
      existing.updated_at,
      update as Prisma.AppointmentUncheckedUpdateManyInput,
      recheck ? { provider_id: merged.provider_id, date, room_id: merged.room_id } : null,
      recheck ?? (async () => null),
      rebooking && existing.status === 'no_show' ? existing.patient_id : null,
      episodeGuard(id, actor),
    );
  } catch (err) {
    if (err instanceof repo.BookingConflict) throw conflict(err.key);
    throw err;
  }
  await invalidate(actor.organization_id, existing.branch_id, existing.patient_id);
  // 023 (rule 23 (a)): a new day, time or provider is announced with what it was before.
  const moved =
    isoDate(updated.date) !== isoDate(existing.date) || updated.start_time !== existing.start_time || updated.provider_id !== existing.provider_id;
  if (moved) announce('updated', updated, actor, previousOf(existing));
  if (updated.status !== existing.status) await announceStatus(updated, actor, updated.status, moved);
  return serialize(updated);
};

/**
 * 067 (MVP v1.66 §8 rule 33): a patient who already has an open arrival this clinic day in this branch (at the desk, waiting or
 * in the chair, any doctor) is checked in again only once the desk confirmed it - 409 with those arrivals otherwise, nothing
 * written. Confirmed, the answer carries the warning `appointment.second_arrival`.
 */
const assertSecondArrivalConfirmed = async (
  patient_id: string, branch_id: string, day: string, excludeId: string | undefined, confirmed: boolean | undefined, warnings?: string[],
) => {
  const open = await repo.findOpenArrivals(patient_id, branch_id, parseDate(day), excludeId);
  if (open.length === 0) return;
  if (confirmed) {
    warnings?.push('appointment.second_arrival');
    return;
  }
  const people = new Map((await repo.findPeople([...new Set(open.flatMap((a) => (a.checked_in_by ? [a.checked_in_by] : [])))])).map((p) => [p.id, p]));
  const arrivals = open.map((a) => {
    const by = a.checked_in_by ? people.get(a.checked_in_by) : undefined;
    return {
      appointment_id: a.id, ticket_number: a.ticket_number, status: a.status, check_in_time: a.check_in_time,
      provider: personRef(a.provider),
      checked_in_by: by ? { ...personRef(by), employee_number: by.employee_number } : null,
    };
  });
  throw new AppError(409, 'appointment.patient_already_arrived', { code: 'appointment.patient_already_arrived', arrivals }, { ticket: arrivals[0].ticket_number ?? '—' });
};

/** One action endpoint = one transition with its spec §8 side effects (rules 4–7). */
export const transition = async (
  id: string,
  to: AppointmentStatus,
  actor: Actor,
  scope: Scope,
  extra: {
    cancellation_reason?: string;
    early?: boolean;
    /** 067 (rule 33): the desk confirmed checking in a patient who already has an open arrival today. */
    confirm_second_arrival?: boolean;
    /** CLN-13 (D9): why an Owner or Admin closes an appointment that has no visit. */
    complete_reason?: string;
    warnings?: string[];
    /** The demo-data CLIs only: their story books a later day and checks in there (no rule 28 / 29 — the history is made up). */
    keepDay?: boolean;
  } = {}
) => {
  const existing = await getAppointmentForAction(id, actor, scope);
  assertTransition(existing.status, to);
  // 046 (MVP v1.44 §8 rules 28–29): an arrival on another day, or a no-show before its time, only once the desk confirmed.
  let moveToToday: Prisma.AppointmentUncheckedUpdateManyInput | null = null;
  // 054: the local day of the arrival (today for an early arrival, else the booked day).
  let arrivalDay = isoDate(existing.date);
  if ((to === 'checked_in' || to === 'no_show') && !extra.keepDay) {
    const now = nowInZone(await organizationTimeZone(existing.branch_id, actor.organization_id));
    const day = isoDate(existing.date);
    // Also an Awaiting-payment patient left from an earlier day: confirmed again today, they move to today (still at the desk).
    if (to === 'checked_in' && day !== now.date) {
      if (!extra.early) throw new AppError(409, 'appointment.not_today', { date: day }, { date: day });
      moveToToday = await todaysSlot(existing, now, extra.warnings);
      arrivalDay = now.date;
    }
    const notYet = day > now.date || (day === now.date && toMinutes(existing.start_time) > now.minutes);
    if (to === 'no_show' && notYet && !extra.early) {
      throw new AppError(409, 'appointment.no_show_early', { date: day, time: existing.start_time }, { date: day, time: existing.start_time });
    }
  }
  // 021 research R7 (MVP v1.16 §8 rule 16): while the visit is open, the appointment completes with the visit, not here.
  if (to === 'completed' && existing.encounter?.status === 'in_progress') {
    throw new AppError(409, 'appointment.visit_open', { encounter_id: existing.encounter.id }, { number: existing.encounter.encounter_number });
  }
  // Audit CLN-13 (D9, MVP v1.61.1 §8 rule 16): no closed appointment without a record. Staff cannot complete an appointment that has no visit (the doctor
  // opens one and closes it); an Owner or Admin may, with a reason that is kept, audited and listed in *Visits to invoice*.
  let withoutVisitReason: string | null = null;
  if (to === 'completed' && !existing.encounter) {
    if (!(await canOverride(actor.id))) throw conflict('appointment.complete_needs_visit');
    withoutVisitReason = extra.complete_reason?.trim() ?? '';
    if (withoutVisitReason.length < 3 || withoutVisitReason.length > 300) throw validationError([{ field: 'reason', key: 'validation.required' }]);
  }
  // 054 (MVP v1.54 §9 rule 23): the first arrival (or an early one that moves to today) fixes the visit category — decided under
  // the (organisation, patient, provider) lock, with the status write in the same transaction, so two arrivals at once cannot both
  // take the last free follow-up. Nothing registered (a tool without encounters) = no decision, the status write as before.
  const arrives = to === 'checked_in' && (existing.status === 'scheduled' || existing.status === 'confirmed' || (existing.status === 'awaiting_payment' && moveToToday !== null));
  if (arrives && !extra.keepDay) {
    await assertSecondArrivalConfirmed(existing.patient_id, existing.branch_id, arrivalDay, existing.id, extra.confirm_second_arrival, extra.warnings);
  }
  // 039 / 060: the status the arrival ends in (the desk, or the waiting room) - read after the transaction by the desk alert.
  let target = to;
  const updated = await repo.inTransaction(async (tx) => {
    await repo.lockAndAuthorizeEpisodeWithin(tx, id, episodeGuard(id, actor));
    const decision = arrives
      ? await decideArrival(tx, { organization_id: actor.organization_id, appointment: { id: existing.id, patient_id: existing.patient_id, provider_id: existing.provider_id, treatment_plan_id: existing.treatment_plan_id }, day: arrivalDay })
      : null;
    // 039 (MVP v1.35 §8 rule 22): a check-in waits at the desk while billing says the consultation is due; an Awaiting-payment
    // patient is checked in again only once nothing is due any more (the setting switched off, or the invoice paid).
    // 046 (rule 28): an early arrival pays first whatever the clinic's setting (and is never let in unpaid).
    const force = !extra.keepDay && (moveToToday !== null || existing.early_from_date !== null);
    if (
      to === 'checked_in' &&
      (await checkInPaymentDue({
        tx,
        appointment_id: existing.id,
        organization_id: actor.organization_id,
        actor,
        ...(force ? { force } : {}),
        ...(decision ? { category: decision.stamp.visit_category } : {}),
      }))
    ) {
      if (existing.status === 'awaiting_payment' && !moveToToday) throw conflict('appointment.payment_required');
      target = 'awaiting_payment';
    }
    const data: Prisma.AppointmentUncheckedUpdateManyInput = { status: target, ...(moveToToday ?? {}), ...(decision ? decision.stamp : {}) };
    // 046: a patient already at the desk who moved to today arrives again today — the trigger gives today's ticket (rule 31).
    if (moveToToday && existing.status === 'awaiting_payment') data.check_in_time = new Date();
    // Rule 4: the check-in time is the arrival — set on the way to the desk or the waiting room, kept when the desk admits.
    if ((target === 'checked_in' || target === 'awaiting_payment') && existing.status !== 'awaiting_payment') {
      data.check_in_time = new Date();
      // 041 (MVP v1.40 §8 rule 25): who made the arrival — the first one (a re-arrival after a re-book keeps it). The ticket
      // (rule 24) is given by the database the moment `check_in_time` is first set.
      if (!existing.checked_in_by) data.checked_in_by = actor.id;
    }
    if (to === 'completed') data.check_out_time = new Date();
    if (withoutVisitReason) {
      data.completed_without_visit_reason = withoutVisitReason;
      data.completed_without_visit_by = actor.id;
    }
    if (to === 'cancelled') {
      if (!extra.cancellation_reason?.trim()) throw validationError([{ field: 'cancellation_reason', key: 'validation.required' }]);
      data.cancellation_reason = extra.cancellation_reason.trim();
      data.cancelled_by = actor.id;
    }
    if (to === 'no_show') data.no_show_marked_by = actor.id;
    const row = await repo.updateFromStatusWithin(
      tx, id, existing.status, data, to === 'no_show' ? existing.patient_id : null, undefined,
      ['cancelled', 'completed', 'no_show'].includes(to) ? (innerTx) => invalidatePendingForAppointment(innerTx, id) : undefined,
      episodeGuard(id, actor),
    );
    // Owner review 2026-10-31: the follow-up records of the arrival are written in the same transaction, under the same lock.
    if (decision) await decision.record(tx, id);
    return row;
  });
  await invalidate(actor.organization_id, existing.branch_id, existing.patient_id);
  if (moveToToday) await invalidate(actor.organization_id, updated.branch_id, updated.patient_id);
  if (to === 'cancelled') announce('cancelled', updated, actor);
  // 060 (MVP v1.60 §12 rule 40): an arrival of a patient who owes from earlier visits is told to the desk.
  if ((target === 'checked_in' || target === 'awaiting_payment') && existing.status !== 'awaiting_payment') {
    announceArrival({ organization_id: actor.organization_id, branch_id: updated.branch_id, patient_id: updated.patient_id, appointment_id: updated.id, provider_id: updated.provider_id });
  }
  // §13 rule 23 (a): the provider hears that the appointment moved to today.
  if (moveToToday) announce('updated', updated, actor, previousOf(existing));
  await announceStatus(updated, actor, updated.status, to === 'cancelled' || moveToToday !== null);
  return serialize(updated);
};

/** The organisation's time zone, read through the appointment's branch. */
const organizationTimeZone = async (branch_id: string, organization_id: string) => {
  const branch = await repo.findBranchWithOrganization(branch_id, organization_id);
  if (!branch) throw notFound('errors.branch_not_found');
  return branch.organization.timezone;
};

/**
 * 046 (MVP v1.44 §8 rule 28): today's slot for an arrival on another day — the current minute (capped like a walk-in) for
 * its own length, room and ticket cleared (rule 31), the day it was booked for kept. No booking check applies (the patient is
 * at the desk); a clash with the provider's other bookings today is only a warning.
 */
const todaysSlot = async (
  existing: { id: string; provider_id: string; date: Date; duration: number },
  now: { date: string; minutes: number },
  warnings?: string[]
): Promise<Prisma.AppointmentUncheckedUpdateManyInput> => {
  const start = Math.min(now.minutes, LAST_MINUTE_OF_DAY - 1);
  const end = Math.min(start + existing.duration, LAST_MINUTE_OF_DAY);
  const bookings = await repo.findProviderBookings(existing.provider_id, parseDate(now.date), existing.id);
  if (availability.clashes(bookings, { start, end })) warnings?.push('appointment.early_overlap');
  return { date: parseDate(now.date), start_time: fromMinutes(start), end_time: fromMinutes(end), duration: end - start, room_id: null, early_from_date: existing.date, ticket_number: null };
};

/**
 * 046 (MVP v1.44 §8 rule 29): *Undo no-show* — back to Scheduled at its own day and time with no booking check (it only
 * reverses a mark), the patient's no-show count lowered. Appointments Update with its scope; audited as an update.
 */
export const undoNoShow = async (id: string, actor: Actor, scope: Scope) => {
  const existing = await getAppointmentForAction(id, actor, scope);
  if (existing.status !== 'no_show') throw new AppError(409, 'errors.invalid_transition', undefined, { from: existing.status, to: 'scheduled' });
  // A no-show already replaced by a booking (rule 17) is not brought back — the patient would have two appointments.
  const replacement = await repo.findLiveRebookOf(id);
  if (replacement) throw new AppError(409, 'appointment.undo_rebooked', { appointment_id: replacement.id }, { number: replacement.appointment_number });
  const warnings: string[] = [];
  const bookings = await repo.findProviderBookings(existing.provider_id, existing.date, existing.id);
  if (availability.clashes(bookings, { start: toMinutes(existing.start_time), end: toMinutes(existing.end_time) })) warnings.push('appointment.undo_overlap');
  const updated = await repo.undoNoShow(id, existing.patient_id, episodeGuard(id, actor));
  await invalidate(actor.organization_id, existing.branch_id, existing.patient_id);
  await announceStatus(updated, actor, updated.status);
  return { appointment: serialize(updated), warnings };
};

// ---- Call patient (MVP §8 rule 26) -------------------------------------------------------------------------------

/**
 * 073: calling again during an open visit only records the time, caller and count.
 * The audit middleware records the call fields' before and after.
 */
export const callPatient = async (id: string, actor: Actor, scope: Scope) => {
  const existing = await getAppointmentForAction(id, actor, scope);
  if (existing.status !== 'checked_in' && existing.status !== 'in_progress') throw conflict('appointment.not_callable');
  const now = new Date();
  if (isoDate(existing.date) !== dateInZone(now, await organizationTimeZone(existing.branch_id, actor.organization_id))) {
    throw conflict('appointment.call_other_day');
  }
  const updated = await repo.updateFromStatus(
    id, existing.status, { called_at: now, called_by: actor.id, call_count: { increment: 1 } }, null, existing.date,
    undefined, episodeGuard(id, actor),
  );
  await invalidate(actor.organization_id, existing.branch_id, existing.patient_id);
  return serialize(updated);
};

// ---- payment before the waiting room (039, MVP v1.35 §8 rule 22) ---------------------------------------------------

/**
 * `POST /appointments/:id/admit-unpaid` — *Let in without payment* (owner decision 3): an Awaiting-payment appointment moves to
 * Checked-in with the desk's reason, `check_in_time` kept (the wait counts from the arrival). Any other status is refused as a
 * transition the table does not allow from it. The audit middleware records the update (status and reason).
 */
export const admitUnpaid = async (id: string, reason: string, actor: Actor, scope: Scope) => {
  const existing = await getAppointmentForAction(id, actor, scope);
  if (existing.status !== 'awaiting_payment') throw new AppError(409, 'errors.invalid_transition', undefined, { from: existing.status, to: 'checked_in' });
  // 046 (MVP v1.44 §8 rule 28): an arrival on another day is paid before the visit — never let in without payment.
  if (existing.early_from_date) throw new AppError(409, 'appointment.early_payment_required');
  // 046 (review): letting in is for today's waiting room — a patient left at the desk on an earlier day is checked in again today.
  const day = isoDate(existing.date);
  if (day !== nowInZone(await organizationTimeZone(existing.branch_id, actor.organization_id)).date) throw new AppError(409, 'appointment.not_today', { date: day }, { date: day });
  const updated = await repo.updateFromStatus(
    id, 'awaiting_payment', { status: 'checked_in', unpaid_admission_reason: reason.trim() }, null, undefined, undefined,
    episodeGuard(id, actor),
  );
  announce('updated', updated, actor, undefined, reason.trim());
  await invalidate(actor.organization_id, existing.branch_id, existing.patient_id);
  await announceStatus(updated, actor, updated.status);
  return serialize(updated);
};

/**
 * §12 rule 33: billing's move once the check-in invoice satisfies the clinic's rule — an Awaiting-payment appointment goes to
 * Checked-in (`check_in_time` kept), recorded as an appointment update naming the invoice (`appointment.admitted_paid:INV-…`).
 * Not a public endpoint. Anything else (already admitted or let in, cancelled, no-show) is left alone, and a move that loses a
 * race with a let-in changes nothing (§21 Appointment 10): the payment that led here never fails because of it.
 */
export const admitAfterPayment = async (
  appointment_id: string, invoiceNumber: string | null, actor: Actor, meta: RequestMeta = NO_META, paymentNotifies = false,
) => {
  const existing = await repo.findById(appointment_id, actor.organization_id);
  if (!existing || existing.status !== 'awaiting_payment') return null;
  let updated: AppointmentRow;
  try {
    updated = await repo.updateFromStatus(
      appointment_id,
      'awaiting_payment',
      { status: 'checked_in' },
      null,
      undefined,
      undefined,
      {
        organizationId: actor.organization_id,
        authorize: (tx) => assertAppointmentOpenForSystemTransition(appointment_id, actor.organization_id, tx),
      },
    );
  } catch (err) {
    if (err instanceof AppError && err.status === 409) return null;
    throw err;
  }
  await invalidate(actor.organization_id, existing.branch_id, existing.patient_id);
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: existing.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'appointment',
    entity_id: existing.id,
    description: `${AUDIT_ADMITTED_PAID}:${invoiceNumber ?? ''}`,
    changes: { status: { before: 'awaiting_payment', after: 'checked_in' } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  if (!paymentNotifies) await announceStatus(updated, actor, updated.status);
  return serialize(updated);
};

/**
 * Spec §9 research R2: a narrow transition used only by the encounter service — opening a visit moves
 * a `checked_in` appointment to `in_progress`, completing it moves an `in_progress` appointment to
 * `completed`, and (021 research R7, MVP v1.16 §8 rule 15) cancelling it moves an `in_progress` appointment back
 * to `checked_in` — never a `completed` one. Not a public endpoint: the user-facing `TRANSITIONS` map and
 * `transition()` stay untouched.
 */
export interface EncounterTransitionResult {
  appointment: AppointmentRow | null;
  applied: boolean;
  /** The status before the move, when this call changed the appointment (021: what the audit records). */
  changedFrom?: AppointmentStatus;
}

export type EncounterDrivenStatus = 'in_progress' | 'completed' | 'checked_in';

// 046 (MVP v1.44 §9 rule 25): reopening a completed visit no longer reopens its appointment — Completed stays terminal.
const ENCOUNTER_SOURCES: Record<EncounterDrivenStatus, readonly AppointmentStatus[]> = {
  in_progress: ['checked_in'],
  completed: ['in_progress'],
  // Rule 15. A Completed appointment returns only for a reopened visit (`fromCompleted`, below) — §21 Appointment cycle 2.
  checked_in: ['in_progress'],
};

/**
 * `db` (021): run inside the encounter's transaction. The caller then clears the caches after the commit
 * (`afterEncounterTransition`), so a concurrent read cannot cache the uncommitted row.
 * `fromCompleted` (046, §9 rule 25): the visit being cancelled was reopened after completion — its appointment stayed
 * Completed, so it returns to Checked-in too. Any other Completed appointment never changes (§21 *Appointment cycle* 2).
 */
export const applyEncounterTransition = async (
  appointment_id: string,
  to: EncounterDrivenStatus,
  actor: Actor,
  db?: Db,
  opts: { fromCompleted?: boolean } = {}
): Promise<EncounterTransitionResult> => {
  const existing = await repo.findById(appointment_id, actor.organization_id, db);
  if (!existing) return { appointment: null, applied: false };
  if (existing.status === to) return { appointment: existing, applied: true };
  const sources: readonly AppointmentStatus[] = to === 'checked_in' && opts.fromCompleted ? [...ENCOUNTER_SOURCES[to], 'completed'] : ENCOUNTER_SOURCES[to];
  if (!sources.includes(existing.status)) return { appointment: existing, applied: false };

  const data: Prisma.AppointmentUncheckedUpdateInput = { status: to };
  if (to === 'in_progress') {
    data.check_in_time = existing.check_in_time ?? new Date();
    // 041 (rule 25): an arrival straight into the chair (an older appointment without an arrival time) — the doctor made it.
    if (!existing.check_in_time && !existing.checked_in_by) data.checked_in_by = actor.id;
    data.check_out_time = null;
  }
  if (to === 'completed') data.check_out_time = new Date();
  // checked_in keeps its check_in_time (rule 15): the patient is still waiting since they arrived.
  const updated = await repo.update(appointment_id, data, db);
  if (!db) await invalidate(actor.organization_id, existing.branch_id, existing.patient_id);
  return { appointment: updated, applied: true, changedFrom: existing.status };
};

/**
 * After the transaction of an encounter-driven move has committed: clears the caches and, when `description` is
 * given, records the move as an appointment update naming its cause (021: `appointment.encounter_cancelled:ENC-…`).
 */
export const afterEncounterTransition = async (result: EncounterTransitionResult, actor: Actor, description?: string, meta: RequestMeta = NO_META) => {
  const { appointment, changedFrom } = result;
  if (!appointment || !changedFrom) return;
  await invalidate(actor.organization_id, appointment.branch_id, appointment.patient_id);
  if (!description) return;
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: appointment.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'appointment',
    entity_id: appointment.id,
    description,
    changes: { status: { before: changedFrom, after: appointment.status } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
};

// ---- walk-in visits (021 research R8, MVP v1.16 §9 rule 1) ----------------------------------------

export interface WalkInInput {
  branch_id: string;
  patient_id: string;
  provider_id: string;
  type?: AppointmentType;
  /** 056: a session of this open treatment plan (checked by the caller). */
  treatment_plan_id?: string | null;
}

export interface WalkInResult {
  appointment: AppointmentRow;
  /** `appointment.walk_in_overlap` when the provider already has a booking at this time — a warning, never a refusal. */
  warnings: string[];
}

/**
 * The appointment of a visit started without one, written in the visit's transaction (`db`): today at the current
 * minute in the clinic's time zone, for the provider's slot length at the branch (else 30), source walk-in, type as
 * given (default emergency), no room, In-progress and checked in now. Booking rules (§8 rule 1) are not applied.
 */
export const createWalkInForEncounter = async (db: Db, input: WalkInInput, actor: Actor): Promise<WalkInResult> => {
  const branch = await repo.findBranchWithOrganization(input.branch_id, actor.organization_id, db);
  if (!branch || !worksIn(branch.id)) throw notFound('errors.branch_not_found');
  const now = nowInZone(branch.organization.timezone);
  const schedule = await repo.findProviderSchedule(input.provider_id, input.branch_id, weekdayOf(now.date), db);
  const start = Math.min(now.minutes, LAST_MINUTE_OF_DAY - 1);
  const end = Math.min(start + availability.slotStep(schedule, DEFAULT_DURATION), LAST_MINUTE_OF_DAY);
  const candidate: Interval = { start, end };
  const bookings = await repo.findProviderBookings(input.provider_id, parseDate(now.date), undefined, db);

  // 054 (MVP v1.54 FR-002): a doctor's walk-in visit is an arrival too — its category is fixed in this same transaction.
  const decision = await decideArrival(db, { organization_id: actor.organization_id, appointment: { id: 'new', patient_id: input.patient_id, provider_id: input.provider_id, treatment_plan_id: input.treatment_plan_id }, day: now.date });
  const appointment = await repo.createWithin(db, {
    ...(decision ? decision.stamp : {}),
    treatment_plan_id: input.treatment_plan_id ?? null,
    branch_id: input.branch_id,
    patient_id: input.patient_id,
    provider_id: input.provider_id,
    room_id: null,
    service_id: null,
    appointment_number: await repo.nextAppointmentNumber(actor.organization_id, db),
    date: parseDate(now.date),
    start_time: fromMinutes(start),
    end_time: fromMinutes(end),
    duration: end - start,
    type: input.type ?? WALK_IN_DEFAULT_TYPE,
    priority: 'normal',
    source: 'walk_in',
    status: 'in_progress',
    check_in_time: new Date(),
    // 041 (rule 25): the doctor who started the walk-in visit made the arrival.
    checked_in_by: actor.id,
    created_by: actor.id,
  }, actor.roles?.includes('receptionist') ? actor.id : null);
  if (decision) await decision.record(db as Prisma.TransactionClient, appointment.id);
  return { appointment, warnings: availability.clashes(bookings, candidate) ? ['appointment.walk_in_overlap'] : [] };
};

/**
 * Owner 2026-10-23 (MVP v1.37 §8 rule 23): the desk's walk-in check-in. The patient is here, so nothing about the clock,
 * the clinic's hours, holidays or the doctor's schedule may refuse them: the appointment starts at the clinic's current
 * minute for the doctor's slot length (else 30), source walk-in, and is checked in at once — the payment gate of rule 22
 * decides Checked-in or Awaiting payment. A booking already in that time is only the warning `appointment.walk_in_overlap`.
 * `scope` is the caller's Appointments Update scope: a doctor with *own* checks in only their own walk-ins (another
 * provider → 400 on `provider_id`).
 */
export const walkInCheckIn = async (body: Record<string, unknown>, actor: Actor, scope: Scope, meta: RequestMeta = NO_META) => {
  const provider_id = body.provider_id as string;
  // Own scope is never a 403 (the permission is held): another provider reads as not one of yours.
  if (scope === 'own' && provider_id !== actor.id) throw validationError([{ field: 'provider_id', key: 'errors.provider_not_found' }]);
  const ctx = await loadContext({ branch_id: (body.branch_id as string | undefined) ?? actor.branch_id, patient_id: body.patient_id as string, provider_id }, actor.organization_id);
  const now = nowInZone(ctx.branch.timezone);
  const schedule = await repo.findProviderSchedule(ctx.provider.id, ctx.branch.id, weekdayOf(now.date));
  const start = Math.min(now.minutes, LAST_MINUTE_OF_DAY - 1);
  const end = Math.min(start + availability.slotStep(schedule, DEFAULT_DURATION), LAST_MINUTE_OF_DAY);
  const bookings = await repo.findProviderBookings(ctx.provider.id, parseDate(now.date));
  const overlap = availability.clashes(bookings, { start, end });
  // 049 (MVP v1.47 §8 rule 23, §5 SR5 a): a consultation fee never chosen while the clinic collects first is refused here,
  // before the appointment is made (`setup_required`) — never a walk-in left behind by the check-in that follows.
  await assertWalkInFeeSet({ patient_id: ctx.patient.id, provider_id: ctx.provider.id, actor });
  // 067 (rule 33): already checked in today by another desk - the desk confirms before a second arrival is made.
  const warnings: string[] = overlap ? ['appointment.walk_in_overlap'] : [];
  await assertSecondArrivalConfirmed(ctx.patient.id, ctx.branch.id, now.date, undefined, body.confirm_second_arrival === true, warnings);

  // 056 (MVP v1.56 §8): the desk may say the walk-in is a session of an open treatment plan of the patient.
  const walkInPlan = typeof body.treatment_plan_id === 'string' ? (await assertSessionPlan(body.treatment_plan_id, ctx.patient.id, actor.organization_id)).id : null;
  const created = await repo.createLocked(
    {
      branch_id: ctx.branch.id,
      patient_id: ctx.patient.id,
      provider_id: ctx.provider.id,
      room_id: null,
      service_id: null,
      appointment_number: await repo.nextAppointmentNumber(actor.organization_id),
      date: parseDate(now.date),
      start_time: fromMinutes(start),
      end_time: fromMinutes(end),
      duration: end - start,
      type: (body.type as Prisma.AppointmentUncheckedCreateInput['type']) ?? 'new',
      priority: 'normal',
      source: 'walk_in',
      chief_complaint: typeof body.chief_complaint === 'string' && body.chief_complaint.trim() ? body.chief_complaint.trim() : null,
      treatment_plan_id: walkInPlan,
      created_by: actor.id,
    },
    async () => null,
    undefined,
    actor.roles?.includes('receptionist') ? actor.id : null
  );
  announce('created', created, actor);
  await onboardingService.markFirstAppointment(actor.organization_id);
  const checkedIn = await transition(created.id, 'checked_in', actor, 'all', { confirm_second_arrival: true });
  for (const [action, changes] of [
    ['create', null],
    ['update', { status: { before: 'scheduled', after: checkedIn.status } }],
  ] as const) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: ctx.branch.id,
      user_id: actor.id,
      action,
      entity_type: 'appointment',
      entity_id: created.id,
      description: `${AUDIT_WALK_IN_CHECKIN}:${created.appointment_number}`,
      changes,
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
  }
  return { appointment: checkedIn, warnings };
};

/** After the visit's transaction committed: the walk-in appointment's create is audited and the day's caches cleared. */
export const afterWalkIn = async (walkIn: WalkInResult, actor: Actor, encounterNumber: string, meta: RequestMeta = NO_META) => {
  const { appointment } = walkIn;
  await invalidate(actor.organization_id, appointment.branch_id, appointment.patient_id);
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: appointment.branch_id,
    user_id: actor.id,
    action: 'create',
    entity_type: 'appointment',
    entity_id: appointment.id,
    description: `${AUDIT_WALK_IN}:${encounterNumber}`,
    changes: null,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  // 060 (MVP v1.60 §12 rule 40): a walk-in the doctor starts is an arrival too — the desk hears when the patient owes from before.
  announceArrival({ organization_id: actor.organization_id, branch_id: appointment.branch_id, patient_id: appointment.patient_id, appointment_id: appointment.id, provider_id: appointment.provider_id });
};

/** Spec §8 rule 8: reschedule = cancel the old one + create a new one linked via rescheduled_from. */
export const reschedule = async (id: string, body: Record<string, unknown>, actor: Actor, scope: Scope) => {
  const existing = await getAppointmentForAction(id, actor, scope);
  if (CARE_EPISODE_POLICY_MODE === 'strict' && typeof body.provider_id === 'string' && body.provider_id !== existing.provider_id) {
    throw conflict('errors.care_episode_transfer_required');
  }
  if (!['scheduled', 'confirmed'].includes(existing.status)) throw new AppError(409, 'errors.invalid_transition', undefined, { from: existing.status, to: 'cancelled' });
  // 015 R8: with scope own a doctor may only move their own appointment within their own column.
  if (scope === 'own' && body.provider_id !== undefined && body.provider_id !== actor.id) throw forbidden('errors.forbidden');
  return createAppointment(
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
    },
    actor,
    NO_META,
    {
      rescheduledFrom: existing.id,
      cancelOld: {
        status: 'cancelled',
        cancellation_reason: (body.reason as string | undefined)?.trim() || CANCELLED_FOR_RESCHEDULE,
        cancelled_by: actor.id,
      },
      previous: previousOf(existing),
    }
  );
};

// ---- a doctor's day in one go (046, MVP v1.44 §8 rule 30) ----------------------------------------------------------------

export interface BulkRescheduleInput {
  provider_id: string;
  date: string;
  appointment_ids: string[];
  action: 'move' | 'cancel';
  target_provider_id?: string | null;
  target_date?: string | null;
  reason?: string | null;
  preview?: boolean;
}

export interface BulkRescheduleItem {
  id: string;
  result: 'moved' | 'cancelled' | 'skipped';
  refusal?: string;
  /** The appointment after the move or cancel (not in a preview) — whom to tell. */
  appointment?: { id: string; patient_id: string };
}

const BULK_SELECTABLE: readonly AppointmentStatus[] = ['scheduled', 'confirmed'];
const AUDIT_BULK = 'appointment.bulk_reschedule';

/** The key of a refused move: a booking refusal (rule 1) or a clash, as the single move would answer it. */
const refusalOf = (err: unknown): string | null => {
  if (err instanceof repo.BookingConflict) return err.key;
  if (err instanceof AppError && err.status < 500) {
    const first = Array.isArray(err.details) ? (err.details[0] as { key?: string } | undefined) : undefined;
    return first?.key ?? err.messageKey;
  }
  return null;
};

/**
 * 046 (MVP v1.44 §8 rule 30; §21 Appointment 5 and 13): a doctor's open appointments of one day moved (to another doctor
 * and / or day, same start and length) or cancelled in one go — full scope only. Each is checked, in the order of its time,
 * as a booking of its new slot (rule 1, counting the appointments this run already moved) and never forced; a preview
 * writes nothing. Each move or cancel is its own transaction and audited as the single action would be; a refusal never
 * stops the others. Doctor notices and patient messages are the caller's (`appointment.bulk.ts`).
 */
export const bulkReschedule = async (input: BulkRescheduleInput, actor: Actor, scope: Scope, meta: RequestMeta = NO_META) => {
  if (scope !== 'all') throw forbidden('errors.forbidden');
  const targetProvider = input.target_provider_id ?? input.provider_id;
  const targetDate = input.target_date ?? input.date;
  if (input.action === 'move' && targetProvider === input.provider_id && targetDate === input.date) {
    throw validationError([{ field: 'target_provider_id', key: 'appointment.bulk_same_target' }]);
  }
  const rows = await repo.findManyForBulk(input.appointment_ids, actor.organization_id);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items: BulkRescheduleItem[] = [];
  const open = [];
  for (const id of [...new Set(input.appointment_ids)]) {
    const row = byId.get(id);
    if (!row || row.provider_id !== input.provider_id || isoDate(row.date) !== input.date || !BULK_SELECTABLE.includes(row.status)) {
      items.push({ id, result: 'skipped', refusal: 'appointment.bulk_not_selectable' });
    } else open.push(row);
  }
  open.sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time));

  // The slots this run already gave out (a preview writes none, so its later rows check against these).
  const taken: availability.BookingRow[] = [];
  const touched = new Set<string>();
  for (const [n, row] of open.entries()) {
    const note = `${AUDIT_BULK}:${n + 1}/${open.length}`;
    try {
      if (input.action === 'cancel') {
        if (input.preview) {
          items.push({ id: row.id, result: 'cancelled' });
          continue;
        }
        const reason = (input.reason ?? '').trim();
        const updated = await repo.updateFromStatus(
          row.id, row.status, { status: 'cancelled', cancellation_reason: reason, cancelled_by: actor.id }, null, undefined,
          (tx) => invalidatePendingForAppointment(tx, row.id),
          episodeGuard(row.id, actor),
        );
        await recordBulk(actor, meta, row, note, { status: { before: row.status, after: 'cancelled' }, cancellation_reason: { before: null, after: reason } });
        touched.add(`${row.branch_id}:${row.patient_id}`);
        items.push({ id: row.id, result: 'cancelled', appointment: { id: updated.id, patient_id: updated.patient_id } });
        continue;
      }
      const ctx = await loadContext(
        { branch_id: row.branch_id, patient_id: row.patient_id, provider_id: targetProvider, room_id: row.room_id, service_id: row.service_id },
        actor.organization_id
      );
      const candidate: Interval = { start: toMinutes(row.start_time), end: toMinutes(row.start_time) + row.duration };
      await assertBookable(ctx, targetDate, candidate, row.id);
      if (availability.clashes(taken, candidate)) throw new repo.BookingConflict('errors.provider_double_booked');
      const clash = await conflictKey(ctx, targetDate, candidate, false, row.id);
      if (clash) throw new repo.BookingConflict(clash);
      if (input.preview) {
        taken.push({ start_time: row.start_time, end_time: fromMinutes(candidate.end) });
        items.push({ id: row.id, result: 'moved' });
        continue;
      }
      const updated = await repo.updateLocked(
        row.id,
        row.updated_at,
        { provider_id: targetProvider, date: parseDate(targetDate), ...(targetDate !== input.date ? { ticket_number: null, early_from_date: null } : {}) },
        { provider_id: targetProvider, date: targetDate, room_id: row.room_id },
        (tx) => conflictKey(ctx, targetDate, candidate, false, row.id, tx),
        null,
        episodeGuard(row.id, actor),
      );
      taken.push({ start_time: row.start_time, end_time: fromMinutes(candidate.end) });
      const changes: Record<string, { before: unknown; after: unknown }> = {};
      if (targetProvider !== row.provider_id) changes.provider_id = { before: row.provider_id, after: targetProvider };
      if (targetDate !== input.date) changes.date = { before: input.date, after: targetDate };
      await recordBulk(actor, meta, row, note, changes);
      touched.add(`${row.branch_id}:${row.patient_id}`);
      items.push({ id: row.id, result: 'moved', appointment: { id: updated.id, patient_id: updated.patient_id } });
    } catch (err) {
      const refusal = refusalOf(err);
      if (!refusal) throw err;
      items.push({ id: row.id, result: 'skipped', refusal });
    }
  }
  for (const key of touched) {
    const [branch_id, patient_id] = key.split(':');
    await invalidate(actor.organization_id, branch_id, patient_id);
  }
  return { items, target_provider_id: targetProvider, target_date: targetDate };
};

/** One appointment of a bulk run, audited as the single update would be (who, what changed, `appointment.bulk_reschedule:n/m`). */
const recordBulk = (actor: Actor, meta: RequestMeta, row: { id: string; branch_id: string }, description: string, changes: Record<string, { before: unknown; after: unknown }>) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: row.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'appointment',
    entity_id: row.id,
    description,
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
