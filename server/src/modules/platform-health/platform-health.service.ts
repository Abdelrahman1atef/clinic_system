import { checkReadiness } from '../../shared/health';
import { errorsLastHour, recentWebhookErrors } from '../../shared/platform-errors';
import { queueCounts, retryFailedJobs } from '../../shared/queue';
import { notFound } from '../../shared/errors';
import * as repo from './platform-health.repository';

const DAY_MS = 24 * 60 * 60 * 1000;

/** `GET /health` (MVP v1.22 §25 P27): readiness parts, queue depths, webhook problems, failed messages per clinic. */
export const overview = async (now: Date = new Date()) => {
  const failing = await checkReadiness();
  const [queues, webhook_errors, failed_messages, errors] = await Promise.all([
    queueCounts(),
    recentWebhookErrors(),
    repo.failedMessagesLastDay(new Date(now.getTime() - DAY_MS)),
    errorsLastHour(now),
  ]);
  return {
    checked_at: now.toISOString(),
    parts: { database: !failing.includes('database'), redis: !failing.includes('redis'), storage: !failing.includes('storage') },
    queues,
    webhook_errors: webhook_errors.slice(0, 20),
    failed_messages,
    errors_last_hour: errors,
  };
};

/** `POST /queues/:name/retry-failed`: up to 500 failed jobs go back to waiting. */
export const retryFailed = async (name: string) => {
  const retried = await retryFailedJobs(name, 500);
  if (retried < 0) throw notFound('errors.not_found');
  return { queue: name, retried };
};
