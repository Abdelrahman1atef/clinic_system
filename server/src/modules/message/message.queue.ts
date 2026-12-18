import { logger } from '../../config/logger';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { AppError } from '../../shared/errors';
import { prepareMessageGuard } from './message.episode';
import { createQueue, createWorker, queueName, JobDeferred, UnrecoverableError, type AppQueue, type AppWorker, type QueueJob } from '../../shared/queue';
import { runAsOrganization } from '../../shared/request-context';
import { withBypass } from '../../shared/bypass';
import { organizationsForJob } from '../../shared/jobs';
import { reportError } from '../../shared/error-tracking';
import { instrumentWorker, withJobContext } from '../../shared/log/jobs';
import { logEvent } from '../../shared/log/events';
import { CHANNEL_UNAVAILABLE, errorText } from '../../shared/channels';
import { driverForOrganization } from '../channel/channel.driver';
import { emitMessageFailure } from '../../shared/message-events';
import { personRef } from '../../shared/person';
import * as fairness from './message.fairness';
import * as consentService from '../consent/consent.service';
import * as messageRepository from './message.repository';
import { canRunJobs, statusOf } from '../../shared/tenant-status';
import { isUsableRecipient } from './message.recipient';
import { isoDate, startOfDayInZone, toMinutes } from '../../shared/time';
import {
  BACKOFF_DELAY_MS, EXPIRY_MS, FAIL, MAX_ATTEMPTS, RECOVERY_AGE_MS, SKIP, UPCOMING_APPOINTMENT_STATUSES, WORKER_CONCURRENCY, WORKER_LIMITER,
} from './message.constants';
import { nextOpening, windowOf } from './message.window';

/**
 * 023 research R4 (MVP v1.18 §13 rule 18, §21 #2–#3, #7): the send queue. One job per message (`jobId` = the message id,
 * so enqueueing twice is a no-op), 4 attempts with exponential backoff (1, 2, 4 minutes), 5 at a time, at most 20 provider
 * calls a second. The worker is started by `server.ts` only — under Jest nothing consumes the queue; tests call
 * `processMessage` directly with the memory driver.
 *
 * `processMessage` re-reads the row before every attempt, so the state at sending time wins (a message is normally sent once, but it is
 * not an at-most-once guarantee: a provider can accept a message and answer late or not at all - E1, audit C6-12 - which is why a
 * WhatsApp / SMS timeout is recorded as an unknown outcome instead of being retried): a message no longer queued is left alone; one that
 * waited longer than it stays worth sending (E1, MSG-03: 6 h automatic, 24 h manual or campaign), or whose appointment is gone, is
 * `skipped`; outside its send window the job waits for the window to open; an inactive patient or a channel the patient has opted out of since
 * → `skipped` (the consent applies at sending time, §21 #7); an unusable recipient → `failed` at once, one attempt
 * (§21 #2); a temporary provider error → `attempts` + 1 and rethrown (BullMQ retries); a permanent one, or the 4th
 * attempt → `failed` with the reason, and the sender of a manual message is told (`shared/message-events.ts`).
 */

export const MESSAGES_QUEUE = queueName('messages');
export const SEND_JOB = 'message:send';

/**
 * D2: `message.dispatch.failed` used to log `channel: 'unknown'` - the failed-job event has no row. The worker remembers each message's
 * channel while it works on it, and the event reads it back (bounded: the oldest entries go first).
 */
const channelByMessage = new Map<string, string>();
export const rememberChannel = (id: string, channel: string): void => {
  channelByMessage.set(id, channel);
  if (channelByMessage.size > 1000) channelByMessage.delete(channelByMessage.keys().next().value as string);
};
export const channelOfMessage = (id: string): string => channelByMessage.get(id) ?? 'unknown';

export interface SendJobData {
  id: string;
  /** 027: the organisation, for the fair-share priority and its in-flight count (absent on recovered jobs). */
  org?: string;
}

