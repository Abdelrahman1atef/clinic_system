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

/** 028 (§25 P33): the sub-feature a trigger belongs to — `basic` = confirmation and reminders, `all` = invoice, overdue, follow-up. */
export const AUTOMATIONS_BASIC = 'core.communication.automations.basic';
export const AUTOMATIONS_ALL = 'core.communication.automations.all';
export const TRIGGER_FEATURE: Readonly<Record<MessageTrigger, string>> = {
  appointment_confirmation: AUTOMATIONS_BASIC,
  appointment_reminder_24h: AUTOMATIONS_BASIC,
  appointment_reminder_2h: AUTOMATIONS_BASIC,
  invoice_issued: AUTOMATIONS_ALL,
  invoice_overdue: AUTOMATIONS_ALL,
  follow_up_due: AUTOMATIONS_ALL,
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

// ---- the tick (research R5, MVP v1.18 §13 rules 15–16) ------------------------------------------------------------

/** Rule 2 / rule 15: the appointment statuses that are still confirmed and reminded. */
export const REMINDED_STATUSES = ['scheduled', 'confirmed'] as const;

/**
 * Rule 15: when each appointment message is due and until when it may be sent, in minutes before the start. The
 * confirmation is due when the appointment is booked.
 */
export const REMINDER_TIMING: Readonly<Record<'appointment_reminder_24h' | 'appointment_reminder_2h', { due: number; until: number }>> = {
  appointment_reminder_24h: { due: 24 * 60, until: 2 * 60 },
  appointment_reminder_2h: { due: 2 * 60, until: 15 },
};
export const CONFIRMATION_UNTIL_MINUTES = 15;

/** Research R5: a confirmation is looked for during the 2 days after the booking. */
export const CONFIRMATION_LOOKBACK_MINUTES = 2 * MINUTES_PER_DAY;
/** Research R5: reminders read the appointments dated today … today + 2 (the organisation's days). */
export const REMINDER_DAYS_AHEAD = 2;
/** Research R5: an invoice-issued message may be sent during the 24 hours after it is due. */
export const ISSUED_SENDING_MINUTES = MINUTES_PER_DAY;

/** Rule 16 / research R5: the dedup key prefix of each trigger. */
export const DEDUP_PREFIX: Readonly<Record<MessageTrigger, string>> = {
  appointment_confirmation: 'conf',
  appointment_reminder_24h: 'r24',
  appointment_reminder_2h: 'r2',
  invoice_issued: 'inv',
  invoice_overdue: 'od',
  follow_up_due: 'fu',
};

/** `conf:<appointment>`, `r24:<patient>:<appointment date>:<earliest start that day>` (E1/D19: a move to another time gets its own reminder), `inv:<patient>:<issue date>`, `od:<patient>:<today>`, … */
export const dedupKey = (trigger: MessageTrigger, ...parts: string[]) => [DEDUP_PREFIX[trigger], ...parts].join(':');
