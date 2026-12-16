import winston from 'winston';
import { env } from './env';
import { redact } from '../shared/redact';
import { currentContext } from '../shared/request-context';

/**
 * 026 (R14, FR-019): every log line carries the request's reference, organisation and user (when known), and every
 * field is redacted before it leaves the process — no password, token, cookie, phone, national id, e-mail or
 * clinical text ever reaches a transport.
 *
 * 029 (R2, R5, FR-002): plus the operator of a console request, the support-session marker and the reference of the
 * request that queued a job.
 */
const withContext = winston.format((info) => {
  const ctx = currentContext();
  if (ctx) {
    if (ctx.requestId) info.reference = ctx.requestId;
    if (ctx.originReference) info.origin_reference = ctx.originReference;
    if (ctx.organizationId) info.organization_id = ctx.organizationId;
    if (ctx.userId) info.user_id = ctx.userId;
    if (ctx.operatorId) info.operator_id = ctx.operatorId;
    if (ctx.supportSession) info.support_session = true;
  }
  return info;
});

/**
 * `redact()` builds a plain clone, which would otherwise drop the internal `LEVEL`/`MESSAGE` symbols winston and
 * its transports rely on — so the redacted values are written back onto the *same* info object instead of
 * returning a new one.
 */
const redaction = winston.format((info) => {
  const safe = redact(info) as Record<string, unknown>;
  for (const key of Object.keys(info)) delete (info as Record<string, unknown>)[key];
  Object.assign(info, safe);
  return info;
});

/** 029 (contracts/log-line.md rule 6): no line is longer than this many bytes. */
export const MAX_LINE_BYTES = 8192;

/** Never cut: what makes a line findable and countable. */
const CORE_FIELDS = new Set([
  'timestamp', 'level', 'message', 'service', 'env', 'version', 'reference', 'origin_reference', 'event', 'user_id',
  'organization_id', 'operator_id', 'support_session', 'synthetic', 'truncated', 'error_class', 'error_code',
]);

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');

/**
 * 029 (rule 6): a line over the cap loses its largest non-core fields first — a long string is cut to 200
 * characters, anything else becomes `[truncated]` — until it fits, and says so with `truncated: true`.
 */
const sizeCap = winston.format((info) => {
  const record = info as Record<string, unknown>;
  if (bytesOf(record) <= MAX_LINE_BYTES) return info;
  record.truncated = true;
  const largest = Object.keys(record)
    .filter((key) => !CORE_FIELDS.has(key))
    .sort((a, b) => bytesOf(record[b]) - bytesOf(record[a]));
  for (const key of largest) {
    const value = record[key];
    record[key] = typeof value === 'string' && value.length > 200 ? `${value.slice(0, 200)}…` : '[truncated]';
    if (bytesOf(record) <= MAX_LINE_BYTES) return info;
  }
  for (const key of largest) {
    record[key] = '[truncated]';
    if (bytesOf(record) <= MAX_LINE_BYTES) return info;
  }
  return info;
});

/**
 * Readable development layout — the same fields as the JSON line (029 R3), the message first and the rest after it.
 */
const pretty = winston.format.printf(({ level, message, timestamp, stack, service: _service, env: _env, version: _version, ...meta }) => {
  const rest = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  const frames = typeof stack === 'string' ? `\n${stack}` : '';
  return `${String(timestamp).slice(11, 23)} ${level}: ${message}${rest}${frames}`;
});

/**
 * Structured application logger (spec §2 "Winston"). One JSON object per line wherever `LOG_FORMAT=json` (staging,
 * production, tests), a readable layout in development. Every line carries `service`, `env` and `version` (029 R2).
 *
 * Under test the logger is not silenced, it is set to `error` (env.ts): a silenced logger is why an unexpected 500 in a
 * test arrived with no class, route or stack to read (#19), and the level is the honest way to keep the suite quiet -
 * a test that breaks something prints the line that says what, and nothing else does. `LOG_LEVEL=debug` still turns on
 * everything for one run.
 */
export const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  defaultMeta: { service: env.SERVICE_NAME, env: env.APP_ENV, version: env.APP_VERSION },
  format:
    env.LOG_FORMAT === 'json'
      ? winston.format.combine(withContext(), winston.format.timestamp(), redaction(), sizeCap(), winston.format.json())
      : winston.format.combine(withContext(), winston.format.timestamp(), redaction(), sizeCap(), winston.format.colorize(), pretty),
  transports: [new winston.transports.Console()],
});

export default logger;
