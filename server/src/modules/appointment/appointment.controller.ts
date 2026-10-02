import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as appointmentService from './appointment.service';
import { todayBoard, todayStats, type TodayQuery } from './appointment.today';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import * as permissionService from '../permission/permission.service';

const actorOf = (req: Request): appointmentService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/** Spec §20 qualifier (a): the gate resolved `own` for doctors/assistants. */
const scopeOf = (req: Request): appointmentService.Scope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

const requestMeta = (req: Request): appointmentService.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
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

const action = (to: 'checked_in' | 'in_progress' | 'completed' | 'no_show', messageKey: string) => async (req: Request, res: Response) => {
  const appointment = await appointmentService.transition(req.params.id as string, to, actorOf(req), scopeOf(req));
  return successResponse(res, (await presenterOf(req))(appointment), messageKey);
};

export const checkIn = action('checked_in', 'messages.appointment_checked_in');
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
export const today = async (req: Request, res: Response) =>
  successResponse(res, await todayBoard(queryOf<TodayQuery>(req), actorOf(req), scopeOf(req)));

/** 021 research R37 — the dashboard's statistics over the same appointments as the board (MVP v1.16 §8 rule 19). */
export const todayStatistics = async (req: Request, res: Response) =>
  successResponse(res, await todayStats(queryOf<TodayQuery>(req), actorOf(req), scopeOf(req)));
