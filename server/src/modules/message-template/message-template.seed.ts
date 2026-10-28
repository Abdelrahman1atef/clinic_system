/**
 * 023 research R9 (MVP v1.18 §13 rule 10, data-model.md *Seeds*): the templates every organisation starts with, in
 * Arabic and English — the confirmation, the reminder and the follow-up on WhatsApp and SMS, the payment reminder on
 * WhatsApp, SMS and e-mail (the invoice-issued trigger's default order is WhatsApp then e-mail), and a *general*
 * template with `{{custom_message}}` on every channel, and (024) a *marketing* template with `{{custom_message}}` on every
 * channel for campaigns. Each is the default of its type, channel and language.
 *
 * `seed_key` is `<type>.<channel>.<language>`. Seeding is insert-only per organisation (`seedOrganization` in the
 * communication module): a template the clinic edited, deactivated or replaced as the default is never touched again.
 * Every body uses only the placeholders its type allows (checked by tests/communication/seed.test.ts).
 */
import type { MessageChannel, MessageTemplateType } from '@prisma/client';

export interface TemplateSeed {
  seed_key: string;
  type: MessageTemplateType;
  channel: MessageChannel;
  language: 'ar' | 'en';
  name: string;
  subject: string | null;
  body: string;
}

interface Wording {
  name: string;
  subject?: string;
  body: string;
}

type Texts = Record<'ar' | 'en', Wording>;

const CHANNEL_NAMES: Record<MessageChannel, Record<'ar' | 'en', string>> = {
  whatsapp: { en: 'WhatsApp', ar: 'واتساب' },
  sms: { en: 'SMS', ar: 'رسالة نصية' },
  email: { en: 'E-mail', ar: 'بريد إلكتروني' },
};

const CONFIRMATION: Texts = {
  en: {
    name: 'Appointment confirmation',
    body: 'Hello {{patient_first_name}}, your appointment at {{clinic_name}} with {{doctor_name}} is confirmed for {{appointment_date}} at {{appointment_time}}. To change it, please call us on {{branch_phone}}.',
  },
  ar: {
    name: 'تأكيد الموعد',
    body: 'مرحباً {{patient_first_name}}، تم تأكيد موعدك في {{clinic_name}} مع {{doctor_name}} يوم {{appointment_date}} الساعة {{appointment_time}}. لتغيير الموعد يرجى الاتصال بنا على {{branch_phone}}.',
  },
};

const REMINDER: Texts = {
  en: {
    name: 'Appointment reminder',
    body: 'Reminder: {{patient_first_name}}, you have an appointment at {{clinic_name}} with {{doctor_name}} on {{appointment_date}} at {{appointment_time}}. If you cannot come, please call us on {{branch_phone}}.',
  },
  ar: {
    name: 'تذكير بالموعد',
    body: 'تذكير: {{patient_first_name}}، لديك موعد في {{clinic_name}} مع {{doctor_name}} يوم {{appointment_date}} الساعة {{appointment_time}}. إذا تعذّر حضورك يرجى الاتصال بنا على {{branch_phone}}.',
  },
};

const FOLLOW_UP: Texts = {
  en: {
    name: 'Follow-up visit',
    body: 'Hello {{patient_first_name}}, it is time for your follow-up visit with {{doctor_name}} ({{follow_up_date}}). Please call {{clinic_name}} on {{branch_phone}} to book it.',
  },
  ar: {
    name: 'زيارة المتابعة',
    body: 'مرحباً {{patient_first_name}}، حان موعد زيارة المتابعة مع {{doctor_name}} ({{follow_up_date}}). يرجى الاتصال بـ{{clinic_name}} على {{branch_phone}} لحجز موعدك.',
  },
};

const PAYMENT: Texts = {
  en: {
    name: 'Payment reminder',
    subject: 'Payment reminder from {{clinic_name}}',
    body: 'Hello {{patient_first_name}}, this is a reminder from {{clinic_name}} that {{invoice_amount}} is due. Your outstanding balance is {{outstanding_balance}}. For any questions, please call us on {{branch_phone}}.',
  },
  ar: {
    name: 'تذكير بالدفع',
    subject: 'تذكير بالدفع من {{clinic_name}}',
    body: 'مرحباً {{patient_first_name}}، نذكّرك من {{clinic_name}} بمبلغ مستحق قدره {{invoice_amount}}. رصيدك المستحق الإجمالي {{outstanding_balance}}. للاستفسار يرجى الاتصال بنا على {{branch_phone}}.',
  },
};