/** Research R4 job options (exported for the tests — SC-005). */
export const SEND_JOB_OPTIONS = {
  attempts: MAX_ATTEMPTS,
  backoff: { type: 'exponential', delay: BACKOFF_DELAY_MS },
  removeOnComplete: true,
  removeOnFail: 1000,
} as const;

let queue: AppQueue<SendJobData> | null = null;
let worker: AppWorker<SendJobData> | null = null;

/** Lazily created so importing the app never opens a queue connection by itself. */
export const messagesQueue = (): AppQueue<SendJobData> => {
  if (!queue) queue = createQueue<SendJobData>(MESSAGES_QUEUE, { ...SEND_JOB_OPTIONS });
  return queue;
};

/** Puts a queued message on the send queue (idempotent: the job id is the message id). */
export const enqueueMessage = (id: string, organization_id?: string): Promise<void> => enqueueMessages([id], organization_id);

/** Several at once (the scheduler); idempotent per id. */
export const enqueueMessages = async (ids: readonly string[], organization_id?: string): Promise<void> => {
  if (ids.length === 0) return;
  const q = messagesQueue();
  await q.waitUntilReady();
  const base = organization_id ? await fairness.reserve(organization_id, ids.length) : null;
  await q.addBulk(
    ids.map((id, i) => ({
      name: SEND_JOB,
      data: { id, ...(organization_id ? { org: organization_id } : {}) },
      options: { ...SEND_JOB_OPTIONS, jobId: id, ...(base === null ? {} : { priority: fairness.priorityFor(base, i) }) },
    }))
  );
};

/** Enqueues and never throws: the row is the truth — a message that could not be enqueued is picked up by the recovery. */
export const enqueueQuietly = async (ids: readonly string[], organization_id?: string): Promise<void> => {
  try {
    await enqueueMessages(ids, organization_id);
  } catch (err) {
    logger.warn('Messages queue unavailable — the messages stay queued until the next recovery', { count: ids.length, error: (err as Error).message });
  }
};

/** `deferred` (E1, MSG-03): outside its send window - the job waits until `retryAt` and the message stays queued, no attempt used. */
export type ProcessOutcome = 'sent' | 'skipped' | 'failed' | 'noop' | 'deferred';
export interface ProcessResult {
  outcome: ProcessOutcome;
  retryAt?: Date;
}

/** The stored text of a provider failure: a reason key the client translates, then the provider's own words. */
const failureText = (err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err);
  if (message === CHANNEL_UNAVAILABLE) return FAIL.channel_unavailable;
  return `${FAIL.provider}: ${errorText(message)}`;
};

const isTemporary = (err: unknown): boolean => {
  const flag = (err as { temporary?: unknown } | null)?.temporary;
  // A driver error says what it is; anything else (a bug, the database) is worth another try.
  return typeof flag === 'boolean' ? flag : true;
};

/**
 * Rule 23 (b): a manual message that finally failed is reported to its sender — never an automatic one, and never a
 * campaign message (024 MVP v1.19 §14 rule 17: its creator gets the campaign's one summary instead of one per failure).
 */
const reportFailure = async (row: messageRepository.SendingRow, error_message: string, now: Date) => {
  if (row.campaign_id !== null || row.trigger !== null || row.sent_by === null) return;
  await emitMessageFailure({
    message_id: row.id,
    organization_id: row.branch.organization_id,
    branch_id: row.branch_id,
    patient_id: row.patient_id,
    patient: { ...personRef(row.patient), patient_number: row.patient.patient_number },
    channel: row.channel,
    sent_by: row.sent_by,
    error_message,
    failed_at: now,
  });
};

const fail = async (row: messageRepository.SendingRow, now: Date, error_message: string, countAttempt = false): Promise<boolean> => {
  const moved = await messageRepository.markFailed(row.id, now, error_message, countAttempt);
  if (moved) await reportFailure(row, error_message, now);
  return moved;
};

