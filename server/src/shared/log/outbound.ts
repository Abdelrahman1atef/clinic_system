import { logEvent } from './events';
import { errorFields } from './error-fields';

/** 029 (R12, FR-010): the outside services a call may target — never a URL, a recipient or a file key. */
export type OutboundTarget =
  | 'whatsapp'
  | 'meta_graph'
  | 'sms_gateway'
  | 'smtp'
  | 's3'
  | 'error_tracking'
  | 'payment_gateway'
  | 'einvoicing'
  | 'dns'
  /** #702: Google's published signing certificates, read when a Firebase ID token is verified. */
  | 'google_identity';

interface TimedCallOptions {
  /** Storage reads are frequent and uninteresting at the pilot's volume — logged at `debug` on success. */
  level?: 'info' | 'debug';
}

const isTimeout = (err: unknown): boolean => {
  const code = (err as { code?: unknown })?.code;
  const name = (err as { name?: unknown })?.name;
  return code === 'ETIMEDOUT' || code === 'ECONNABORTED' || name === 'AbortError' || name === 'TimeoutError';
};

/**
 * 029 (R12, FR-010): wraps a call to an outside service with one `outbound.call` line — target, operation, outcome
 * (`ok` / `error` / `timeout`), duration and, on failure, the error fields. Never the URL's query, a request or
 * response body, a recipient or a file key. Rethrows whatever `fn` threw once the line is written.
 */
export const timedCall = async <T>(target: OutboundTarget, operation: string, fn: () => Promise<T>, options: TimedCallOptions = {}): Promise<T> => {
  const startedAt = process.hrtime.bigint();
  const ms = () => Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
  try {
    const result = await fn();
    logEvent('outbound.call', { target, operation, outcome: 'ok', ms: ms() }, options.level ?? 'info');
    return result;
  } catch (err) {
    const outcome = isTimeout(err) ? 'timeout' : 'error';
    logEvent('outbound.call', { target, operation, outcome, ms: ms(), ...errorFields(err) }, 'warn');
    throw err;
  }
};
