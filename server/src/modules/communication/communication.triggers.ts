import type { MessageRelatedType, MessageTrigger } from '@prisma/client';
import { logger } from '../../config/logger';
import { isChannelAvailable } from '../channel/channel.driver';

import { remember } from '../../shared/cache';
import { addDays, dateInZone, isoDate, parseDate, startOfDayInZone, toMinutes, zonedDateTime } from '../../shared/time';
import * as followUpService from '../follow-up/follow-up.service';
import * as invoiceService from '../invoice/invoice.service';
import * as messageService from '../message/message.service';
import * as notificationService from '../notification/notification.service';
import * as permissionService from '../permission/permission.service';
import * as branchService from '../branch/branch.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { enqueueQuietly, recoverQueued } from '../message/message.queue';
import { trimDeadLetter } from '../../shared/queue';
import { sweepExpired } from '../../shared/lock';
import { asOrganization, organizationsForJob } from '../../shared/jobs';
import * as communicationRepository from './communication.repository';
import {
  CONFIRMATION_LOOKBACK_MINUTES, CONFIRMATION_UNTIL_MINUTES, ISSUED_SENDING_MINUTES, MINUTES_PER_DAY, REMINDED_STATUSES, REMINDER_DAYS_AHEAD,
  REMINDER_TIMING, TRIGGERS, TRIGGER_FEATURE, TRIGGER_TEMPLATE_TYPE, AUTOMATIONS_ALL, dedupKey,
} from './communication.constants';
import { fromUnits, toUnits } from '../../shared/currency-context';

/**
 * 023 US2 / US6 (MVP v1.18 §13 rules 14–17, research R4/R5): the automatic messages. `runTick(now)` is run every minute
 * by the `communication:tick` job (`communication.queue.ts`) and by `scripts/communication-tick.ts --at <ISO>`; it reads
 * the truth again every time — the appointments, invoices and follow-ups as they stand, the automation settings, the
 * send window — so a cancel, a reschedule, a payment or a setting change needs no job bookkeeping.
 *
 * For each active organisation with a trigger on, while its local time is inside its send window (rule 16 — a message
 * due outside it waits, and is dropped once its own sending period has ended), each enabled trigger lists what is due,
 * builds the dedup key (rule 16) and hands it to `messageService.queueAutomatic` (channel order, consent, recipient,
 * template language, `skipped` with the reason — rule 17). The unique `dedup_key` makes two ticks at once create one
 * message (SC-002). Times use the organisation's time zone (`Organization.timezone`; branches have none).
 */

const MINUTE = 60_000;
/** An enabled automation always has `enabled_at`; a row without one (never expected) restricts nothing. */
const EPOCH = new Date(0);

type AutomationRow = communicationRepository.AutomationRow;
type Appointments = communicationRepository.AppointmentCandidate[];
type ReminderTrigger = keyof typeof REMINDER_TIMING;

/** One organisation as the tick sees it at `now`. */
export interface TickOrganization {
  id: string;
  timezone: string;
  /** The organisation's calendar day at `now` (`YYYY-MM-DD`) and the minutes since its local midnight. */
  today: string;
  minutes: number;
  /** Rule 16: `HH:mm`, local. */
  window_start: string;
  window_end: string;
  /** The triggers that are on. */
  automations: Map<MessageTrigger, AutomationRow>;
}

export interface TickResult {
  /** Organisations evaluated (a trigger on, inside their send window). */
  organizations: number;
  queued: number;
  skipped: number;
  /** T2-5 (§21 Comm-2): messages stored `failed` because the number or address on file is not usable. */
  failed: number;
  /** Messages another scheduler created first (the unique dedup key refused this tick's copy). */
  duplicates: number;
  /** Queued messages handed to the send queue again (research R4 recovery). */
  recovered: number;
  /** Daily-summary notifications created (rule 23 (c)). */
  notifications: number;
}

