/**
 * 079 WP-07 T069-01: how long an in-flight record counts as somebody's work before it is read as a crash.
 *
 * One constant because two places now depend on the same ten minutes and they must not drift: a gateway event left `received` is reclaimed for handling
 * after it (`billing-webhook.repository.ts`), and a fulfilment attempt left `pending` is resumed by a retry after it. Both answer the same question - is
 * nobody working on this any more - and a second literal with the same value would be a comment that drifts silently.
 */
export const STALE_IN_FLIGHT_MS = 10 * 60 * 1000;
