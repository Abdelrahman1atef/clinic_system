import type { NotificationType } from '@prisma/client';
import type { AppointmentEventKind } from '../../shared/appointment-events';
import type { ActivityKind } from '../../shared/visit-activity';
import { notificationCountKey } from '../../shared/cache';

/**
 * 023 US7 (MVP v1.18 §13 rule 23, research R11): stored staff notifications. A row keeps translation keys and their
 * values, never text, so each reader sees it in the language of their request.
 */

/** §13 Notification.type: (a) an appointment change → `appointment`, (b) a manual message that failed → `alert`, (c) the daily summary → `system`. */
export const NOTIFICATION_TYPES: readonly NotificationType[] = ['appointment', 'payment', 'system', 'alert', 'licence'];

/**
 * 079 WP-14 T092-03 (NOTIFY-04), owner decision of 2026-12-26: the types a clinic cannot stop hearing.
 *
 * `alert` is a message that failed - someone has to reach the patient another way, and the bell is the only place that says so. `payment` is the
 * bill-to-collect notice (060), which exists so a desk member collects it. Both are "somebody must do something", which is the line this set draws.
 *
 * The cost of deciding by type rather than by event: a payment *received* notice (the visit-activity feed) is also `payment`, so it cannot be
 * silenced either. That is accepted - it is low-volume and informational, and the alternative is a per-notification decision, which is the
 * argument this decision exists to end.
 *
 * A type that is not here is switchable, and switchable is the default: a new event type inherits "the clinic may silence this" without anyone
 * deciding again, and the owner's protection is the set above rather than an allow-list that has to grow.
 */
export const NON_SWITCHABLE_TYPES: readonly NotificationType[] = [
  'alert',
  'payment',
  // 079 (licence): a clinic that could silence the notice that its updates are ending would find out when they stop, which is the silent cut the rule
  // forbids. A new type inherits "switchable" by default, so this one is named here rather than left to the default.
  'licence',
];

/** The types a preference may name. The complement of `NON_SWITCHABLE_TYPES`, and the only list a write is checked against. */
export const SWITCHABLE_TYPES: readonly NotificationType[] = NOTIFICATION_TYPES.filter((type) => !NON_SWITCHABLE_TYPES.includes(type));

export const isSwitchable = (type: NotificationType) => SWITCHABLE_TYPES.includes(type);

/** The one surface notifications are delivered on today; the column exists so a second one is a value, not a migration. */
export const DEFAULT_CHANNEL = 'in_app' as const;

/** Rule 23 / FR-031: the unread count is cached per user for at most a minute, and cleared when their notifications change. */
export const COUNT_TTL_SECONDS = 60;
/** 026 (R17, FR-014): org-first — `shared/cache.ts` `notificationCountKey`. */
export const countKey = (organization_id: string, user_id: string) => notificationCountKey(organization_id, user_id);

/** Rule 23 / FR-033: read notifications older than this are deleted by the daily cleanup (they are not medical records). */
export const RETENTION_DAYS = 90;

/** The audit entity of a read / read-all (research R14). */
export const NOTIFICATION_ENTITY_TYPE = 'notification';

/** 079 WP-14 T092-03: the audit entity of a preference write - its own, because the question it answers ("who turned this off") is about a setting, not a notification. */
export const PREFERENCE_ENTITY_TYPE = 'notification_preference';

export const DEFAULT_TAKE = 25;

/** The title and body keys of each kind of notification (`notification.*` in the server catalogues). */
export const APPOINTMENT_KEYS: Readonly<Record<AppointmentEventKind, { title_key: string; body_key: string }>> = {
  created: { title_key: 'notification.appointment_created.title', body_key: 'notification.appointment_created.body' },
  rescheduled: { title_key: 'notification.appointment_rescheduled.title', body_key: 'notification.appointment_rescheduled.body' },
  cancelled: { title_key: 'notification.appointment_cancelled.title', body_key: 'notification.appointment_cancelled.body' },
  updated: { title_key: 'notification.appointment_updated.title', body_key: 'notification.appointment_updated.body' },
};