/** A message the tick would create: for whom, its dedup key, what it is about. */
interface Candidate {
  patient_id: string;
  dedup_key: string;
  related: { type: MessageRelatedType; id: string } | null;
  /** Rule 11: the overdue message's `invoice_amount` — the balances of the invoices reaching the mark, summed. */
  invoice_amount?: string;
}

const minutesLater = (instant: Date, minutes: number) => new Date(instant.getTime() + minutes * MINUTE);
const latest = (a: Date, b: Date) => (a > b ? a : b);

/** The instant a local `HH:mm` of a local day happens in a time zone. */
const instantOf = (day: string, hhmm: string, timeZone: string) => minutesLater(startOfDayInZone(day, timeZone), toMinutes(hhmm));

const enabledAt = (a: AutomationRow) => a.enabled_at ?? EPOCH;

/** Rule 16: automatic messages are created only while the local time is in [window_start, window_end). */
export const insideWindow = (org: Pick<TickOrganization, 'minutes' | 'window_start' | 'window_end'>): boolean =>
  org.minutes >= toMinutes(org.window_start) && org.minutes < toMinutes(org.window_end);

/** When today's send window opens: a day-based message (overdue, follow-up) is due then (rule 14 against `enabled_at`). */
export const windowOpensAt = (org: TickOrganization): Date => instantOf(org.today, org.window_start, org.timezone);

// ---- appointments (US2) ---------------------------------------------------------------------------------------

const startOf = (a: communicationRepository.AppointmentCandidate, timeZone: string) => instantOf(isoDate(a.date), a.start_time, timeZone);

const appointmentRef = (id: string) => ({ type: 'appointment' as const, id });

/**
 * *Confirmation* (rule 15, FR-015): an appointment booked scheduled or confirmed (not checked in — a walk-in), at or after
 * the trigger was switched on, within the last 2 days, while it is still more than 15 minutes away. One per appointment
 * (`conf:<appointment>`), so a rebooking is confirmed again.
 */
const confirmations = async (org: TickOrganization, automation: AutomationRow, now: Date): Promise<Candidate[]> => {
  const since = latest(enabledAt(automation), minutesLater(now, -CONFIRMATION_LOOKBACK_MINUTES));
  const rows = await communicationRepository.findAppointmentsBookedSince(org.id, REMINDED_STATUSES, since, parseDate(org.today));
  const until = minutesLater(now, CONFIRMATION_UNTIL_MINUTES);
  return rows
    .filter((a) => a.created_at <= now && startOf(a, org.timezone) > until)
    .map((a) => ({ patient_id: a.patient_id, dedup_key: dedupKey('appointment_confirmation', a.id), related: appointmentRef(a.id) }));
};

/**
 * *24-hour* and *2-hour reminders* (rule 15, FR-016): due 24 h / 2 h before the start, sent until 2 h / 15 min before it,
 * while the appointment is scheduled or confirmed (§21 #5 — a cancel, no-show or check-in stops it), only when it existed at
 * the due time (a booking after the mark gets no late reminder) and the due time is at or after the trigger was switched on
 * (§21 #11). One per patient and appointment day (`r24:<patient>:<date>:<start of their earliest appointment that day>` - E1, D19); the rows
 * come earliest first, so a patient's earlier appointment of the day is the one named (§21 #4). The key carries the earliest start, so an
 * appointment moved to another time (a new earliest start) is reminded afresh, while a second appointment later the same day is still not.
 */
