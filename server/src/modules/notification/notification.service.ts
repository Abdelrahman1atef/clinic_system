import type { Prisma, NotificationType } from '@prisma/client';
import { notFound, validationError } from '../../shared/errors';
import { decodeNotificationCursor, encodeNotificationCursor } from '../../shared/notification-cursor';
import { invalidatePrefix, remember } from '../../shared/cache';
import { currencyName, formatDate, formatTime, type MessageLanguage } from '../../shared/message-placeholders';
import { arabicIndicDigits } from '../../shared/arabic';
import type { BillEvent } from '../../shared/billing-events';
import * as auditService from '../audit/audit.service';
import * as notificationRepository from './notification.repository';
import {
  BILL_KEYS, CAMPAIGN_CANCELLED_KEYS, CAMPAIGN_COMPLETED_KEYS, COUNT_TTL_SECONDS, DEFAULT_CHANNEL, DEFAULT_TAKE, FAILED_SUMMARY_KEYS, LICENCE_KEYS, licenceUrl,
  NOTIFICATION_ENTITY_TYPE, NOTIFICATION_TYPES, PREFERENCE_ENTITY_TYPE, RETENTION_DAYS, isSwitchable,
  billEventKey, billUrl, campaignEventKey, campaignUrl, countKey, failedMessagesUrl, failedSummaryKey,
} from './notification.constants';

/**
 * 023 US7 (MVP v1.18 §13 rule 23, FR-029–FR-033, research R11): the staff notifications in the top bar's bell.
 *
 * Created by the system — `notification.listeners.ts` (an appointment changed by someone else → its provider; a manual
 * message that finally failed → its sender) and the communication tick (the daily summary of failed automatic
 * messages) — for active members of the organisation only; creation is not audited. Each row keeps translation keys and
 * their values (names in both languages, `YYYY-MM-DD` days, `HH:mm` times), so the title and body are written in the
 * reader's language when read. Self-service: a user lists and marks read only their own (another user's looks absent —
 * 404); a read and a read-all are recorded by this service (`notification` updates). The unread count is cached per user
 * for a minute and cleared whenever the user's notifications change (FR-031, SC-007).
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Who reads: the request's translator (`req.t`) and its language. */
export interface Reader {
  t: Translate;
  language: MessageLanguage;
}

/** A person's name in both languages (the Arabic one is shown to an Arabic reader when it exists). */
export interface Names {
  name: string;
  name_ar: string | null;
}

/** The values a notification's keys take, stored as they are and written out for each reader. */
export interface NotificationParams {
  /** The user who changed the appointment. */
  user?: Names;
  patient?: Names;
  /** `YYYY-MM-DD` — written as the weekday, day, month and year of the reader's language. */
  date?: string;
  /** `HH:mm` — written as a 12-hour time. */
  time?: string;
  /** whatsapp / sms / email — named through `message.channels.*`. */
  channel?: string;
  /** The daily summary's number (plural forms); a finished campaign's released messages. */
  count?: number;
  /** 079 (licence): the advance notice's day count - its body reads "In {{days}} days, updates and cloud backup stop". Not a duration; the days left. */
  days?: number;
  /** 024: the campaign's name (as typed — never translated). */
  campaign?: string;
  /** 024: a finished campaign's excluded recipients. */
  failed?: number;
  /** 024: why the system cancelled a campaign (a `CampaignCancelReason`, named through `campaign.cancel_reasons.*`). */
  reason?: string;
  /** 028: a plan limit notice — the limit's key (named through `limits.*`), the figures as text, where to ask for more. */
  limit?: string;
  /** 028 (P51): a support session notice - the operator, mode, length and ticket (the target user is `user`). */
  operator?: string;
  mode?: string;
  minutes?: number;
  ticket?: string;
  used?: string;
  allowed?: string;
  contact?: string;
  /** 060: a bill alert — what is to collect (text in the clinic's digits) and its currency code. */
  amount?: string;
  currency?: string;
  /** v1.63.8: a return request notice - the service as typed on the visit and the invoice number it is on. */
  service?: string;
  number?: string;
}

