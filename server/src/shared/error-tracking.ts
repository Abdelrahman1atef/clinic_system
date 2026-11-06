/**
 * 026 (D7, FR-020): an optional Sentry-compatible error-tracking destination (self-hosted included). `@sentry/node`
 * is imported lazily — only once, only when `ERROR_TRACKING_DSN` is configured — so a pilot that never sets one
 * never loads or initialises the SDK. Every event is scrubbed through `shared/redact.ts` before it leaves the
 * process; `error.middleware.ts` (5xx) and the queue workers' `failed` handlers report through this module, as
 * does `modules/client-error` for crashes the browser reports.
 */
import { env } from '../config/env';
import { logger } from '../config/logger';
import { redact } from './redact';
import { timedCall } from './log/outbound';

type SentryModule = typeof import('@sentry/node');

let sentryPromise: Promise<SentryModule | null> | null = null;

const loadSentry = (): Promise<SentryModule | null> => {
  if (!env.ERROR_TRACKING_DSN) return Promise.resolve(null);
  if (!sentryPromise) {
    sentryPromise = import('@sentry/node')
      .then((Sentry) => {
        Sentry.init({
          dsn: env.ERROR_TRACKING_DSN,
          environment: env.APP_ENV,
          // 029 (R2): ties a tracked event to the exact code that wrote it, same as every log line's `version`.
          release: env.APP_VERSION,
          // FR-020: personal data scrubbed before anything leaves the process — the same redactor as the logs.
          beforeSend: (event) => redact(event) as typeof event,
        });
        return Sentry;
      })
      .catch((err: unknown) => {
        logger.warn('Error tracking SDK failed to load', { error: err instanceof Error ? err.message : String(err) });
        return null;
      });
  }
  return sentryPromise;
};

/**
 * SEC-11: `@sentry/node` 11 takes about 0.4 s to initialise (8.x took 15 ms; measured on this code, the same with every option that skips parts of the setup),
 * and `init` runs on the event loop. Without a destination configured nothing is loaded (no cost at all); with one, the SDK is warmed up once at start, in the
 * background, so the first 5xx of an incident does not pay it. Never throws.
 */
export const warmErrorTracking = async (): Promise<void> => {
  if (!env.ERROR_TRACKING_DSN) return;
  await loadSentry();
};

export interface ErrorContext {
  /** The same reference shown to the user and written to the log line (R13). */
  reference?: string;
  route?: string;
  organizationId?: string;
  userId?: string;
  extra?: Record<string, unknown>;
}

/**
 * Forwards `error` to the configured tracker, tagged with the reference and scrubbed; a no-op — and no SDK import
 * — when `ERROR_TRACKING_DSN` is empty. Never throws and never rejects: a tracking outage must not affect the
 * request or job it is reporting on, so every caller fires this without awaiting it.
 */
export const reportError = async (error: Error, context: ErrorContext = {}): Promise<void> => {
  if (!env.ERROR_TRACKING_DSN) return;
  try {
    await timedCall('error_tracking', 'capture', async () => {
      const Sentry = await loadSentry();
      if (!Sentry) return;
      Sentry.withScope((scope) => {
        if (context.reference) scope.setTag('reference', context.reference);
        if (context.route) scope.setTag('route', redact(context.route));
        if (context.organizationId) scope.setTag('organization_id', context.organizationId);
        if (context.userId) scope.setUser({ id: context.userId });
        if (context.extra) scope.setExtras(redact(context.extra));
        Sentry.captureException(error);
      });
    });
  } catch (err) {
    logger.warn('Error tracking forward failed', { error: err instanceof Error ? err.message : String(err) });
  }
};