const reminders = (trigger: ReminderTrigger, org: TickOrganization, automation: AutomationRow, now: Date, rows: Appointments): Candidate[] => {
  const { due, until } = REMINDER_TIMING[trigger];
  const on = enabledAt(automation);
  // E1 (D19): the earliest start of each patient's appointments on each day (HH:mm sorts as text) - part of the key.
  const earliest = new Map<string, string>();
  for (const a of rows) {
    const k = `${a.patient_id}|${isoDate(a.date)}`;
    const current = earliest.get(k);
    if (current === undefined || a.start_time < current) earliest.set(k, a.start_time);
  }
  return rows
    .filter((a) => {
      const start = startOf(a, org.timezone);
      const dueAt = minutesLater(start, -due);
      return dueAt <= now && now < minutesLater(start, -until) && a.created_at <= dueAt && dueAt >= on;
    })
    .map((a) => ({
      patient_id: a.patient_id,
      dedup_key: dedupKey(trigger, a.patient_id, isoDate(a.date), earliest.get(`${a.patient_id}|${isoDate(a.date)}`) as string),
      related: appointmentRef(a.id),
    }));
};

// ---- invoices and follow-ups (US6) ----------------------------------------------------------------------------

/**
 * *Invoice issued* (rule 15, FR-017): `offset_minutes` after the issue, only while the invoice is open with a patient
 * balance (paid at the desk within the delay → nothing), during the 24 hours after it is due, for a due time at or after
 * the trigger was switched on. One per patient and issue day (`inv:<patient>:<issue date>`), about the day's first invoice.
 */
const issuedInvoices = async (org: TickOrganization, automation: AutomationRow, now: Date): Promise<Candidate[]> => {
  const offset = automation.offset_minutes;
  const from = latest(minutesLater(enabledAt(automation), -offset), minutesLater(now, -(offset + ISSUED_SENDING_MINUTES)));
  const rows = await communicationRepository.findInvoicesIssuedBetween(org.id, invoiceService.OPEN_STATUSES, from, minutesLater(now, -offset));
  return rows.flatMap((i) =>
    i.issued_at
      ? [{ patient_id: i.patient_id, dedup_key: dedupKey('invoice_issued', i.patient_id, dateInZone(i.issued_at, org.timezone)), related: { type: 'invoice' as const, id: i.id } }]
      : []
  );
};

/**
 * *Invoice overdue* (rule 15, FR-018): on the day an open invoice with a patient balance is `offset_minutes / 1440` days
 * past its due date. One message per patient that day (`od:<patient>:<today>`) about every invoice of theirs reaching the
 * mark: `invoice_amount` is the sum of their patient balances (rule 11 — the patient's share only), the message is about
 * the invoice when there is one. Day-based: nothing on a day whose window opened before the trigger was switched on.
 */
const overdueInvoices = async (org: TickOrganization, automation: AutomationRow): Promise<Candidate[]> => {
  if (windowOpensAt(org) < enabledAt(automation)) return [];
  const days = Math.round(automation.offset_minutes / MINUTES_PER_DAY);
  const rows = await communicationRepository.findInvoicesDueOn(org.id, invoiceService.OPEN_STATUSES, parseDate(addDays(org.today, -days)));
  const byPatient = new Map<string, communicationRepository.InvoiceCandidate[]>();
  for (const invoice of rows) byPatient.set(invoice.patient_id, [...(byPatient.get(invoice.patient_id) ?? []), invoice]);
  return [...byPatient].map(([patient_id, invoices]) => ({
    patient_id,
    dedup_key: dedupKey('invoice_overdue', patient_id, org.today),
    related: invoices.length === 1 ? { type: 'invoice' as const, id: invoices[0].id } : null,
    invoice_amount: fromUnits(invoices.reduce((sum, i) => sum + toUnits(i.patient_balance.toString()), 0)),
  }));
};

/**
 * *Follow-up due* (rule 15, FR-019): on the follow-up date of a completed visit asking for one, unless the follow-up is
 * done or booked — the follow-up list's *Not booked* rule (`followUpService.dueFollowUps`: no scheduled or confirmed
 * appointment of the patient with the visit's provider from that day on, no later completed visit with them). One per
 * patient and date (`fu:<patient>:<follow-up date>`). Day-based, as the overdue reminder.
 */
