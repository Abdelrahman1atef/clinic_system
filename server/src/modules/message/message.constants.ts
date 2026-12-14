import { $Enums } from '@prisma/client';
import type { MessageChannel, MessageRelatedType, MessageStatus, MessageTemplateType } from '@prisma/client';

/** 023 (MVP v1.18 §13 Message): the enum values the validators accept. */
export const MESSAGE_CHANNELS = Object.values($Enums.MessageChannel) as readonly MessageChannel[];
export const RELATED_TYPES = Object.values($Enums.MessageRelatedType) as readonly MessageRelatedType[];
/**
 * 053 phase 1b (MVP v1.51 §28 RX17): what a manual message (`POST /messages/preview|send`) may name as its record — not a
 * prescription: its text goes out only from the prescription (`POST /prescriptions/:id/send`, Prescriptions Print + Messages Send).
 */
export const MANUAL_RELATED_TYPES = RELATED_TYPES.filter((type) => type !== 'prescription');
export const MESSAGE_STATUS_VALUES = Object.values($Enums.MessageStatus) as readonly MessageStatus[];
export const TEMPLATE_TYPES = Object.values($Enums.MessageTemplateType) as readonly MessageTemplateType[];

/** contracts/endpoints.md: a list page holds 25 rows unless `take` says otherwise (1–100). */
export const DEFAULT_TAKE = 25;

/** What a preview or a send may carry (mass-assignment guard). */
export const COMPOSE_FIELDS = ['patient_id', 'channel', 'template_id', 'body', 'subject', 'custom_message', 'related'] as const;

/** Rule 19 / D10: manual sends per user per minute and per patient per (local) day. */
export const USER_RATE_LIMIT = 30;
export const USER_RATE_WINDOW_SECONDS = 60;
export const PATIENT_RATE_LIMIT = 10;
export const PATIENT_RATE_WINDOW_SECONDS = 24 * 60 * 60;

/** Research R12: the rate-limit counters (fixed windows). */
export const userRateKey = (user_id: string, now: Date) => `rl:msg:user:${user_id}:${Math.floor(now.getTime() / 60_000)}`;
export const patientRateKey = (patient_id: string, localDate: string) => `rl:msg:patient:${patient_id}:${localDate}`;

/** Rule 18: provider calls a message may take in all — the first and 3 retries (§21 #3, SC-005). */
export const MAX_ATTEMPTS = 4;
/** Research R4: retries wait 1, 2, 4 minutes. */
export const BACKOFF_DELAY_MS = 60_000;
export const WORKER_CONCURRENCY = 5;
/** Research R4: at most 20 provider calls a second (WhatsApp Cloud API throughput). */
export const WORKER_LIMITER = { max: 20, duration: 1000 } as const;
/** Boot recovery: a message still queued this long after it was created lost its job (a crash) and is enqueued again. */
export const RECOVERY_AGE_MS = 5 * 60_000;

/** data-model.md *Skip reason keys* / *Failure keys* — stored in `error_message`. */
export const SKIP = {
  opted_out: 'message.skip.opted_out',
  no_recipient: 'message.skip.no_recipient',
  no_template: 'message.skip.no_template',
  patient_inactive: 'message.skip.patient_inactive',
  /** 024 (MVP v1.19 §14 rule 17): a campaign message whose patient withdrew marketing consent before it was sent. */
  marketing_opted_out: 'message.skip.marketing_opted_out',
  /** 024 (§14 rules 17–18): a campaign message whose campaign was cancelled before it was sent. */
  campaign_cancelled: 'message.skip.campaign_cancelled',
  /** 027 (MVP v1.22 §25 P11): the clinic is suspended or cancelled — nothing is sent for it. */
  organization_suspended: 'message.skip.organization_suspended',
  /** 028 (MVP v1.23 §25 P37): the plan's monthly message allowance is used up. */
  plan_limit: 'message.skip.plan_limit',
  /** E1 (audit MSG-03): the message waited in the queue longer than it stays worth sending (an outage or a backlog). */
  expired: 'message.skip.expired',
  /** E1 (audit MSG-03): the appointment a reminder is about is cancelled, done, gone or already under way. */
  appointment_changed: 'message.skip.appointment_changed',
  responsibility_changed: 'message.skip.responsibility_changed',
} as const;

/**
 * E1 (audit MSG-03): how long a queued message stays worth sending, measured from its creation. After an outage or a backlog the worker skips
 * what is older - a stale reminder or a night-time campaign does more harm than a missing one. An automatic message (reminder, invoice, follow-up)
 * is time-bound; a staff message and a campaign message may wait a day.
 */
export const EXPIRY_MS = {
  automatic: 6 * 60 * 60_000,
  manual: 24 * 60 * 60_000,
  campaign: 24 * 60 * 60_000,
} as const;
export const FAIL = {
  invalid_recipient: 'message.fail.invalid_recipient',
  provider: 'message.fail.provider',
  channel_unavailable: 'message.fail.channel_unavailable',
  /** E1 (audit C6-12): a WhatsApp / SMS provider did not answer in time - the message may have been delivered, so it is not sent again by itself. */
  outcome_unknown: 'message.fail.outcome_unknown',
} as const;

/** The audit entity of a manual send / resend (research R14). */
export const MESSAGE_ENTITY_TYPE = 'message';

/** Appointment statuses an upcoming appointment can have (rule 15 / rule 2). */
export const UPCOMING_APPOINTMENT_STATUSES = ['scheduled', 'confirmed'] as const;
