/**
 * 029 (R10, FR-017): how an error appears on a log line — its class, a code when it has one, the first line of its
 * message cut to 200 characters and the stack *frames* only. Never the rest of the message: a Prisma validation
 * error's message embeds the call's arguments (patient fields), a provider error may echo a phone number, and a
 * stack's first line repeats the whole message. HTTP-client errors are described by method, host and status — never
 * the URL's path or query, the request or the response body.
 */
export interface ErrorFields {
  error_class: string;
  error_code?: string;
  error_message: string;
  stack?: string;
  /** Prisma: the constraint's field names (P2002 / P2003), never their values. */
  target?: string[];
  method?: string;
  host?: string;
  status?: number;
}

const MAX_MESSAGE = 200;
const MAX_FRAMES = 20;
const IDENTIFIER = /^[A-Za-z0-9_.:-]{1,64}$/;

const firstLine = (message: string): string => {
  const line = message.split('\n').map((part) => part.trim()).find((part) => part.length > 0) ?? '';
  // Prisma connection errors can echo a full datasource URI. Keep it useful for diagnosis without credentials.
  return line.replace(/([a-z][a-z0-9+.-]*:\/\/)[^@\s]+@/gi, '$1[REDACTED]@').slice(0, MAX_MESSAGE);
};

const framesOf = (stack: string | undefined): string | undefined => {
  if (!stack) return undefined;
  const frames = stack.split('\n').filter((line) => /^\s+at /.test(line)).slice(0, MAX_FRAMES);
  return frames.length ? frames.map((frame) => `    ${frame.trim()}`).join('\n') : undefined;
};

const codeOf = (err: Record<string, unknown>): string | undefined => {
  // Prisma engine initialization errors expose P1000/P1001/... as `errorCode`, unlike
  // known-request errors which use `code`. Preserve only the identifier so connection
  // failures are actionable without logging a datasource URL or other connection data.
  const candidates = [err.code, err.errorCode, (err.cause as Record<string, unknown> | undefined)?.code];
  const code = candidates.find((value) => typeof value === 'string' && IDENTIFIER.test(value));
  return code as string | undefined;
};

/** Prisma's `meta.target`: an index name or a list of column names — kept only when every entry is an identifier. */
const targetOf = (meta: unknown): string[] | undefined => {
  const target = (meta as { target?: unknown } | undefined)?.target;
  const names = typeof target === 'string' ? [target] : Array.isArray(target) ? target : [];
  const safe = names.filter((name): name is string => typeof name === 'string' && IDENTIFIER.test(name));
  return safe.length && safe.length === names.length ? safe : undefined;
};

interface HttpClientError {
  isAxiosError?: boolean;
  config?: { method?: string; url?: string; baseURL?: string };
  response?: { status?: number };
}

const httpFields = (err: HttpClientError): Pick<ErrorFields, 'method' | 'host' | 'status'> => {
  if (!err.isAxiosError && !(err.config && typeof err.config === 'object' && 'url' in err.config)) return {};
  const out: Pick<ErrorFields, 'method' | 'host' | 'status'> = {};
  if (err.config?.method) out.method = String(err.config.method).toUpperCase();
  try {
    if (err.config?.url) out.host = new URL(err.config.url, err.config.baseURL).host;
  } catch {
    // An unparsable address is left out rather than echoed.
  }
  if (typeof err.response?.status === 'number') out.status = err.response.status;
  return out;
};

export const errorFields = (err: unknown): ErrorFields => {
  if (!(err instanceof Error)) {
    return { error_class: err === null ? 'null' : typeof err, error_message: 'non-error value thrown' };
  }
  const record = err as unknown as Record<string, unknown>;
  const fields: ErrorFields = {
    error_class: err.constructor?.name && err.constructor.name !== 'Object' ? err.constructor.name : err.name || 'Error',
    error_message: firstLine(err.message ?? ''),
  };
  const code = codeOf(record);
  if (code) fields.error_code = code;
  const stack = framesOf(err.stack);
  if (stack) fields.stack = stack;
  if (fields.error_class.startsWith('PrismaClient')) {
    const target = targetOf(record.meta);
    if (target) fields.target = target;
  }
  Object.assign(fields, httpFields(err as HttpClientError));
  return fields;
};