const followUps = async (org: TickOrganization, automation: AutomationRow): Promise<Candidate[]> => {
  if (windowOpensAt(org) < enabledAt(automation)) return [];
  const rows = await followUpService.dueFollowUps(org.id, org.today);
  return rows.map((row) => ({
    patient_id: row.patient.id,
    dedup_key: dedupKey('follow_up_due', row.patient.id, row.follow_up_date ?? org.today),
    related: { type: 'encounter' as const, id: row.id },
  }));
};

const candidatesOf = async (trigger: MessageTrigger, org: TickOrganization, automation: AutomationRow, now: Date, upcoming: () => Promise<Appointments>): Promise<Candidate[]> => {
  switch (trigger) {
    case 'appointment_confirmation':
      return confirmations(org, automation, now);
    case 'appointment_reminder_24h':
    case 'appointment_reminder_2h':
      return reminders(trigger, org, automation, now, await upcoming());
    case 'invoice_issued':
      return issuedInvoices(org, automation, now);
    case 'invoice_overdue':
      return overdueInvoices(org, automation);
    case 'follow_up_due':
      return followUps(org, automation);
  }
};

// ---- creating the messages ------------------------------------------------------------------------------------

/**
 * Creates one trigger's messages (rules 16–17). A candidate whose dedup key already has a message is passed over before
 * anything is rendered, and a key is tried once per batch (the first candidate wins — the earliest appointment). The rest
 * go through `queueAutomatic`, whose insert on the unique `dedup_key` turns a concurrent scheduler's copy into a
 * `duplicate`. Queued ids are collected for one enqueue per organisation; one failing candidate never stops the others.
 */
const deliver = async (
  org: TickOrganization, trigger: MessageTrigger, automation: AutomationRow, candidates: Candidate[], now: Date, result: TickResult, ids: string[]
) => {
  if (candidates.length === 0) return;
  const existing = await messageService.existingDedupKeys(candidates.map((c) => c.dedup_key));
  const tried = new Set<string>();
  for (const candidate of candidates) {
    if (existing.has(candidate.dedup_key) || tried.has(candidate.dedup_key)) continue;
    tried.add(candidate.dedup_key);
    try {
      const outcome = await messageService.queueAutomatic(
        {
          organization_id: org.id,
          patient_id: candidate.patient_id,
          trigger,
          template_type: TRIGGER_TEMPLATE_TYPE[trigger],
          dedup_key: candidate.dedup_key,
          channels: automation.channels,
          related: candidate.related,
          invoice_amount: candidate.invoice_amount,
        },
        now,
        { enqueue: false }
      );
      if (outcome.status === 'queued') {
        ids.push(outcome.message_id);
        result.queued += 1;
      } else if (outcome.status === 'skipped') {
        result.skipped += 1;
      } else if (outcome.status === 'failed') {
        result.failed += 1;
      } else if (outcome.status === 'duplicate') {
        result.duplicates += 1;
      }
    } catch (err) {
      logger.error('Automatic message could not be created', { trigger, dedup_key: candidate.dedup_key, error: (err as Error).message });
    }
  }
};

const tickOrganization = async (org: TickOrganization, now: Date, result: TickResult) => {
  if (!insideWindow(org)) return;
  result.organizations += 1;
  // Both reminders read the same appointments (today … today + 2): loaded once, when the first of them is on.
  let appointments: Appointments | null = null;
  const upcoming = async () =>
    (appointments ??= await communicationRepository.findAppointmentsBetween(
      org.id, REMINDED_STATUSES, parseDate(org.today), parseDate(addDays(org.today, REMINDER_DAYS_AHEAD))
    ));
  const ids: string[] = [];
  const { features } = await entitlementService.resolve(org.id);
  try {
    for (const trigger of TRIGGERS) {
      const automation = org.automations.get(trigger);
      // Off, or none of its channels set up on this server (rule 14) — nothing could be created.
      if (!automation) continue;
      // 028: the plan (or a switch) leaves this group of automations out.
      if (!features.includes(TRIGGER_FEATURE[trigger])) continue;
      let anyChannel = false;
      for (const channel of automation.channels) if (await isChannelAvailable(org.id, channel)) { anyChannel = true; break; }
      if (!anyChannel) continue;
      try {
        await deliver(org, trigger, automation, await candidatesOf(trigger, org, automation, now, upcoming), now, result, ids);
      } catch (err) {
        logger.error('Automatic trigger failed', { organization_id: org.id, trigger, error: (err as Error).message });
      }
    }
  } finally {
    await enqueueQuietly(ids, org.id);
  }
};

