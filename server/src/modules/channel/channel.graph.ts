import { env } from '../../config/env';
import { safeRequest, type SafeRequestOptions, type SafeResponse } from '../../shared/http-guard';
import { timedCall } from '../../shared/log/outbound';

/**
 * 027 (research R6, R7): every call to Meta's Graph API from the platform — token exchange, subscribing the app,
 * registering the number, reading its display number, verifying a token. They all go through the SSRF-safe client; the
 * host is the fixed Graph host, never a value a clinic typed. Tests replace the transport with a script.
 */
export const GRAPH_HOST = 'https://graph.facebook.com';

type Transport = (options: SafeRequestOptions) => Promise<SafeResponse>;
let transport: Transport = (options) => safeRequest(options);

/** Test seam: replace (or, with no argument, restore) the transport the Graph calls use. */
export const setGraphTransport = (next?: Transport): void => {
  transport = next ?? ((options) => safeRequest(options));
};

export interface GraphReply {
  status: number;
  ok: boolean;
  body: Record<string, unknown>;
}

export const graph = async (method: 'GET' | 'POST', path: string, options: { token?: string; query?: Record<string, string>; body?: unknown } = {}): Promise<GraphReply> => {
  const query = options.query ? `?${new URLSearchParams(options.query).toString()}` : '';
  const response = await timedCall('meta_graph', method.toLowerCase(), () =>
    transport({
      url: `${GRAPH_HOST}/${env.META_GRAPH_VERSION}${path}${query}`,
      method,
      headers: { Accept: 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}), ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  );
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(response.body) as unknown;
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: response.status, ok: response.status >= 200 && response.status < 300, body };
};

/** The provider's own words for a failed call, trimmed (never a token). */
export const graphErrorText = (reply: GraphReply): string => {
  const error = (reply.body.error ?? {}) as { message?: unknown; code?: unknown };
  return [`Meta ${error.code ?? reply.status}`, typeof error.message === 'string' ? error.message : ''].filter(Boolean).join(': ').slice(0, 300);
};
