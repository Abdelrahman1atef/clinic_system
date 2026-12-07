import { forbidden } from '../../shared/errors';
import { conflict } from '../../shared/errors';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { logger } from '../../config/logger';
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
  if (CARE_EPISODE_POLICY_MODE === 'strict' && body.action === 'move' && body.target_provider_id && body.target_provider_id !== body.provider_id) {
    throw conflict('errors.care_episode_transfer_required');
  }
  const preview = body.preview === true;
  const notify = body.notify === true && !preview;
  if (notify) {
    // Telling the patients is a manual message of the desk's: it needs Messages Send as well.
    const grants = (await permissionService.effectivePermissions(actor.id)) ?? [];
    if (!grants.some((g) => g.resource === 'messages' && g.action === 'send')) throw forbidden('errors.forbidden');
  }

  const run = await appointmentService.bulkReschedule(body, actor, scope, meta);
  const changed = run.items.filter((i) => i.result === 'moved' || i.result === 'cancelled').length;
  // The doctors hear of the run first: the moves are committed whatever happens to the messages below.
  if (!preview && changed > 0) {
    await emitBulkAppointmentEvent({
      action: body.action,
      organization_id: actor.organization_id,
      actor_id: actor.id,
      from_provider_id: body.provider_id,
      to_provider_id: run.target_provider_id,
      date: body.date,
      target_date: run.target_date,
      count: changed,
    });
  }
  let messagesSent = 0;
  let messagesNotSent = 0;
  const items = [];
  for (const item of run.items) {
    let message: 'sent' | 'not_sent' | undefined;
    if (notify && item.appointment) {
      let sent = false;
      try {
        sent = await messageService.sendFirstAvailable(
          {
            patient_id: item.appointment.patient_id,
            template_type: body.action === 'move' ? 'appointment_confirmation' : 'general',
            custom_message: body.action === 'cancel' ? (body.message ?? '').trim() : null,
            related: { type: 'appointment', id: item.appointment.id },
          },
          actor,
          meta
        );
      } catch (err) {
        // One patient's message never undoes the run or stops the others — counted as not sent.
        logger.warn('Bulk reschedule message failed', { appointment_id: item.id, error: (err as Error).message });
      }
      message = sent ? 'sent' : 'not_sent';
      if (sent) messagesSent += 1;
      else messagesNotSent += 1;
    }
    items.push({ id: item.id, result: item.result, ...(item.refusal ? { refusal: item.refusal } : {}), ...(message ? { message } : {}) });
  }

  const moved = items.filter((i) => i.result === 'moved').length;
  const cancelled = items.filter((i) => i.result === 'cancelled').length;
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
