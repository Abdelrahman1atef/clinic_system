import { TemporaryChannelError } from './types';

/** 023 research R3: a provider that does not answer within 10 seconds is treated as a temporary failure. */
export const CHANNEL_TIMEOUT_MS = 10_000;

export interface JsonReply {
  status: number;
  ok: boolean;
  /** The parsed JSON body, or `null` when the body is empty or not JSON. */
  body: unknown;
}

/**
 * POSTs JSON with the global `fetch` (Node 24 — no SDK) and a 10 s timeout. A network error or the timeout throws a
 * TemporaryChannelError; any HTTP answer is returned for the driver to classify.
 */
export const postJson = async (url: string, payload: unknown, headers: Record<string, string>): Promise<JsonReply> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHANNEL_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: response.status, ok: response.ok, body };
  } catch (err) {
    if (controller.signal.aborted) throw new TemporaryChannelError(`No answer within ${CHANNEL_TIMEOUT_MS / 1000} s`, 'timeout');
    throw new TemporaryChannelError(`Network error: ${(err as Error).message}`, 'network');
  } finally {
    clearTimeout(timer);
  }
};

/** HTTP statuses worth retrying (rule 18): rate limited, or a provider-side error. */
export const isTemporaryStatus = (status: number): boolean => status === 429 || status >= 500;