export interface NotificationInput {
  organization_id: string;
  type: NotificationType;
  title_key: string;
  body_key: string;
  params: NotificationParams;
  /** A client route (contracts/endpoints.md *Notifications*). */
  action_url: string | null;
  /** Rule 23 (c): at most one notification per user with this key (`failed-summary:<org>:<day>`). */
  event_key?: string | null;
}

/** contracts/endpoints.md `Notification`. */
export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  audible?: true;
  body: string;
  action_url: string | null;
  is_read: boolean;
  read_at: Date | null;
  created_at: Date;
}

const DAY_MS = 86_400_000;

// ---- the unread count (FR-031) ----------------------------------------------------------------------------------

/** The user's unread count, read through the one-minute cache. */
export const unreadCount = (organization_id: string, user_id: string): Promise<number> =>
  remember(countKey(organization_id, user_id), COUNT_TTL_SECONDS, () => notificationRepository.countUnread(user_id));

/** Clears the cached counts of these users (never throws — a cache failure only delays the count by a minute). */
export const invalidateCounts = async (organization_id: string, user_ids: readonly string[]) => {
  await Promise.all([...new Set(user_ids)].map((id) => invalidatePrefix(countKey(organization_id, id))));
};

// ---- creating (system) ------------------------------------------------------------------------------------------

const notificationRows = (userIds: readonly string[], input: NotificationInput): Prisma.NotificationCreateManyInput[] =>
  userIds.map((user_id) => ({
    organization_id: input.organization_id,
    user_id,
    type: input.type,
    title_key: input.title_key,
    body_key: input.body_key,
    params: input.params as unknown as Prisma.InputJsonValue,
    action_url: input.action_url,
    event_key: input.event_key ?? null,
  }));

/** The caller already verified the recipient is active and holds their row lock in this transaction. */
export const createForLockedUser = (tx: Prisma.TransactionClient, userId: string, input: NotificationInput) =>
  notificationRepository.createMany(notificationRows([userId], input), tx);

/**
 * Writes notifications alongside a domain transaction. The rows are durable even if cache invalidation or the
 * requesting process fails after commit. Locking active recipients preserves the existing notification contract.
 */
