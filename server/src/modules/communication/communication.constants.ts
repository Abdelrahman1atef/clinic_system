import { $Enums } from '@prisma/client';
import type { MessageChannel, MessageTemplateType, MessageTrigger } from '@prisma/client';

/** 023 (MVP v1.18 §13 rules 14–15): the six triggers, in the order the settings page shows them. */
export const TRIGGERS = Object.values($Enums.MessageTrigger) as readonly MessageTrigger[];
export const CHANNELS = Object.values($Enums.MessageChannel) as readonly MessageChannel[];

export const MINUTES_PER_DAY = 1440;

export interface TriggerDefault {
  is_enabled: boolean;
  /** Ordered fallback list (rule 14). */
  channels: readonly MessageChannel[];
  offset_minutes: number;
}

/**
 * Rule 14 (decision D4): the automation every organisation starts with — on for the confirmation, the 24-hour reminder,
 * the overdue reminder (7 days) and the follow-up; off for the 2-hour reminder and the invoice-issued message (60 minutes).
 * A trigger without a row is off; its card shows these channels and offset until it is first saved.
 */
export const TRIGGER_DEFAULTS: Readonly<Record<MessageTrigger, TriggerDefault>> = {
  appointment_confirmation: { is_enabled: true, channels: ['whatsapp', 'sms'], offset_minutes: 0 },
  appointment_reminder_24h: { is_enabled: true, channels: ['whatsapp', 'sms'], offset_minutes: 24 * 60 },
  appointment_reminder_2h: { is_enabled: false, channels: ['whatsapp', 'sms'], offset_minutes: 2 * 60 },
  invoice_issued: { is_enabled: false, channels: ['whatsapp', 'email'], offset_minutes: 60 },
  invoice_overdue: { is_enabled: true, channels: ['whatsapp', 'sms'], offset_minutes: 7 * MINUTES_PER_DAY },
  follow_up_due: { is_enabled: true, channels: ['whatsapp', 'sms'], offset_minutes: 0 },
};

/** data-model.md *Enums*: the template type each trigger sends. */
export const TRIGGER_TEMPLATE_TYPE: Readonly<Record<MessageTrigger, MessageTemplateType>> = {
  appointment_confirmation: 'appointment_confirmation',
  appointment_reminder_24h: 'appointment_reminder',
  appointment_reminder_2h: 'appointment_reminder',
  invoice_issued: 'payment_reminder',
  invoice_overdue: 'payment_reminder',
  follow_up_due: 'follow_up',
};

/**
 * data-model.md `message_automations.offset_minutes`: the invoice-issued delay 0–1 440 minutes, the overdue delay 1–90
 * whole days; every other trigger's offset is fixed (the reminders' 24 h / 2 h, 0 for the confirmation and follow-up).
 */
export const OFFSET_RANGES: Readonly<Partial<Record<MessageTrigger, { min: number; max: number; step: number; key: string }>>> = {
  invoice_issued: { min: 0, max: MINUTES_PER_DAY, step: 1, key: 'communication.offset_minutes_range' },
  invoice_overdue: { min: MINUTES_PER_DAY, max: 90 * MINUTES_PER_DAY, step: MINUTES_PER_DAY, key: 'communication.offset_days_range' },
};

export const isFixedOffset = (trigger: MessageTrigger) => OFFSET_RANGES[trigger] === undefined;

/** HH:mm, 24-hour (the window CHECK of the migration). */
export const WINDOW_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