/**
 * The approved WhatsApp template a message is sent as. A campaign message uses the name its campaign copied for the
 * message's language (024 FR-012 — the release added the opt-out line or not from that same copy); any other message
 * its template's name.
 */
const approvedTemplateName = (row: messageRepository.SendingRow): string | null => {
  if (row.campaign_id === null) return row.template?.whatsapp_template_name ?? null;
  const content = row.campaign?.content;
  const part = content && typeof content === 'object' && !Array.isArray(content) ? (content as Record<string, unknown>)[row.language] : null;
  const name = part && typeof part === 'object' ? (part as { whatsapp_template_name?: unknown }).whatsapp_template_name : null;
  return typeof name === 'string' && name.trim() !== '' ? name : null;
};

/**
 * Sends one message (research R4). Resolves with what happened; rejects with the provider's error for a temporary
 * failure that will be retried, and with an `UnrecoverableError` after a permanent failure or the last attempt (so
 * BullMQ does not retry it).
 */
export const processMessage = async (id: string, now: Date = new Date()): Promise<ProcessOutcome> => (await processMessageResult(id, now)).outcome;

/** Like `processMessage`, and says when a deferred message may be tried again (the worker moves its job to that time). */
export const processMessageResult = async (id: string, now: Date = new Date()): Promise<ProcessResult> => {
  // 028: the job knows only the message id — its owner is read through the bypass client, then the send runs as that organisation.
  const owner = await withBypass('message-owner', (client) => client.message.findUnique({ where: { id }, select: { organization_id: true } }), { job: false });
  if (!owner) return { outcome: 'noop' };
  return runAsOrganization(owner.organization_id, () => processOwnMessage(id, now));
};

/** E1 (MSG-03): the appointment start as an instant in the clinic's time zone. */
const appointmentStart = (appointment: { date: Date; start_time: string }, timeZone: string): Date =>
  new Date(startOfDayInZone(isoDate(appointment.date), timeZone).getTime() + toMinutes(appointment.start_time) * 60_000);

