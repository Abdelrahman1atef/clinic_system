/**
 * 026 (R14, FR-019): a pure deep redactor for anything written to a log — request bodies, query strings, headers,
 * cookies, worker job data, error metadata. Never throws; never mutates its input.
 */

/** Keys whose value is always personal or secret, wherever they appear (any case, any nesting). */
const SENSITIVE_KEY =
  /pass|token|secret|authorization|cookie|phone|whatsapp|national_id|email|notes|complaint|diagnos|medical|allerg|medication|chronic|body/i;

const REDACTED = '[redacted]';
const MAX_STRING = 500;

const truncate = (value: string): string => (value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value);

/** `/api/v1/patients?q=secret` → `/api/v1/patients` — a log line never carries query values. */
export const stripQuery = (value: string): string => value.split('?')[0];

const redactValue = (value: unknown, seen: Set<unknown>): unknown => {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return truncate(value);
  if (typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);

  if (Array.isArray(value)) return value.map((item) => redactValue(item, seen));
  if (value instanceof Date) return value;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY.test(key)) {
      out[key] = REDACTED;
      continue;
    }
    if ((key === 'url' || key === 'path') && typeof val === 'string') {
      out[key] = stripQuery(val);
      continue;
    }
    out[key] = redactValue(val, seen);
  }
  return out;
};

/** Deep-walks `value`, replacing any key matching the sensitive pattern with `[redacted]` and stripping query
 * strings from `url`/`path`. Safe to call on anything (primitives, arrays, nested objects, circular references). */
export const redact = <T>(value: T): T => redactValue(value, new Set()) as T;
