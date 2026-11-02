import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import { logger } from '../../config/logger';
import { queueConnection, queueName } from '../../shared/queue';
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
import {
  BACKOFF_DELAY_MS, FAIL, MAX_ATTEMPTS, RECOVERY_AGE_MS, SKIP, WORKER_CONCURRENCY, WORKER_LIMITER,
} from './message.constants';

/**
 * 023 research R4 (MVP v1.18 §13 rule 18, §21 #2–#3, #7): the send queue. One job per message (`jobId` = the message id,
 * so enqueueing twice is a no-op), 4 attempts with exponential backoff (1, 2, 4 minutes), 5 at a time, at most 20 provider
 * calls a second. The worker is started by `server.ts` only — under Jest nothing consumes the queue; tests call
 * `processMessage` directly with the memory driver.
 *
 * `processMessage` re-reads the row before every attempt, so a message is sent at most once and the state at sending time
 * wins: a message no longer queued is left alone; an inactive patient or a channel the patient has opted out of since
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

let queue: Queue<SendJobData> | null = null;
let worker: Worker<SendJobData> | null = null;

/** Lazily created so importing the app never opens Redis connections by itself. */
export const messagesQueue = (): Queue<SendJobData> => {
  if (!queue) {
    queue = new Queue<SendJobData>(MESSAGES_QUEUE, { connection: queueConnection() });
  }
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
      opts: { ...SEND_JOB_OPTIONS, jobId: id, ...(base === null ? {} : { priority: fairness.priorityFor(base, i) }) },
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

export type ProcessOutcome = 'sent' | 'skipped' | 'failed' | 'noop';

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
export const processMessage = async (id: string, now: Date = new Date()): Promise<ProcessOutcome> => {
  // 028: the job knows only the message id — its owner is read through the bypass client, then the send runs as that organisation.
  const owner = await withBypass('message-owner', (client) => client.message.findUnique({ where: { id }, select: { organization_id: true } }), { job: false });
  if (!owner) return 'noop';
  return runAsOrganization(owner.organization_id, () => processOwnMessage(id, now));
};

const processOwnMessage = async (id: string, now: Date): Promise<ProcessOutcome> => {
  const row = await messageRepository.findForSending(id);
  if (row) rememberChannel(id, row.channel);
  if (!row || row.status !== 'queued') return 'noop';

  // 027 (MVP v1.22 §25 P11): a suspended or cancelled clinic sends nothing — what was queued before is marked skipped.
  if (!canRunJobs(await statusOf(row.branch.organization_id))) {
    return (await messageRepository.markSkipped(id, SKIP.organization_suspended)) ? 'skipped' : 'noop';
  }
  if (row.patient.status !== 'active') {
    return (await messageRepository.markSkipped(id, SKIP.patient_inactive)) ? 'skipped' : 'noop';
  }
  // 024 (MVP v1.19 §14 rules 17–18, research R12): a campaign message waits on its campaign and on marketing consent.
  const campaignMessage = row.campaign_id !== null;
  if (campaignMessage && row.campaign?.status === 'cancelled') {
    return (await messageRepository.markSkipped(id, SKIP.campaign_cancelled)) ? 'skipped' : 'noop';
  }
  const consent = await consentService.forPatient(row.patient_id);
  if (campaignMessage && !consent.marketing_opt_in) {
    return (await messageRepository.markSkipped(id, SKIP.marketing_opted_out)) ? 'skipped' : 'noop';
  }
  if (!consentService.allowsChannel(consent, row.channel)) {
    return (await messageRepository.markSkipped(id, SKIP.opted_out)) ? 'skipped' : 'noop';
  }
  if (!isUsableRecipient(row.channel, row.recipient)) {
    return (await fail(row, now, FAIL.invalid_recipient, true)) ? 'failed' : 'noop';
  }

  const attempts = await messageRepository.claimAttempt(id);
  if (attempts === null) return 'noop';

  try {
    const template = approvedTemplateName(row);
    const result = await (await driverForOrganization(row.branch.organization_id, row.channel)).send({
      id: row.id,
      channel: row.channel,
      recipient: row.recipient,
      subject: row.subject,
      body: row.body,
      language: row.language === 'en' ? 'en' : 'ar',
      whatsapp_template: row.channel === 'whatsapp' && template ? { name: template, parameters: [...row.template_params] } : null,
      ...(campaignMessage ? { marketing: true } : {}),
    });
    return (await messageRepository.markSent(id, now, result.provider_message_id ?? null)) ? 'sent' : 'noop';
  } catch (err) {
    const text = failureText(err);
    if (isTemporary(err) && attempts < MAX_ATTEMPTS) {
      await messageRepository.recordError(id, text);
      throw err;
    }
    await fail(row, now, text);
    throw new UnrecoverableError(text);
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

const run = (job: Job<SendJobData>) => processMessage(job.data.id);

/** Starts the in-process send worker (server.ts) and re-enqueues what a crash left queued. */
export const startMessageWorker = async (): Promise<Worker<SendJobData>> => {
  if (!worker) {
    worker = instrumentWorker(
      new Worker<SendJobData>(MESSAGES_QUEUE, withJobContext(run), { connection: queueConnection(), concurrency: WORKER_CONCURRENCY, limiter: { ...WORKER_LIMITER } }),
      'messages'
    );
    worker.on('completed', (job) => {
      if (job.data.org) void fairness.release(job.data.org);
    });
    worker.on('failed', (job, err) => {
      // Only the final attempt (no retries left) is forwarded — every earlier retry is expected noise.
      const maxAttempts = job?.opts?.attempts ?? 1;
      const willRetry = (job?.attemptsMade ?? 0) < maxAttempts && !(err instanceof UnrecoverableError);
      if (job) logEvent('message.dispatch.failed', { message_id: job.data.id, channel: channelOfMessage(job.data.id), will_retry: willRetry });
      if (!willRetry) {
        if (job?.data.org) void fairness.release(job.data.org);
        void reportError(err, { extra: { queue: 'message', jobId: job?.id } });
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
