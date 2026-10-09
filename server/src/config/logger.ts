import winston from 'winston';
import { env, isProduction, isTest } from './env';
import { redact } from '../shared/redact';
import { currentContext } from '../shared/request-context';

/**
 * 026 (R14, FR-019): every log line carries the request's reference, organisation and user (when known), and every
 * field is redacted before it leaves the process — no password, token, cookie, phone, national id, e-mail or
 * clinical text ever reaches a transport.
 */
const withContext = winston.format((info) => {
  const ctx = currentContext();
  if (ctx) {
    if (ctx.requestId) info.reference = ctx.requestId;
    if (ctx.organizationId) info.organization_id = ctx.organizationId;
    if (ctx.userId) info.user_id = ctx.userId;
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

/**
 * Structured application logger (spec §2 "Winston"). JSON lines in production for log shippers,
 * readable output in development, silent under test so suites stay quiet.
 */
export const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  silent: isTest && env.LOG_LEVEL !== 'debug',
  format: isProduction
    ? winston.format.combine(withContext(), winston.format.timestamp(), winston.format.errors({ stack: true }), redaction(), winston.format.json())
    : winston.format.combine(
        withContext(),
        winston.format.timestamp({ format: 'HH:mm:ss' }),
        winston.format.errors({ stack: true }),
        winston.format.colorize(),
        redaction(),
        winston.format.printf(({ level, message, timestamp, stack, ...meta }) => {
          const rest = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
          return `${timestamp} ${level}: ${stack ?? message}${rest}`;
        })
      ),
  transports: [new winston.transports.Console()],
});

export default logger;