const processOwnMessage = async (id: string, now: Date): Promise<ProcessResult> => {
  const row = await messageRepository.findForSending(id);
  if (row) rememberChannel(id, row.channel);
  if (!row || row.status !== 'queued') return { outcome: 'noop' };
  const skipped = async (reason: string): Promise<ProcessResult> => ({ outcome: (await messageRepository.markSkipped(id, reason)) ? 'skipped' : 'noop' });

  // 027 (MVP v1.22 §25 P11): a suspended or cancelled clinic sends nothing — what was queued before is marked skipped.
  if (!canRunJobs(await statusOf(row.branch.organization_id))) {
    return skipped(SKIP.organization_suspended);
  }
  if (row.patient.status !== 'active') {
    return skipped(SKIP.patient_inactive);
  }
  // E1 (audit MSG-03): what waited too long is not sent - an outage or a backlog must not turn into stale reminders.
  // Its age counts from the later of its creation and the moment the worker last put it off to a window's opening: the night between two windows is not
  // time it could have been sent in (a reminder made at 20:55 and deferred to 08:00 is as fresh at 08:00 as one made then); an outage is.
  const expiry = row.campaign_id !== null ? EXPIRY_MS.campaign : row.trigger !== null ? EXPIRY_MS.automatic : EXPIRY_MS.manual;
  const sendableSince = Math.max(row.created_at.getTime(), row.deferred_until?.getTime() ?? 0);
  if (now.getTime() - sendableSince > expiry) return skipped(SKIP.expired);
  // ... nor a reminder about an appointment that is cancelled, done, deleted or already under way.
  if (row.trigger?.startsWith('appointment_') && row.related_entity_type === 'appointment' && row.related_entity_id) {
    const appointment = await messageRepository.findAppointmentState(row.related_entity_id);
    const upcoming = appointment !== null
      && (UPCOMING_APPOINTMENT_STATUSES as readonly string[]).includes(appointment.status)
      && appointmentStart(appointment, row.organization.timezone).getTime() > now.getTime();
    if (!upcoming) return skipped(SKIP.appointment_changed);
  }

  // 024 (MVP v1.19 §14 rules 17–18, research R12): a campaign message waits on its campaign and on marketing consent.
  const campaignMessage = row.campaign_id !== null;
  if (campaignMessage && row.campaign?.status === 'cancelled') {
    return skipped(SKIP.campaign_cancelled);
  }
  const consent = await consentService.forPatient(row.patient_id);
  if (campaignMessage && !consent.marketing_opt_in) {
    return skipped(SKIP.marketing_opted_out);
  }
  if (!consentService.allowsChannel(consent, row.channel)) {
    return skipped(SKIP.opted_out);
  }
  if (!isUsableRecipient(row.channel, row.recipient)) {
    return { outcome: (await fail(row, now, FAIL.invalid_recipient, true)) ? 'failed' : 'noop' };
  }

  // E1 (MSG-03): the send window is asked again at sending time - an automatic message goes out inside the message window, a campaign message
  // inside the marketing window; outside it the job waits for the window to open (no attempt is used, the message stays queued).
  const window = windowOf(row, row.organization);
  const retryAt = window ? nextOpening(now, row.organization.timezone, window) : null;
  if (retryAt) {
    await messageRepository.markDeferred(id, retryAt);
    return { outcome: 'deferred', retryAt };
  }

  // The worker claims a manual send under the same authority as the request.
  // Automatic triggers and campaigns retain their own consent and state checks.
  let attempts: number | null;
  if (CARE_EPISODE_POLICY_MODE === 'strict' && !row.trigger && !campaignMessage &&
      (row.related_entity_type || row.related_entity_id)) {
    if (!row.sent_by || !row.related_entity_type || !row.related_entity_id) return skipped(SKIP.responsibility_changed);
    try {
      const guard = await prepareMessageGuard({ type: row.related_entity_type, id: row.related_entity_id }, row.patient_id,
        { id: row.sent_by, organization_id: row.branch.organization_id, branch_id: row.branch_id });
      if (!guard) return skipped(SKIP.responsibility_changed);
      attempts = await messageRepository.claimAttempt(id, (tx) => guard(tx, row.branch_id, row.organization.timezone));
    } catch (error) {
      if (error instanceof AppError && [403, 404, 409].includes(error.status)) return skipped(SKIP.responsibility_changed);
      throw error;
    }
  } else {
    attempts = await messageRepository.claimAttempt(id);
  }
  if (attempts === null) return { outcome: 'noop' };

  let result: { provider_message_id?: string | null };
  try {
    const template = approvedTemplateName(row);
    result = await (await driverForOrganization(row.branch.organization_id, row.channel)).send({
      id: row.id,
      channel: row.channel,
      recipient: row.recipient,
      subject: row.subject,
      body: row.body,
      language: row.language === 'en' ? 'en' : 'ar',
      whatsapp_template: row.channel === 'whatsapp' && template ? { name: template, parameters: [...row.template_params] } : null,
      ...(campaignMessage ? { marketing: true } : {}),
    });
  } catch (err) {
    // E1 (audit C6-12): a WhatsApp / SMS provider that did not answer in time may still have accepted the message, and neither has an
    // idempotency key - a retry could deliver it twice. The outcome is recorded as unknown and the message is not sent again by itself.
    const outcomeUnknown = (row.channel === 'whatsapp' || row.channel === 'sms') && (err as { code?: unknown } | null)?.code === 'timeout';
    const text = outcomeUnknown ? FAIL.outcome_unknown : failureText(err);
    if (!outcomeUnknown && isTemporary(err) && attempts < MAX_ATTEMPTS) {
      await messageRepository.recordError(id, text);
      throw err;
    }
    await fail(row, now, text);
    throw new UnrecoverableError(text);
  }
  // E1 (audit C6-12): the provider accepted the message. Writing that down is outside the provider `try` - a database error here must never be
  // classed as a temporary provider failure (the retry would send it again). It is retried briefly; if the row cannot be written the message stays
  // queued with its attempt counted and the job ends without another send (the id is logged for the operator).
  return { outcome: (await recordSent(id, now, result.provider_message_id ?? null)) ? 'sent' : 'noop' };
};

