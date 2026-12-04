import {
  registerAppointmentListener,
  registerBulkAppointmentListener,
  type AppointmentEvent,
  type AppointmentEventKind,
  type BulkAppointmentEvent,
} from '../../shared/appointment-events';
import { registerMessageFailureListener, type MessageFailureEvent } from '../../shared/message-events';
import * as notificationService from './notification.service';
import { APPOINTMENT_KEYS, BULK_KEYS, MESSAGE_FAILED_KEYS, appointmentUrl, patientMessagesUrl } from './notification.constants';

/**
 * 023 US7 (MVP v1.18 §13 rule 23 (a) and (b), research R6/R11): the notifications created when something happens
 * elsewhere, through the `shared/` seams — so neither the appointment module nor the message module imports this one,
 * and this one imports neither of them (research R1). Registered by the side-effect import in `notification.routes.ts`
 * (the app, hence also the process that runs the send worker). Both seams log and swallow a listener's error.
 */

/** One notification an appointment event gives: to whom, worded as which change, about which day and time. */
export interface AppointmentNotice {
  user_id: string;
  kind: AppointmentEventKind;
  date: string;
  time: string;
  action_url: string;
}

/**
 * Who hears of an appointment event, and as what (rule 23 (a)): its provider — never the user who made the change
 * (a doctor moving their own appointment hears nothing). An appointment moved to another provider (a reschedule or a PUT
 * that changes the provider) is a new appointment for the new provider and a cancelled one for the old provider, on the
 * day and time it had — linked to the old appointment when the reschedule left one (the cancelled original), else to
 * the day only (the appointment itself is no longer theirs to open).
 */
export const noticesFor = (event: AppointmentEvent): AppointmentNotice[] => {
  const current = { date: event.date, time: event.start_time, action_url: appointmentUrl(event.date, event.id) };
  const previous = event.previous;
  const notices: AppointmentNotice[] =
    (event.kind === 'rescheduled' || event.kind === 'updated') && previous && previous.provider_id !== event.provider_id
      ? [
          { user_id: event.provider_id, kind: 'created', ...current },
          {
            user_id: previous.provider_id,
            kind: 'cancelled',
            date: previous.date,
            time: previous.start_time,
            action_url: appointmentUrl(previous.date, previous.id !== event.id ? previous.id : undefined),
          },
        ]
      : [{ user_id: event.provider_id, kind: event.kind, ...current }];
  return notices.filter((notice) => notice.user_id !== event.actor_id);
};

/** Rule 23 (a): an appointment booked, moved or cancelled by someone else → type `appointment`, to the provider. */
export const onAppointmentEvent = async (event: AppointmentEvent): Promise<void> => {
  if (event.unpaid_admission_reason) {
    const [managers, user, patient] = await Promise.all([
      notificationService.admissionReviewers(event.organization_id, event.branch_id),
      notificationService.userNames(event.actor_id), notificationService.patientNames(event.patient_id),
    ]);
    if (user && patient) await notificationService.createForUsers(
      [...new Set([...managers.map((m) => m.id), event.provider_id])],
      {
        organization_id: event.organization_id, type: 'alert',
        title_key: 'notification.unpaid_admission.title', body_key: 'notification.unpaid_admission.body',
        params: { user, patient, reason: event.unpaid_admission_reason, date: event.date, time: event.start_time },
        action_url: appointmentUrl(event.date, event.id),
        event_key: `unpaid-admission:${event.admission_event_id ?? event.id}`,
      },
    );
    return;
  }
  const notices = noticesFor(event);
  if (notices.length === 0) return;
  const [user, patient] = await Promise.all([notificationService.userNames(event.actor_id), notificationService.patientNames(event.patient_id)]);
  if (!user || !patient) return;
  for (const notice of notices) {
    await notificationService.create(notice.user_id, {
      organization_id: event.organization_id,
      type: 'appointment',
      ...APPOINTMENT_KEYS[notice.kind],
      params: { user, patient, date: notice.date, time: notice.time },
      action_url: notice.action_url,
    });
  }
};

/**
 * 046 (MVP v1.44 §8 rule 30): a doctor's day moved or cancelled in one go — one notice to the doctor whose day it was and,
 * for a move to another doctor, one to that doctor; never to the user who made it.
 */
export const onBulkAppointmentEvent = async (event: BulkAppointmentEvent): Promise<void> => {
  const user = await notificationService.userNames(event.actor_id);
  if (!user) return;
  const notices: { user_id: string; keys: { title_key: string; body_key: string }; date: string }[] =
    event.action === 'cancel'
      ? [{ user_id: event.from_provider_id, keys: BULK_KEYS.cancelled, date: event.date }]
      : [
          { user_id: event.from_provider_id, keys: BULK_KEYS.moved, date: event.date },
          ...(event.to_provider_id !== event.from_provider_id ? [{ user_id: event.to_provider_id, keys: BULK_KEYS.received, date: event.target_date }] : []),
        ];
  for (const notice of notices.filter((n) => n.user_id !== event.actor_id)) {
    await notificationService.create(notice.user_id, {
      organization_id: event.organization_id,
      type: 'appointment',
      ...notice.keys,
      params: { user, count: event.count, date: notice.date },
      action_url: appointmentUrl(notice.date),
    });
  }
};

/**
 * Rule 23 (b): a manual message that finally failed → type `alert`, to its sender, linked to the patient's *Messages*
 * tab. One per message (`event_key`), however often the failure is reported.
 */
export const onMessageFailure = async (event: MessageFailureEvent): Promise<void> => {
  await notificationService.create(event.sent_by, {
    organization_id: event.organization_id,
    type: 'alert',
    ...MESSAGE_FAILED_KEYS,
    params: { patient: { name: event.patient.name, name_ar: event.patient.name_ar }, channel: event.channel },
    action_url: patientMessagesUrl(event.patient_id),
    event_key: `message-failed:${event.message_id}`,
  });
};

registerAppointmentListener(onAppointmentEvent);
registerBulkAppointmentListener(onBulkAppointmentEvent);
registerMessageFailureListener(onMessageFailure);