/** 046 (MVP v1.44 §8 rule 30): a doctor's day moved or cancelled in one go. */
export const BULK_KEYS = {
  moved: { title_key: 'notification.appointment_bulk_moved.title', body_key: 'notification.appointment_bulk_moved.body' },
  received: { title_key: 'notification.appointment_bulk_received.title', body_key: 'notification.appointment_bulk_received.body' },
  cancelled: { title_key: 'notification.appointment_bulk_cancelled.title', body_key: 'notification.appointment_bulk_cancelled.body' },
} as const;

/** 079 (licence): the two windows, and the words for each. The screen shows the same sentences; these are the ones a person who never opens it hears. */
export const LICENCE_KEYS = {
  advance: { title_key: 'notification.licence_advance.title', body_key: 'notification.licence_advance.body' },
  final: { title_key: 'notification.licence_final.title', body_key: 'notification.licence_final.body' },
} as const;

/** Where the warning sends them: the one screen that carries the import. */
export const licenceUrl = () => '/settings/licence';

export const MESSAGE_FAILED_KEYS = { title_key: 'notification.message_failed.title', body_key: 'notification.message_failed.body' } as const;

export const FAILED_SUMMARY_KEYS = { title_key: 'notification.failed_summary.title', body_key: 'notification.failed_summary.body' } as const;

/** Rule 23 (c): the daily summary's `event_key` — one per user, organisation and day. */
export const failedSummaryKey = (organization_id: string, day: string) => `failed-summary:${organization_id}:${day}`;

/** 024 (MVP v1.19 §14 rules 15–16, research R14): a campaign finished, or the system cancelled it at its start. */
export const CAMPAIGN_COMPLETED_KEYS = { title_key: 'notification.campaign_completed.title', body_key: 'notification.campaign_completed.body' } as const;
export const CAMPAIGN_CANCELLED_KEYS = { title_key: 'notification.campaign_cancelled.title', body_key: 'notification.campaign_cancelled.body' } as const;

/** One notification per campaign: it either completes or is cancelled, and its creator hears about it once. */
export const campaignEventKey = (campaign_id: string) => `campaign:${campaign_id}`;

// ---- links (client routes, contracts/endpoints.md *Notifications*) ----------------------------------------------

/** The appointments calendar on that day with the appointment open (without an id: the day only). */
export const appointmentUrl = (date: string, appointment_id?: string) =>
  appointment_id ? `/appointments?date=${date}&appointment=${appointment_id}` : `/appointments?date=${date}`;

/** The patient hub's *Messages* tab (the client's `hubPath(patientId, 'messages')`). */
export const patientMessagesUrl = (patient_id: string) => `/patients/${patient_id}?tab=messages`;

/** The message log filtered to the automatic messages of one day that failed. */
export const failedMessagesUrl = (day: string) => `/messages?status=failed&automatic=true&date_from=${day}&date_to=${day}`;

/** 024: the campaign's page. */
export const campaignUrl = (campaign_id: string) => `/marketing/campaigns/${campaign_id}`;

/** 060 (MVP v1.60 §13 rule 23 (d)): the desk's bill alerts — `payment` notifications, one wording per event. */
export const BILL_KEYS = {
  bill_sent: { title_key: 'notification.bill_sent.title', body_key: 'notification.bill_sent.body' },
  visit_closed_due: { title_key: 'notification.visit_closed_due.title', body_key: 'notification.visit_closed_due.body' },
  arrived_owing: { title_key: 'notification.arrived_owing.title', body_key: 'notification.arrived_owing.body' },
} as const;

/** The invoice to take payment on; an arrival that owes from earlier visits opens the list of what is to collect. */
export const billUrl = (invoice_id: string | null) => (invoice_id ? `/billing/invoices/${invoice_id}` : '/billing/invoices?view=to-collect');

/** Once per desk member and event: a rebuilt draft, a retry or a board refresh never repeats it. */
export const billEventKey = (kind: keyof typeof BILL_KEYS, invoice_id: string | null, appointment_id: string | null) =>
  `bill:${kind}:${invoice_id ?? appointment_id ?? 'none'}`;