const RECORD_ATTEMPTS = 3;
const recordSent = async (id: string, now: Date, providerId: string | null): Promise<boolean> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await messageRepository.markSent(id, now, providerId);
    } catch (err) {
      if (attempt >= RECORD_ATTEMPTS) {
        logEvent('message.sent_unrecorded', { message_id: id, provider_message_id: providerId });
        throw new UnrecoverableError(`message ${id} was accepted by the provider but could not be recorded: ${(err as Error).message}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
};

/** Boot recovery (research R4): messages still queued 5 minutes after they were created are enqueued again. */
export const recoverQueued = async (now: Date = new Date()): Promise<number> => {
  // 028: one organisation at a time (row-level security); the fair-share priority needs the organisation anyway.
  let recovered = 0;
  for (const { id: organizationId } of await organizationsForJob({ select: { id: true } })) {
    const ids = await runAsOrganization(organizationId, () => messageRepository.findStaleQueued(new Date(now.getTime() - RECOVERY_AGE_MS), 1000));
    await enqueueMessages(ids);
    recovered += ids.length;
  }
  return recovered;
};

const run = async (job: QueueJob<SendJobData>): Promise<string> => {
  const result = await processMessageResult(job.data.id);
  if (result.outcome === 'deferred' && result.retryAt) {
    // E1 (MSG-03): outside its send window - the job sleeps until the window opens, and the attempt is not used. How a job is parked is the driver's business
    // (BullMQ's delayed set, or a re-send with `startAfter` in the database profile); the worker only says when.
    throw new JobDeferred(result.retryAt);
  }
  return result.outcome;
};

/** Starts the in-process send worker (server.ts) and re-enqueues what a crash left queued. */
export const startMessageWorker = async (): Promise<AppWorker<SendJobData>> => {
  if (!worker) {
    worker = instrumentWorker(
      createWorker<SendJobData>(MESSAGES_QUEUE, withJobContext(run), {
        concurrency: WORKER_CONCURRENCY,
        limiter: { ...WORKER_LIMITER },
        queueDefaults: { ...SEND_JOB_OPTIONS },
      }),
      'messages'
    );
    worker.on('completed', (job) => {
      if (job?.data.org) void fairness.release(job.data.org);
    });
    worker.on('failed', (job, err) => {
      // Only the final attempt (no retries left) is forwarded — every earlier retry is expected noise.
      const maxAttempts = job?.opts?.attempts ?? 1;
      const willRetry = (job?.attemptsMade ?? 0) < maxAttempts && !(err instanceof UnrecoverableError);
      if (job) logEvent('message.dispatch.failed', { message_id: job.data.id, channel: channelOfMessage(job.data.id), will_retry: willRetry });
      if (!willRetry) {
        if (job?.data.org) void fairness.release(job.data.org);
        void reportError(err ?? new Error('message job failed without an error'), { extra: { queue: 'message', jobId: job?.id } });
      }
    });
  }
  const recovered = await recoverQueued();
  if (recovered > 0) logger.info('Queued messages re-enqueued', { recovered });
  return worker;
};

/** Closes the worker and the queue (graceful shutdown and test teardown). */
export const closeMessages = async () => {
  const w = worker;
  const q = queue;
  worker = null;
  queue = null;
  await Promise.all([w?.close(), q?.close()]);
};
