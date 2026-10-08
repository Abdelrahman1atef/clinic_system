import type * as templatesApi from '../../../api/message-templates';
import type * as messagesApi from '../../../api/messages';
import { BODY_LIMITS, render, type MessageChannelName, type MessageLanguage } from '../../../components/messages/placeholders';
import { CHANNELS } from '../../../components/messages/channels';
import { receptionistUser } from '../../mocks/api';

/** 023 Phase 4: shared data for the send dialog, consent card, history and entry-point tests. */

export const template = (over: Partial<templatesApi.MessageTemplate> = {}): templatesApi.MessageTemplate => ({
  id: 't1', name: 'Template', type: 'general', channel: 'whatsapp', language: 'en', subject: null, body: 'Hello', variables: [], whatsapp_template_name: null,
  is_default: true, is_active: true, created_at: '2026-10-08T07:00:00.000Z', updated_at: '2026-10-08T07:00:00.000Z', ...over,
});

const REMINDER_AR = 'تذكير: {{patient_first_name}}، لديك موعد يوم {{appointment_date}} الساعة {{appointment_time}}.';
const REMINDER_EN = 'Reminder: {{patient_first_name}}, you have an appointment on {{appointment_date}} at {{appointment_time}}.';

/** The seeded set in miniature: reminders on WhatsApp and SMS in both languages, a payment reminder, general messages with `{{custom_message}}`. */
export const TEMPLATES: templatesApi.MessageTemplate[] = [
  template({ id: 'rem-wa-ar', name: 'تذكير بالموعد — واتساب', type: 'appointment_reminder', channel: 'whatsapp', language: 'ar', body: REMINDER_AR }),
  template({ id: 'rem-wa-en', name: 'Appointment reminder — WhatsApp', type: 'appointment_reminder', channel: 'whatsapp', language: 'en', body: REMINDER_EN }),
  template({ id: 'rem-sms-ar', name: 'تذكير بالموعد — رسالة نصية', type: 'appointment_reminder', channel: 'sms', language: 'ar', body: REMINDER_AR }),
  template({ id: 'rem-sms-en', name: 'Appointment reminder — SMS', type: 'appointment_reminder', channel: 'sms', language: 'en', body: REMINDER_EN }),
  template({ id: 'pay-wa-en', name: 'Payment reminder — WhatsApp', type: 'payment_reminder', channel: 'whatsapp', language: 'en', body: 'Hello {{patient_first_name}}, {{invoice_amount}} is due.' }),
  template({ id: 'fu-wa-en', name: 'Follow-up visit — WhatsApp', type: 'follow_up', channel: 'whatsapp', language: 'en', body: 'Hello {{patient_first_name}}, it is time for your follow-up with {{doctor_name}}.' }),
  template({ id: 'gen-wa-en', name: 'General message — WhatsApp', type: 'general', channel: 'whatsapp', language: 'en', body: 'Hello {{patient_first_name}},\n{{custom_message}}' }),
  template({ id: 'gen-wa-ar', name: 'رسالة عامة — واتساب', type: 'general', channel: 'whatsapp', language: 'ar', body: 'مرحباً {{patient_first_name}}،\n{{custom_message}}' }),
  template({ id: 'gen-email-en', name: 'General message — E-mail', type: 'general', channel: 'email', language: 'en', subject: 'A message from {{clinic_name}}', body: 'Dear {{patient_name}},\n{{custom_message}}' }),
];

export const channelState = (over: Partial<messagesApi.ChannelState> = {}): messagesApi.ChannelState => ({
  recipient: '+966500000001', recipient_valid: true, consent: true, available: true, ...over,
});

export type Channels = Record<MessageChannelName, messagesApi.ChannelState>;

export const channelsOf = (over: Partial<Channels> = {}): Channels => ({
  whatsapp: channelState(), sms: channelState(), email: channelState({ recipient: 'sara@example.com' }), ...over,
});

/** What the server fills: the patient, the clinic, the next appointment; an amount only for a related invoice; the sender's text when given. */
const VALUES: Record<string, string> = {
  patient_first_name: 'Sara', patient_name: 'Sara Ali', clinic_name: 'Smile Clinic', appointment_date: 'Thursday, 1 March 2099', appointment_time: '9:00 AM', doctor_name: 'Dr. Dina Doctor',
};

/** A stand-in for `POST /messages/preview` that renders like the server (the client mirror of the placeholder rules). */
export const fakePreview =
  ({ channels = channelsOf(), language = 'en' as MessageLanguage, patientActive = true }: { channels?: Channels; language?: MessageLanguage; patientActive?: boolean } = {}) =>
  async (input: messagesApi.ComposeInput): Promise<messagesApi.MessagePreview> => {
    const tpl = TEMPLATES.find((t) => t.id === input.template_id) ?? null;
    const values = {
      ...VALUES,
      ...(input.related?.type === 'invoice' ? { invoice_amount: '23.00 SAR' } : {}),
      ...(input.custom_message?.trim() ? { custom_message: input.custom_message.trim() } : {}),
    };
    const email = input.channel === 'email';
    const subject = email ? render((tpl ? tpl.subject : input.subject) ?? '', values) : null;
    const body = render(tpl ? tpl.body : (input.body ?? ''), values);
    const unfilled = [...new Set([...(subject?.unfilled ?? []), ...body.unfilled])];
    const ch = channels[input.channel];
    return {
      channel: input.channel,
      recipient: ch.recipient,
      recipient_valid: ch.recipient_valid,
      consent: Object.fromEntries(CHANNELS.map((c) => [c, channels[c].consent])) as Record<MessageChannelName, boolean>,
      subject: subject ? subject.text : null,
      body: body.text,
      unfilled,
      length: body.text.length,
      limit: BODY_LIMITS[input.channel],
      language: tpl ? tpl.language : language,
      template_type: tpl ? tpl.type : 'general',
      template: tpl ? { id: tpl.id, name: tpl.name, type: tpl.type, language: tpl.language } : null,
      patient_active: patientActive,
      channels,
    };
  };

export const messageRow = (over: Partial<messagesApi.Message> = {}): messagesApi.Message => ({
  id: 'm1', patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' }, channel: 'whatsapp', recipient: '+966500000001',
  subject: null, body: 'Reminder: Sara, you have an appointment on Thursday, 1 March 2099 at 9:00 AM.', body_withheld: false, status: 'sent',
  template: { id: 'rem-wa-en', name: 'Appointment reminder — WhatsApp' }, template_type: 'appointment_reminder', trigger: null, automatic: false,
  sent_by: { id: 'u3', name: 'Rana Reception', name_ar: 'رنا' }, attempts: 1, error_message: null, related: null, resend_of_id: null, campaign: null,
  sent_at: '2026-10-08T07:01:00.000Z', delivered_at: null, read_at: null, failed_at: null, created_at: '2026-10-08T07:00:00.000Z', ...over,
});

/** The front desk with the 023 grants: reads and sends messages, records preferences (MVP v1.18 §20). */
export const frontDesk = {
  ...receptionistUser,
  permissions: [...receptionistUser.permissions, 'patients:update', 'messages:read', 'messages:send', 'invoices:read', 'appointments:update'],
};
frontDesk.scopes = Object.fromEntries(frontDesk.permissions.map((p) => [p, 'all']));

/** Patients Read only, no messages (an assistant-like reader). */
export const readerOnly = { ...receptionistUser, permissions: ['branches:read', 'patients:read', 'appointments:read', 'follow_ups:read', 'invoices:read'] };
readerOnly.scopes = Object.fromEntries(readerOnly.permissions.map((p) => [p, 'all']));
