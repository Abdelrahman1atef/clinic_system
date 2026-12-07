import { clientIp, userAgent } from '../../shared/request-meta';
import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as appointmentService from './appointment.service';
import { todayBoard, todayStats, type TodayQuery } from './appointment.today';
import { callsFeed, displayCallsFeed, type CallsQuery } from './appointment.calls';
import { currentDisplay } from '../waiting-display/waiting-display.auth';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import * as permissionService from '../permission/permission.service';
import { runBulkReschedule, type BulkRescheduleBody } from './appointment.bulk';

const actorOf = (req: Request): appointmentService.Actor => {
  const { id, organization_id, branch_id, roles } = currentUser(req);
  return { id, organization_id, branch_id, roles };
};

/** Spec §20 qualifier (a): the gate resolved `own` for doctors/assistants. */
const scopeOf = (req: Request): appointmentService.Scope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

const requestMeta = (req: Request): appointmentService.RequestMeta => {
  return { ip_address: clientIp(req), user_agent: userAgent(req) };
};

const queryOf = <T>(req: Request) => matchedData(req, { locations: ['query'] }) as T;

/** MVP v1.16 §8 rule 14: an appointment's visit is shown to callers who may read encounters, and left out otherwise. */
const presenterOf = async (req: Request) => {
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const viewer: appointmentService.Viewer = { encounters: held.some((p) => p.resource === 'encounters' && p.action === 'read') };
  return <T extends { encounter?: unknown }>(appointment: T) => appointmentService.present(appointment, viewer);
};

export const createAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.createAppointment(req.body, actorOf(req), requestMeta(req));
  return createdResponse(res, (await presenterOf(req))(appointment), 'messages.appointment_created');
};

export const listAppointments = async (req: Request, res: Response) => {
  const result = await appointmentService.listAppointments(queryOf<appointmentService.ListQuery>(req), actorOf(req), scopeOf(req));
  const show = await presenterOf(req);
  return successResponse(res, { ...result, items: result.items.map(show) });
};

export const getAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.getAppointment(req.params.id as string, actorOf(req), scopeOf(req));
  return successResponse(res, (await presenterOf(req))(appointment));
};

export const updateAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.updateAppointment(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, (await presenterOf(req))(appointment), 'messages.appointment_updated');
};

export const cancelAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.transition(req.params.id as string, 'cancelled', actorOf(req), scopeOf(req), {
    cancellation_reason: req.body.cancellation_reason as string,
  });
  return successResponse(res, (await presenterOf(req))(appointment), 'messages.appointment_cancelled');
};

const action = (to: 'in_progress' | 'completed' | 'no_show', messageKey: string) => async (req: Request, res: Response) => {
  // 046 (MVP v1.44 §8 rule 29): `{ early: true }` — the desk confirmed a no-show before the appointment's time.
  // CLN-13 (D9): `{ reason }` - why an Owner or Admin completes an appointment that has no visit.
  const appointment = await appointmentService.transition(req.params.id as string, to, actorOf(req), scopeOf(req), {
    early: req.body?.early === true,
    ...(to === 'completed' && typeof req.body?.reason === 'string' ? { complete_reason: req.body.reason } : {}),
  });
  return successResponse(res, (await presenterOf(req))(appointment), messageKey);
};

// 039 (MVP v1.35 §8 rule 22): the answer says whether the patient went to the waiting room or waits at the desk to pay.
export const checkIn = async (req: Request, res: Response) => {
  // 046 (MVP v1.44 §8 rule 28): `{ early: true }` — the desk confirmed an arrival on another day (moved to today).
  const warnings: string[] = [];
  const appointment = await appointmentService.transition(req.params.id as string, 'checked_in', actorOf(req), scopeOf(req), { early: req.body?.early === true, confirm_second_arrival: req.body?.confirm_second_arrival === true, warnings });
  const messageKey = appointment.status === 'awaiting_payment' ? 'messages.appointment_awaiting_payment' : 'messages.appointment_checked_in';
  return successResponse(res, { ...(await presenterOf(req))(appointment), warnings }, messageKey);
};

