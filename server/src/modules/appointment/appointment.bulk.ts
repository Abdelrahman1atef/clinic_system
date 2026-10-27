import { forbidden } from '../../shared/errors';
import { emitBulkAppointmentEvent } from '../../shared/appointment-events';
import * as appointmentService from './appointment.service';
import * as messageService from '../message/message.service';
import * as permissionService from '../permission/permission.service';

/**
 * 046 (MVP v1.44 §8 rule 30; audit 2026-10-25 CLN-14): the bulk reschedule of a doctor's day — the appointment service moves
 * or cancels; this file tells the people concerned: each patient one message (the clinic's default *appointment
 * confirmation* for a moved appointment, the *general* template with the desk's text for a cancelled one) when asked, and
 * each doctor one notice for the run. It sits apart from the appointment service so that neither the appointment nor the
 * message module imports the other.
 */

export interface BulkRescheduleBody extends appointmentService.BulkRescheduleInput {
  notify?: boolean;
  message?: string | null;
}

type Actor = appointmentService.Actor;
type Scope = appointmentService.Scope;
type RequestMeta = appointmentService.RequestMeta;

export const runBulkReschedule = async (body: BulkRescheduleBody, actor: Actor, scope: Scope, meta: RequestMeta) => {
  const preview = body.preview === true;
  const notify = body.notify === true && !preview;
  if (notify) {
    // Telling the patients is a manual message of the desk's: it needs Messages Send as well.
    const grants = (await permissionService.effectivePermissions(actor.id)) ?? [];
    if (!grants.some((g) => g.resource === 'messages' && g.action === 'send')) throw forbidden('errors.forbidden');
  }

  const run = await appointmentService.bulkReschedule(body, actor, scope, meta);
  let messagesSent = 0;
  let messagesNotSent = 0;
  const items = [];
  for (const item of run.items) {
    let message: 'sent' | 'not_sent' | undefined;
    if (notify && item.appointment) {
      const sent = await messageService.sendFirstAvailable(
        {
          patient_id: item.appointment.patient_id,
          template_type: body.action === 'move' ? 'appointment_confirmation' : 'general',
          custom_message: body.action === 'cancel' ? (body.message ?? '').trim() : null,
          related: { type: 'appointment', id: item.appointment.id },
        },
        actor,
        meta
      );
      message = sent ? 'sent' : 'not_sent';
      if (sent) messagesSent += 1;
      else messagesNotSent += 1;
    }
    items.push({ id: item.id, result: item.result, ...(item.refusal ? { refusal: item.refusal } : {}), ...(message ? { message } : {}) });
  }

  const moved = items.filter((i) => i.result === 'moved').length;
  const cancelled = items.filter((i) => i.result === 'cancelled').length;
  if (!preview && moved + cancelled > 0) {
    await emitBulkAppointmentEvent({
      action: body.action,
      organization_id: actor.organization_id,
      actor_id: actor.id,
      from_provider_id: body.provider_id,
      to_provider_id: run.target_provider_id,
      date: body.date,
      target_date: run.target_date,
      count: moved + cancelled,
    });
  }
  return {
    preview,
    items,
    moved,
    cancelled,
    skipped: items.filter((i) => i.result === 'skipped').length,
    messages_sent: messagesSent,
    messages_not_sent: messagesNotSent,
  };
};
