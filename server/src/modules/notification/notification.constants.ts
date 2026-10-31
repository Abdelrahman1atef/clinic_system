import type { NotificationType } from '@prisma/client';
import type { AppointmentEventKind } from '../../shared/appointment-events';
import { notificationCountKey } from '../../shared/cache';

/**
 * 023 US7 (MVP v1.18 §13 rule 23, research R11): stored staff notifications. A row keeps translation keys and their
 * values, never text, so each reader sees it in the language of their request.
 */

/** §13 Notification.type: (a) an appointment change → `appointment`, (b) a manual message that failed → `alert`, (c) the daily summary → `system`. */
export const NOTIFICATION_TYPES: readonly NotificationType[] = ['appointment', 'payment', 'system', 'alert'];

/** Rule 23 / FR-031: the unread count is cached per user for at most a minute, and cleared when their notifications change. */
export const COUNT_TTL_SECONDS = 60;
/** 026 (R17, FR-014): org-first — `shared/cache.ts` `notificationCountKey`. */
export const countKey = (organization_id: string, user_id: string) => notificationCountKey(organization_id, user_id);

/** Rule 23 / FR-033: read notifications older than this are deleted by the daily cleanup (they are not medical records). */
export const RETENTION_DAYS = 90;

/** The audit entity of a read / read-all (research R14). */
export const NOTIFICATION_ENTITY_TYPE = 'notification';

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