/** 046 (MVP v1.44 §8 rule 30): a doctor's day moved or cancelled in one go (a preview first). */
export const bulkReschedule = async (req: Request, res: Response) => {
  const result = await runBulkReschedule(matchedData(req, { locations: ['body'] }) as BulkRescheduleBody, actorOf(req), scopeOf(req), requestMeta(req));
  // Each refusal named in the reader's language (the keys are the single move's — booking rules, clashes).
  const items = result.items.map((item) => (item.refusal ? { ...item, refusal_message: req.t(item.refusal) } : item));
  return successResponse(res, { ...result, items }, result.preview ? 'messages.appointments_bulk_preview' : 'messages.appointments_bulk_done');
};

/** 046 (MVP v1.44 §8 rule 29): *Undo no-show*. */
export const undoNoShow = async (req: Request, res: Response) => {
  const { appointment, warnings } = await appointmentService.undoNoShow(req.params.id as string, actorOf(req), scopeOf(req));
  return successResponse(res, { ...(await presenterOf(req))(appointment), warnings }, 'messages.appointment_no_show_undone');
};

// Owner 2026-10-23 (MVP v1.37 §8 rule 23): the walk-in check-in — booked at the clinic's current minute and checked in at once.
export const walkInCheckIn = async (req: Request, res: Response) => {
  const { appointment, warnings } = await appointmentService.walkInCheckIn(matchedData(req, { locations: ['body'] }), actorOf(req), scopeOf(req), requestMeta(req));
  const messageKey = appointment.status === 'awaiting_payment' ? 'messages.appointment_awaiting_payment' : 'messages.appointment_checked_in';
  return createdResponse(res, { ...(await presenterOf(req))(appointment), warnings }, messageKey);
};

/** 041 (MVP v1.40 §8 rule 26): *Call patient* on a waiting patient. */
export const callPatient = async (req: Request, res: Response) => {
  const appointment = await appointmentService.callPatient(req.params.id as string, actorOf(req), scopeOf(req));
  return successResponse(res, (await presenterOf(req))(appointment), 'messages.patient_called');
};

export const admitUnpaid = async (req: Request, res: Response) => {
  const appointment = await appointmentService.admitUnpaid(req.params.id as string, req.body.reason as string, actorOf(req), scopeOf(req));
  return successResponse(res, (await presenterOf(req))(appointment), 'messages.appointment_admitted_unpaid');
};
export const start = action('in_progress', 'messages.appointment_started');
export const complete = action('completed', 'messages.appointment_completed');
export const noShow = action('no_show', 'messages.appointment_no_show');

export const rescheduleAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.reschedule(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return createdResponse(res, (await presenterOf(req))(appointment), 'messages.appointment_rescheduled');
};

export const calendar = async (req: Request, res: Response) => {
  const q = queryOf<Partial<appointmentService.CalendarQuery>>(req);
  const data = await appointmentService.calendar({ view: q.view ?? 'day', date: q.date as string, branch_id: q.branch_id, provider_id: q.provider_id, room_id: q.room_id, group_by: q.group_by }, actorOf(req), scopeOf(req));
  const show = await presenterOf(req);
  return successResponse(res, { ...data, groups: data.groups.map((g) => ({ ...g, items: g.items.map(show) })) });
};

export const slots = async (req: Request, res: Response) =>
  successResponse(res, await appointmentService.availableSlots(queryOf<appointmentService.SlotsQuery>(req), actorOf(req)));

export const nextAvailable = async (req: Request, res: Response) =>
  successResponse(res, await appointmentService.nextAvailable(queryOf<appointmentService.NextAvailableQuery>(req), actorOf(req)));

/** 021 research R10 — the Today board (MVP v1.16 §8 rule 18). */
/** 041 (MVP v1.40 §8 rule 26): the calls feed — the waiting-hall screen and the boards' chime. */
export const calls = async (req: Request, res: Response) => successResponse(res, await callsFeed(queryOf<CallsQuery>(req), actorOf(req), scopeOf(req)));

/** 044 (MVP v1.42 §8 rule 26; audit TEN-01): the same feed for a hall screen's display link. */
export const displayCalls = async (req: Request, res: Response) => successResponse(res, await displayCallsFeed(currentDisplay(req)));

export const today = async (req: Request, res: Response) =>
  successResponse(res, await todayBoard(queryOf<TodayQuery>(req), actorOf(req), scopeOf(req)));

/** 021 research R37 — the dashboard's statistics over the same appointments as the board (MVP v1.16 §8 rule 19). */
export const todayStatistics = async (req: Request, res: Response) =>
  successResponse(res, await todayStats(queryOf<TodayQuery>(req), actorOf(req), scopeOf(req)));