const tickOrganizationOf = (row: communicationRepository.AutomatedOrganization, now: Date): TickOrganization => {
  const { date, minutes } = zonedDateTime(now, row.timezone);
  return {
    id: row.id,
    timezone: row.timezone,
    today: date,
    minutes,
    window_start: row.message_window_start,
    window_end: row.message_window_end,
    automations: new Map(row.message_automations.map((a) => [a.trigger, a])),
  };
};

// ---- the daily summary of failed automatic messages (US7) -----------------------------------------------------

/** Who gets the summary (rule 23 (c)): the holders of Message Templates Write — Owner and Admin by default. */
const SUMMARY_GRANT = { resource: 'message_templates', action: 'write' } as const;

/** Set once an organisation's summary of a day is done, so the rest of the day's ticks skip it (kept 2 days). */
const SUMMARY_MARK_SECONDS = 2 * 24 * 60 * 60;
const summaryMarkKey = (organization_id: string, day: string) => `comm:failed-summary:${organization_id}:${day}`;

/**
 * One organisation's summary of `day`: the automatic messages created that day (local) that failed, counted per branch,
 * to the grant holders of that branch — the message log they open is their branch's (FR-025), so the number they read
 * is the number of rows its link shows. 047 (MVP v1.45 §6 rule 35): "of that branch" = its members (assigned, or their default). Nothing for a branch without a failure. Returns the notifications created.
 */
const summarise = async (org: communicationRepository.ActiveOrganization, day: string): Promise<number> => {
  const failedByBranch = await messageService.failedAutomaticByBranch(
    org.id, startOfDayInZone(day, org.timezone), startOfDayInZone(addDays(day, 1), org.timezone)
  );
  if (failedByBranch.size === 0) return 0;
  const holders = await permissionService.holdersOf(org.id, SUMMARY_GRANT.resource, SUMMARY_GRANT.action);
  let created = 0;
  for (const [branch_id, count] of failedByBranch) {
    const members = new Set(await branchService.branchMemberIds(branch_id));
    const users = holders.filter((h) => members.has(h.id)).map((h) => h.id);
    if (count > 0 && users.length > 0) created += await notificationService.notifyFailedSummary(users, org.id, day, count);
  }
  return created;
};

/**
 * Rule 23 (c), research R11: once a day, at the first tick inside an organisation's send window, the number of its
 * automatic messages of the day before (its local calendar day — a full day, whose failures are all known by the next
 * morning) that failed, to each active holder of Message Templates Write. Every active organisation is looked at, not
 * only those with a trigger on (yesterday's failures outlive a trigger switched off this morning). At most one per user
 * and day (`event_key`, the partial UNIQUE); a day without a failure sends nothing. A Redis mark keeps the rest of the
 * day's ticks from counting again; without Redis the count is simply repeated (still one notification).
 */
