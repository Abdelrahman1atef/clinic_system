import { logger } from '../../config/logger';
import { logEvent } from './events';
import { errorFields } from './error-fields';

/** 029 (R9, FR-008): caps how long a crash waits for the transport to flush before exiting anyway. */
const FLUSH_TIMEOUT_MS = 2000;

let crashing: Promise<void> | undefined;

/** Test-only: clears the "a crash is already exiting" latch between tests. */
export const resetCrashStateForTest = (): void => {
  crashing = undefined;
};

/** Waits for winston's console transport to flush. The caller races this against its own timeout. */
const flushLogger = (): Promise<void> =>
  new Promise((resolve) => {
    logger.on('finish', resolve);
    logger.end();
  });

/** Resolves after `ms`, whatever else is pending — the shared cap wrapped around any flush function. */
const withTimeout = (fn: () => Promise<void>, ms: number): Promise<void> =>
  new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    setTimeout(done, ms).unref?.();
    void fn().then(done);
  });

export interface ProcessHandlerDeps {
  flush?: () => Promise<void>;
  exit?: (code: number) => never;
}

/**
 * 029 (R9, FR-008): logs the crash once with its stack, then waits for the log line to leave the process (capped at
 * 2 s) before exiting — so the last line is never lost to a rotation or timing race. Two crashes racing each other
 * log twice but exit once (`crashing` guards the shared flush/exit tail).
 */
export const onUncaughtException = (err: unknown, deps: ProcessHandlerDeps = {}): Promise<void> => {
  const flush = deps.flush ?? flushLogger;
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  logEvent('process.crashed', { ...errorFields(err) });
  if (!crashing) {
    crashing = withTimeout(flush, FLUSH_TIMEOUT_MS).then(() => {
      exit(1);
    });
  }
  return crashing;
};

/**
 * 029 (R9): logged with its stack but never stops the process — a stray rejection must not turn into an outage; the
 * alert on `process.*` events catches it.
 */
export const onUnhandledRejection = (reason: unknown): void => {
  logEvent('process.unhandled_rejection', { ...errorFields(reason) });
};