const GENERAL: Texts = {
  en: {
    name: 'General message',
    subject: 'A message from {{clinic_name}}',
    body: 'Hello {{patient_first_name}},\n{{custom_message}}\n{{clinic_name}} — {{branch_phone}}',
  },
  ar: {
    name: 'رسالة عامة',
    subject: 'رسالة من {{clinic_name}}',
    body: 'مرحباً {{patient_first_name}}،\n{{custom_message}}\n{{clinic_name}} — {{branch_phone}}',
  },
};

/**
 * 024 (MVP v1.19 §14 rule 13): the default campaign text — the clinic's offer goes into `{{custom_message}}`. The
 * opt-out line (rule 16) is not part of the template: every campaign message gets it appended in its own language and
 * channel.
 */
const MARKETING: Texts = {
  en: {
    name: 'Marketing message',
    subject: '{{clinic_name}}',
    body: 'Hello {{patient_first_name}}, news from {{clinic_name}}:\n{{custom_message}}',
  },
  ar: {
    name: 'رسالة تسويقية',
    subject: '{{clinic_name}}',
    body: 'مرحباً {{patient_first_name}}، إليك جديد {{clinic_name}}:\n{{custom_message}}',
  },
};

/**
 * 053 phase 1b (MVP v1.51 §28 RX17): an issued prescription sent as text — its number, the drug lines on one line (joined by
 * " ؛ "; a WhatsApp template parameter holds no line break), the verification code and the prescriber. No attachment or link.
 * On WhatsApp outside the 24-hour window the clinic needs Meta to approve the template first (owner item, docs/todo-later.md).
 */
const PRESCRIPTION: Texts = {
  en: {
    name: 'Prescription',
    subject: 'Your prescription {{prescription_number}} — {{clinic_name}}',
    body: 'Hello {{patient_first_name}}, your prescription {{prescription_number}} from {{doctor_name}} at {{clinic_name}}: {{prescription_lines}}. Verification code: {{verify_code}}.',
  },
  ar: {
    name: 'الوصفة الطبية',
    subject: 'وصفتك الطبية {{prescription_number}} — {{clinic_name}}',
    body: 'مرحباً {{patient_first_name}}، وصفتك الطبية {{prescription_number}} من {{doctor_name}} في {{clinic_name}}: {{prescription_lines}}. رمز التحقق: {{verify_code}}.',
  },
};

/** An e-mail opens with the full name and closes with the clinic; the WhatsApp and SMS texts are the short wording. */
const EMAIL_BODY: Record<'ar' | 'en', (body: string) => string> = {
  en: (body) => `${body.replace('Hello {{patient_first_name}},', 'Dear {{patient_name}},')}\n\nKind regards,\n{{clinic_name}}`,
  ar: (body) => `${body.replace('مرحباً {{patient_first_name}}،', 'عزيزنا {{patient_name}}،')}\n\nمع أطيب التحيات،\n{{clinic_name}}`,
};

const SETS: { type: MessageTemplateType; channels: MessageChannel[]; texts: Texts }[] = [
  { type: 'appointment_confirmation', channels: ['whatsapp', 'sms'], texts: CONFIRMATION },
  { type: 'appointment_reminder', channels: ['whatsapp', 'sms'], texts: REMINDER },
  { type: 'follow_up', channels: ['whatsapp', 'sms'], texts: FOLLOW_UP },
  { type: 'payment_reminder', channels: ['whatsapp', 'sms', 'email'], texts: PAYMENT },
  { type: 'general', channels: ['whatsapp', 'sms', 'email'], texts: GENERAL },
  { type: 'marketing', channels: ['whatsapp', 'sms', 'email'], texts: MARKETING },
  // 053 phase 1b (RX17): six prescription templates (WhatsApp, SMS, e-mail × Arabic, English).
  { type: 'prescription', channels: ['whatsapp', 'sms', 'email'], texts: PRESCRIPTION },
];

export const MESSAGE_TEMPLATE_SEED: readonly TemplateSeed[] = SETS.flatMap(({ type, channels, texts }) =>
  channels.flatMap((channel) =>
    (['ar', 'en'] as const).map((language): TemplateSeed => {
      const wording = texts[language];
      const email = channel === 'email';
      return {
        seed_key: `${type}.${channel}.${language}`,
        type,
        channel,
        language,
        name: `${wording.name} — ${CHANNEL_NAMES[channel][language]}`,
        subject: email ? (wording.subject ?? null) : null,
        body: email ? EMAIL_BODY[language](wording.body) : wording.body,
      };
    })
  )
);