export const runFailedSummaries = async (now: Date = new Date()): Promise<number> => {
  let created = 0;
  for (const org of await communicationRepository.findActiveOrganizations()) {
    const { date, minutes } = zonedDateTime(now, org.timezone);
    if (!insideWindow({ minutes, window_start: org.message_window_start, window_end: org.message_window_end })) continue;
    const day = addDays(date, -1);
    // 028: the daily failed summary belongs to the full set of automations.
    if (!(await entitlementService.hasFeature(org.id, AUTOMATIONS_ALL))) continue;
    try {
      await asOrganization(org.id, () =>
        remember(summaryMarkKey(org.id, day), SUMMARY_MARK_SECONDS, async () => {
          created += await summarise(org, day);
          return true;
        })
      );
    } catch (err) {
      logger.error('Failed-messages summary could not be created', { organization_id: org.id, day, error: (err as Error).message });
    }
  }
  return created;
};

/**
 * One evaluation of every automatic trigger (research R4/R5). First the queued messages whose send job was lost (a
 * crash, Redis unavailable at the insert) are handed to the send queue again — within a minute, not only at boot — then
 * each organisation is evaluated, then the daily summaries of failed automatic messages are written (rule 23 (c)). Safe
 * to run twice at once (SC-002); a reminder is created by the first tick after its due time inside the window (SC-003).
 */
export const runTick = async (now: Date = new Date()): Promise<TickResult> => {
  const result: TickResult = { organizations: 0, queued: 0, skipped: 0, failed: 0, duplicates: 0, recovered: 0, notifications: 0 };
  try {
    result.recovered = await recoverQueued(now);
  } catch (err) {
    logger.warn('Queued messages could not be re-enqueued', { error: (err as Error).message });
  }
  for (const row of await communicationRepository.findAutomatedOrganizations()) {
    const org = tickOrganizationOf(row, now);
    try {
      await asOrganization(org.id, () => tickOrganization(org, now, result));
    } catch (err) {
      logger.error('Communication tick failed for an organisation', { organization_id: org.id, error: (err as Error).message });
    }
  }
  try {
    result.notifications = await runFailedSummaries(now);
  } catch (err) {
    logger.error('Failed-messages summaries could not be evaluated', { error: (err as Error).message });
  }
  return result;
};

export interface CleanupResult {
  /** Read notifications deleted (rule 23). */
  notifications: number;
  /** 079 (#270): claim and lock rows whose retention had passed, deleted (the claims among them are what a new claim needs). */
  swept: number;
}

/**
 * The daily `communication:cleanup` job (research R4). Messages are never deleted (they are part of the patient's file);
 * read notifications created more than 90 days ago are (rule 23, FR-033 — not medical records); unread ones are kept.
 */
export const runCleanup = async (now: Date = new Date()): Promise<CleanupResult> => {
  // 028: the cleanup is per organisation (row-level security), listed through the bypass client.
  let notifications = 0;
  for (const org of await organizationsForJob({ select: { id: true } })) {
    notifications += await asOrganization(org.id, () => notificationService.deleteExpired(now));
  }
  // 079 (#269): the queues that fail in bulk keep their dead-letter set bounded by count as well as by time - the bound BullMQ's `removeOnFail` gave them and
  // pg-boss cannot express. The hosted profile is already bounded and `trimDeadLetter` is a no-op there.
  for (const base of TRIMMED_QUEUES) {
    await trimDeadLetter(base).catch((err: unknown) => logger.warn('Dead-letter trim failed', { queue: base, error: (err as Error).message }));
  }
  // 079 (#270): the claims and locks whose retention has passed. An expired lock row is harmless (it is taken over anyway); an expired claim row is the reason the
  // sweep exists - a claim is never taken over, so deleting the row is the only thing that lets a genuinely new claim be made after its retention window.
  const swept = await sweepExpired().catch((err: unknown) => {
    logger.warn('Lock and claim sweep failed', { error: (err as Error).message });
    return 0;
  });
  return { notifications, swept };
};

/** The queues whose dead-letter set is trimmed daily (the ones that fail in bulk when something is wrong). */
const TRIMMED_QUEUES = ['messages', 'communication', 'campaigns', 'patient-imports'] as const;
