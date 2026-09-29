import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as appointmentService from './appointment.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';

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

export const createAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.createAppointment(req.body, actorOf(req), requestMeta(req));
  return createdResponse(res, appointment, 'messages.appointment_created');
};

export const listAppointments = async (req: Request, res: Response) =>
  successResponse(res, await appointmentService.listAppointments(queryOf<appointmentService.ListQuery>(req), actorOf(req), scopeOf(req)));

export const getAppointment = async (req: Request, res: Response) =>
  successResponse(res, await appointmentService.getAppointment(req.params.id as string, actorOf(req), scopeOf(req)));

export const updateAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.updateAppointment(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return successResponse(res, appointment, 'messages.appointment_updated');
};

export const cancelAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.transition(req.params.id as string, 'cancelled', actorOf(req), scopeOf(req), {
    cancellation_reason: req.body.cancellation_reason as string,
  });
  return successResponse(res, appointment, 'messages.appointment_cancelled');
};

const action = (to: 'checked_in' | 'in_progress' | 'completed' | 'no_show', messageKey: string) => async (req: Request, res: Response) => {
  const appointment = await appointmentService.transition(req.params.id as string, to, actorOf(req), scopeOf(req));
  return successResponse(res, appointment, messageKey);
};

export const checkIn = action('checked_in', 'messages.appointment_checked_in');
export const start = action('in_progress', 'messages.appointment_started');
export const complete = action('completed', 'messages.appointment_completed');
export const noShow = action('no_show', 'messages.appointment_no_show');

export const rescheduleAppointment = async (req: Request, res: Response) => {
  const appointment = await appointmentService.reschedule(req.params.id as string, req.body, actorOf(req), scopeOf(req));
  return createdResponse(res, appointment, 'messages.appointment_rescheduled');
};

export const calendar = async (req: Request, res: Response) => {
  const q = queryOf<Partial<appointmentService.CalendarQuery>>(req);
  return successResponse(res, await appointmentService.calendar({ view: q.view ?? 'day', date: q.date as string, branch_id: q.branch_id, provider_id: q.provider_id, room_id: q.room_id, group_by: q.group_by }, actorOf(req), scopeOf(req)));
};

export const slots = async (req: Request, res: Response) =>
  successResponse(res, await appointmentService.availableSlots(queryOf<appointmentService.SlotsQuery>(req), actorOf(req)));

export const nextAvailable = async (req: Request, res: Response) =>
  successResponse(res, await appointmentService.nextAvailable(queryOf<appointmentService.NextAvailableQuery>(req), actorOf(req)));