/**
 * 079 WP-14 T092-02 (#826): **every** notification event, in one registry typed against an exhaustive union.
 *
 * The catalogue used to be seven separate maps plus a template-built key for the visit activity, which meant a new event was invisible to anything
 * that wanted to enumerate the events - a scan of one map covered a quarter of them, and a scan of the source missed the shorthand the codebase
 * writes. This is a `Record` over the union, so adding an `ActivityKind`, a bill kind or a campaign kind is a **compile error** until its keys are
 * here, and a test that walks this object covers every event by construction rather than by a list somebody has to remember to extend.
 */
export type NotificationEventKey =
  | `appointment.${AppointmentEventKind}`
  | `bulk.${keyof typeof BULK_KEYS}`
  | `bill.${keyof typeof BILL_KEYS}`
  | `activity.${ActivityKind}`
  | 'message_failed'
  | 'failed_summary'
  | 'campaign_completed'
  | 'campaign_cancelled';

type KeyPair = { title_key: string; body_key: string };

const appointmentEvents = Object.fromEntries(
  (Object.keys(APPOINTMENT_KEYS) as AppointmentEventKind[]).map((kind) => [`appointment.${kind}`, APPOINTMENT_KEYS[kind]])
) as Record<`appointment.${AppointmentEventKind}`, KeyPair>;

const bulkEvents = Object.fromEntries(
  (Object.keys(BULK_KEYS) as Array<keyof typeof BULK_KEYS>).map((kind) => [`bulk.${kind}`, BULK_KEYS[kind]])
) as Record<`bulk.${keyof typeof BULK_KEYS}`, KeyPair>;

const billEvents = Object.fromEntries(
  (Object.keys(BILL_KEYS) as Array<keyof typeof BILL_KEYS>).map((kind) => [`bill.${kind}`, BILL_KEYS[kind]])
) as Record<`bill.${keyof typeof BILL_KEYS}`, KeyPair>;

/**
 * The activity events are built from a template in the listener, which is exactly why they are written out here: `satisfies Record<...>` over the
 * `ActivityKind` union makes a new kind a **compile error** until its keys exist. A mapped type built from an array would compile happily with a
 * kind missing, which is the failure mode this registry exists to remove.
 */
const activityEvents = {
  'activity.scheduled': { title_key: 'notification.activity.scheduled', body_key: 'notification.activity.body' },
  'activity.confirmed': { title_key: 'notification.activity.confirmed', body_key: 'notification.activity.body' },
  'activity.awaiting_payment': { title_key: 'notification.activity.awaiting_payment', body_key: 'notification.activity.body' },
  'activity.checked_in': { title_key: 'notification.activity.checked_in', body_key: 'notification.activity.body' },
  'activity.in_progress': { title_key: 'notification.activity.in_progress', body_key: 'notification.activity.body' },
  'activity.completed': { title_key: 'notification.activity.completed', body_key: 'notification.activity.body' },
  'activity.cancelled': { title_key: 'notification.activity.cancelled', body_key: 'notification.activity.body' },
  'activity.no_show': { title_key: 'notification.activity.no_show', body_key: 'notification.activity.body' },
  'activity.visit_started': { title_key: 'notification.activity.visit_started', body_key: 'notification.activity.body' },
  'activity.visit_completed': { title_key: 'notification.activity.visit_completed', body_key: 'notification.activity.body' },
  'activity.visit_cancelled': { title_key: 'notification.activity.visit_cancelled', body_key: 'notification.activity.body' },
  'activity.visit_reopened': { title_key: 'notification.activity.visit_reopened', body_key: 'notification.activity.body' },
  'activity.payment': { title_key: 'notification.activity.payment', body_key: 'notification.activity.body' },
  'activity.refund': { title_key: 'notification.activity.refund', body_key: 'notification.activity.body' },
} satisfies Record<`activity.${ActivityKind}`, KeyPair>;

export const NOTIFICATION_EVENTS: Record<NotificationEventKey, KeyPair> = {
  ...appointmentEvents,
  ...bulkEvents,
  ...billEvents,
  ...activityEvents,
  message_failed: MESSAGE_FAILED_KEYS,
  failed_summary: FAILED_SUMMARY_KEYS,
  campaign_completed: CAMPAIGN_COMPLETED_KEYS,
  campaign_cancelled: CAMPAIGN_CANCELLED_KEYS,
};