export const createForActiveUsersWithin = async (
  tx: Prisma.TransactionClient,
  userIds: readonly string[],
  input: NotificationInput,
): Promise<string[]> => {
  const recipients: string[] = [];
  const muted = await silenced(input.organization_id, input.type, [...new Set(userIds)]);
  for (const userId of [...new Set(userIds)].sort()) {
    if (muted.has(userId)) continue;
    const active = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users
      WHERE organization_id = ${input.organization_id}::uuid AND id = ${userId}::uuid AND status::text = 'active'
      FOR UPDATE`;
    if (!active.length) continue;
    await createForLockedUser(tx, userId, input);
    recipients.push(userId);
  }
  return recipients;
};

/**
 * Creates the same notification for each active member specified; a user with the same `event_key` already gets none.
 * Returns how many were created and clears their cached counts (rule 23 (c)).
 */
/**
 * 079 WP-14 T092-03 (NOTIFY-04): who among these has silenced this type on this channel.
 *
 * A type in `NON_SWITCHABLE_TYPES` is never filtered - not because a row could exist (the write refuses it) but because a rule that depends on
 * "no row can exist" is a rule that breaks the first time a row gets in another way.
 */
const silenced = async (organization_id: string, type: NotificationType, user_ids: readonly string[]) =>
  isSwitchable(type) ? notificationRepository.findSilencedUserIds(organization_id, type, DEFAULT_CHANNEL, user_ids) : new Set<string>();

export const createForUsers = async (user_ids: readonly string[], input: NotificationInput): Promise<number> => {
  const active = await notificationRepository.findActiveUserIds(input.organization_id, [...new Set(user_ids)]);
  if (active.length === 0) return 0;
  const muted = await silenced(input.organization_id, input.type, active);
  const recipients = active.filter((id) => !muted.has(id));
  if (recipients.length === 0) return 0;
  const created = await notificationRepository.createMany(notificationRows(recipients, input));
  if (created > 0) await invalidateCounts(input.organization_id, recipients);
  return created;
};

/**
 * 079 WP-14 T092-03 (NOTIFY-04): what this person is told, as one list with the fixed types in it.
 *
 * The list is every type, not only the rows: a screen that showed only what has been switched off would leave "is this on?" a question the reader
 * answers by absence. `switchable: false` is the fixed set, and the reason it carries is the one the screen shows.
 */
export const listPreferences = async (organization_id: string, user_id: string) => {
  const rows = await notificationRepository.findPreferences(organization_id, user_id);
  const chosen = new Map(rows.filter((row) => row.channel === DEFAULT_CHANNEL).map((row) => [row.type, row.enabled]));
  return {
    items: NOTIFICATION_TYPES.map((type) => ({
      type,
      channel: DEFAULT_CHANNEL,
      enabled: chosen.get(type) ?? true,
      switchable: isSwitchable(type),
    })),
  };
};

/**
 * Sets one type's choice. A type in the fixed set is refused with a field failure that says which one and why - the clinic cannot stop hearing the
 * things it needs someone to act on (owner decision of 2026-12-26), and a silent no-op would look like it had been saved.
 */
export const setPreference = async (actor: Actor, meta: RequestMeta, type: NotificationType, enabled: boolean) => {
  if (!isSwitchable(type)) throw validationError([{ field: 'type', key: 'notification.type_not_switchable' }]);
  const before = await notificationRepository.findPreferences(actor.organization_id, actor.id);
  const was = before.find((row) => row.type === type && row.channel === DEFAULT_CHANNEL)?.enabled ?? true;
  const row = await notificationRepository.upsertPreference(actor.organization_id, actor.id, type, DEFAULT_CHANNEL, enabled);
  await invalidateCounts(actor.organization_id, [actor.id]);
  // 079 WP-14 T092-03: the write is audited, and the entry names the type and both states. "Who turned the payment notices off" is a question a
  // clinic asks after a missed bill, and this route is the only thing that can answer it - a preference is personal in whose setting it is, but the
  // effect is on whether the clinic hears that someone has to act.
  // The entity is the person, because `audit_logs.entity_id` is a uuid and a type name is not one; the type is the key of the change, so one row
  // says who, which type, and both states. "Who turned the payment notices off" is a query over this, not an archaeology of the settings table.
  audit(actor, meta, actor.id, `notification preference ${type}: ${enabled ? 'on' : 'off'}`, {
    [type]: { before: was ? 'on' : 'off', after: enabled ? 'on' : 'off' },
  }, PREFERENCE_ENTITY_TYPE);
  return { type: row.type, channel: row.channel, enabled: row.enabled, switchable: true };
};

/** One user's notification (see `createForUsers`); whether it was created. */
export const create = async (user_id: string, input: NotificationInput): Promise<boolean> => (await createForUsers([user_id], input)) === 1;

/**
 * Rule 23 (c): the daily summary — `count` automatic messages of `day` (`YYYY-MM-DD`, local) failed — to these users,
 * once per user and day (`event_key`), linked to the message log filtered to that day's failed automatic messages.
 */
export const notifyFailedSummary = (user_ids: readonly string[], organization_id: string, day: string, count: number): Promise<number> =>
  createForUsers(user_ids, {
    organization_id,
    type: 'system',
    ...FAILED_SUMMARY_KEYS,
    params: { count, date: day },
    action_url: failedMessagesUrl(day),
    event_key: failedSummaryKey(organization_id, day),
  });

/**
 * 060 (MVP v1.60 §13 rule 23 (d)): a bill the desk should collect — one `payment` notification per desk member, once per event
 * and invoice (or arrival) through the per-user `event_key`, linked to the invoice (or the list of bills to collect).
 */
/**
 * 079 (licence): the Owner's warning that the clinic's paid period is ending - delivered, not merely logged.
 *
 * The rule it serves: a clear warning with a known period, never a silent cut. A log line is the machine's own record; this is the warning, and a
 * clinic that never opens the licence screen still hears it. The wording says what has ended, what has not (clinical work and the backup on this
 * machine keep working), the date and the one thing to do - because a clinic that thinks its patient data is at risk rings in a panic rather than
 * renewing.
 *
 * `event_key` is per organisation and window, so the two windows can each arrive once and neither can arrive twice, whatever the watch does.
 */
export const notifyLicence = (
  user_ids: readonly string[],
  input: { organization_id: string; warning: 'advance' | 'final'; paid_through: string; days: number },
): Promise<number> =>
  createForUsers(user_ids, {
    organization_id: input.organization_id,
    type: 'licence',
    ...LICENCE_KEYS[input.warning],
    params: { date: input.paid_through, days: input.days },
    action_url: licenceUrl(),
    event_key: `licence:${input.organization_id}:${input.warning}`,
  });

export const notifyBill = (user_ids: readonly string[], event: BillEvent, patient: Names, doctor: Names | null): Promise<number> =>
  createForUsers(user_ids, {
    organization_id: event.organization_id,
    type: 'payment',
    ...BILL_KEYS[event.kind],
    params: { patient, ...(doctor ? { user: doctor } : {}), amount: event.amount, currency: event.currency },
    action_url: billUrl(event.invoice_id),
    event_key: billEventKey(event.kind, event.invoice_id, event.appointment_id),
  });

/** 024 research R14: how a campaign ended — finished (released / excluded totals) or cancelled by the system at its start. */
export type CampaignOutcome =
  | { kind: 'completed'; released: number; excluded: number }
  | { kind: 'cancelled'; reason: string };

/**
 * 024 (MVP v1.19 §14 rules 15–16, FR-021): tells a campaign's creator once (`event_key` `campaign:<id>`) that it finished,
 * with the totals, or that the system cancelled it and why — linked to the campaign's page. A user's own cancel is not
 * notified (they did it); a campaign message that fails notifies nobody (the worker's rule). Whether it was created.
 */
export const notifyCampaign = (user_id: string, organization_id: string, campaign: { id: string; name: string }, outcome: CampaignOutcome): Promise<boolean> =>
  create(user_id, {
    organization_id,
    type: 'system',
    ...(outcome.kind === 'completed' ? CAMPAIGN_COMPLETED_KEYS : CAMPAIGN_CANCELLED_KEYS),
    params:
      outcome.kind === 'completed'
        ? { campaign: campaign.name, count: outcome.released, failed: outcome.excluded }
        : { campaign: campaign.name, reason: outcome.reason },
    action_url: campaignUrl(campaign.id),
    event_key: campaignEventKey(campaign.id),
  });

/** A user's names, for a notification's text (null when the user does not exist). */
export const userNames = async (id: string): Promise<Names | null> => namesOf(await notificationRepository.findUser(id));

/** A patient's names, for a notification's text (null when the patient does not exist). */
export const patientNames = async (id: string): Promise<Names | null> => namesOf(await notificationRepository.findPatient(id));

export const admissionReviewers = notificationRepository.findAdmissionReviewers;

const namesOf = (row: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null } | null): Names | null =>
  row ? { name: `${row.first_name} ${row.last_name}`, name_ar: row.first_name_ar && row.last_name_ar ? `${row.first_name_ar} ${row.last_name_ar}` : null } : null;

// ---- reading ----------------------------------------------------------------------------------------------------

const isNames = (value: unknown): value is Names =>
  !!value && typeof value === 'object' && typeof (value as Names).name === 'string';

/**
 * The stored values as this reader sees them: names, days and times in their language (Arabic-Indic digits for an
 * Arabic reader, like the rest of the Arabic interface), the rest as stored.
 */
const valuesFor = (params: unknown, language: MessageLanguage): Record<string, unknown> => {
  const values: Record<string, unknown> = {};
  if (!params || typeof params !== 'object' || Array.isArray(params)) return values;
  const digits = (text: string) => (language === 'ar' ? arabicIndicDigits(text) : text);
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (isNames(value)) values[key] = language === 'ar' && value.name_ar ? value.name_ar : value.name;
    else if (key === 'date' && typeof value === 'string') values[key] = digits(formatDate(value, language));
    else if (key === 'time' && typeof value === 'string') values[key] = digits(formatTime(value, language));
    // An amount reads in the reader's digits and decimal mark and its currency by name ("٤٠٠٫٠٠ ريال"), not as Latin text inside an Arabic sentence.
    else if (key === 'amount' && typeof value === 'string') values[key] = language === 'ar' ? digits(value).replace('.', '٫') : value;
    else if (key === 'currency' && typeof value === 'string') values[key] = currencyName(value, language);
    else values[key] = value;
  }
  return values;
};

/**
 * #537 (owner 2026-12-23): opening a visit still tells the desk and still refreshes the boards, but it must not chime — the
 * person who opened it hears the notification too. Only this key is silent: `row.type === 'appointment'` also covers a new arrival
 * at the desk, which the desk does want to hear, and the rest of the `notification.activity.*` keys are not part of this change.
 */
const SILENT_TITLE_KEYS: ReadonlySet<string> = new Set(['notification.activity.visit_started']);

/** A row as the reader reads it: title and body written from the stored keys in the request's language. */
export const present = (row: notificationRepository.NotificationRow, reader: Reader): Notification => {
  // Names are text, not HTML: i18next must not escape them (the client renders text).
  const options = { ...valuesFor(row.params, reader.language), interpolation: { escapeValue: false } };
  const audible = !SILENT_TITLE_KEYS.has(row.title_key) &&
    (row.title_key.startsWith('notification.activity.') || row.type === 'appointment');
  return {
    id: row.id,
    type: row.type,
    title: reader.t(row.title_key, options),
    ...(audible ? { audible: true as const } : {}),
    body: reader.t(row.body_key, options),
    action_url: row.action_url,
    is_read: row.is_read,
    read_at: row.read_at,
    created_at: row.created_at,
  };
};

export interface ListQuery {
  /** `true` / `false` (or `1` / `0`) as the query string carries it; empty = no filter. */
  unread?: boolean | string;
  /** #825: the opaque cursor of the previous page. Takes precedence over `skip`, which is deprecated. */
  cursor?: string;
  skip?: number;
  take?: number;
}

const flagOf = (value: boolean | string | undefined): boolean | undefined => {
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return undefined;
};

/**
 * `GET /notifications` (FR-030): the caller's notifications, newest first by `(created_at, id)`, paged by cursor, with their unread count (cached).
 * `unread=true` lists the unread ones only, `unread=false` the read ones only - a filter, not an ordering: the list is not sorted unread-first any
 * more, because an order over `is_read` is an order a reader changes by reading, which is what #825 was.
 *
 * What a client does instead, now that the server no longer sorts by read state: ask for `unread=true` for the unread view - which is what the bell does,
 * so a read notification cannot push an unread one off the panel - and sort the page it holds if it needs an order of its own. Sorting a page the client
 * already has is stable for that client; sorting on the server is what a cursor cannot survive, because reading a notification moves it in the order and
 * the next page then repeats or skips a row.
 */
export const list = async (query: ListQuery, actor: Actor, reader: Reader) => {
  const filter: notificationRepository.ListFilter = { user_id: actor.id, unread: flagOf(query.unread) };
  const skip = query.skip ?? 0;
  const take = query.take ?? DEFAULT_TAKE;
  // #825: `cursor` wins over `skip` when both arrive - a caller that has a cursor has the stable path, and silently paging by offset instead would
  // be the defect this replaces. `skip` stays in the answer so an installed client that reads it does not break on upgrade.
  const cursor = query.cursor === undefined ? undefined : decodeNotificationCursor(query.cursor);
  // A cursor this API did not produce is refused rather than treated as "start from the beginning": a caller that has a cursor and is handed the
  // first page instead would loop forever without knowing it.
  if (query.cursor !== undefined && !cursor) throw validationError([{ field: 'cursor', key: 'validation.invalid_value' }]);
  // 079 WP-14 T096: a cursor older than the retention window is REFUSED, not reset. A silent reset would replay up to 90 days of notifications onto a
  // reception screen, which is worse than an error - and the code is what the client branches on, so translating the message cannot change behaviour.
  if (cursor && Date.parse(cursor.at) < Date.now() - RETENTION_DAYS * DAY_MS) {
    throw validationError([{ field: 'cursor', key: 'errors.notification_cursor_expired', code: 'notification_cursor_expired' }]);
  }
  const [total, rows, unread_count] = await Promise.all([
    notificationRepository.count(filter),
    notificationRepository.findPage(filter, take, cursor ? { cursor } : { skip }),
    unreadCount(actor.organization_id, actor.id),
  ]);
  const last = rows[rows.length - 1];
  // The next cursor is emitted only when this page was full, so a full page ALWAYS carries one - including the last full page. The request after it
  // comes back empty, and that empty answer is how a client learns it reached the end. A short page carries none, because there is nothing after it
  // to point at.
  return {
    items: rows.map((row) => present(row, reader)),
    total,
    skip,
    take,
    unread_count,
    next_cursor: rows.length === take && last ? encodeNotificationCursor(last) : null,
  };
};

// ---- marking read -----------------------------------------------------------------------------------------------

const audit = (actor: Actor, meta: RequestMeta, entity_id: string, description: string, changes: auditService.AuditEntry['changes'],
  entity_type: string = NOTIFICATION_ENTITY_TYPE) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type,
    entity_id,
    description,
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/**
 * `PUT /notifications/:id/read`: the caller's notification read now (404 `notification.not_found` for anyone else's).
 * Reading one already read changes nothing and records nothing.
 */
export const markRead = async (id: string, actor: Actor, meta: RequestMeta, reader: Reader, now: Date = new Date()): Promise<Notification> => {
  const row = await notificationRepository.findOwn(id, actor.id);
  if (!row) throw notFound('notification.not_found');
  if (!row.is_read && (await notificationRepository.markRead(id, actor.id, now))) {
    await invalidateCounts(actor.organization_id, [actor.id]);
    await audit(actor, meta, id, auditService.describe('update', NOTIFICATION_ENTITY_TYPE, id), { is_read: { before: false, after: true } });
    return present({ ...row, is_read: true, read_at: now }, reader);
  }
  return present(row, reader);
};

/**
 * `PUT /notifications/read-all`: every unread notification of the caller read now. Recorded once (entity = the user,
 * `count` = how many changed) when at least one changed.
 */
export const markAllRead = async (actor: Actor, meta: RequestMeta, now: Date = new Date()) => {
  const updated = await notificationRepository.markAllRead(actor.id, now);
  await invalidateCounts(actor.organization_id, [actor.id]);
  if (updated > 0) await audit(actor, meta, actor.id, `read_all:${updated}`, { count: { before: null, after: updated } });
  return { updated, unread_count: 0 };
};

// ---- retention (FR-033) -----------------------------------------------------------------------------------------

/** The daily cleanup: read notifications created more than 90 days before `now` are deleted; how many went. */
export const deleteExpired = (now: Date = new Date()): Promise<number> =>
  notificationRepository.deleteReadBefore(new Date(now.getTime() - RETENTION_DAYS * DAY_MS));
