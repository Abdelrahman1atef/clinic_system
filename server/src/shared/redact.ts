/**
 * 026 (R14, FR-019): a pure deep redactor for anything written to a log — request bodies, query strings, headers,
 * cookies, worker job data, error metadata. Never throws; never mutates its input.
 *
 * 029 (R13, FR-012): two passes, keys first and then values. A key that names a secret or a personal attribute (any
 * case, any depth) loses its value; every remaining string leaf — `message` included — is scanned for e-mail
 * addresses, phone numbers, national ids, card numbers, JWTs and URL token parameters, which become
 * `[redacted:<kind>]`. The value pass is the second line of defence: a log message is always a literal and personal
 * values never belong in a field (the architecture tests enforce both).
 */

/**
 * Keys whose value is always personal or secret, wherever they appear (any case, any nesting). Bare words that would
 * hit harmless keys (`error_code`, `text_direction`) are anchored.
 */
const SENSITIVE_KEY = new RegExp(
  [
    // 026
    'pass', 'token', 'secret', 'authorization', 'cookie', 'phone', 'whatsapp', 'national_id', 'email', 'notes', 'complaint',
    'diagnos', 'medical', 'allerg', 'medication', 'chronic', 'body',
    // 029 (R13): message content and recipients, one-time / recovery / hand-off codes, payment data, credentials, names
    'recipient', '^to$', 'subject', '^text$', '^html$', 'content', 'preview', '^code$', 'otp', 'recovery', 'hand_?off',
    'card', 'cvv', 'iban', 'api_?key', 'credential', 'first_name', 'last_name', 'middle_name', 'full_name', 'name_ar',
    'patient_name', '^patient_number$', 'contact_name', 'address', 'date_of_birth', 'dob', 'birth',
    // Audit C4-19: clinical and financial free text the list above missed - the singular note (derm `note`, `dermoscopy_note`, `financial_note`),
    // every `*_reason` (cancel, unpaid admission, clinical, reversal - a bare `reason` stays: sign-in and access events use it as a code), a
    // description, and a guardian's name (058).
    '^note$', '_note$', '_reason$', '^description$', 'giver_name',
    // 063: e-invoicing material - the clinic's signing key, certificate secrets, certificate requests and the unit's sealed boxes never reach a log.
    'private_?key', 'csid', '_secret', 'secret_box', '^csr', 'csr_pem', 'certificate', 'key_box',
  ].join('|'),
  'i'
);

/**
 * A bare `name` is a harmless key on its own (a service's, a clinic's, a role's) but a person's name when it sits inside an object that names a person
 * (`{ patient: { name } }`, `{ guardian: { name } }`) - found by SEC-11's real-SDK test: the nested patient's name reached the error tracker. Matched against the
 * key of the object that holds it, in any case, as a whole word or a `_`-joined part.
 */
const PERSON_OBJECT_KEY = /(^|_)(patient|person|user|member|guardian|contact|staff|doctor|provider|owner|customer|client|beneficiary|insured|giver|consenter|registrant|attendee|requester|recorder|receiver)s?($|_)/i;

/**
 * Keys whose values are identifiers or line metadata, never personal values: not value-scanned, so an all-digit job id
 * or revision is never mistaken for a phone number (a key that names a personal attribute is still masked above).
 */
const NO_VALUE_SCAN_KEY = /(^|_)id$|^(timestamp|level|service|env|version|reference|origin_reference|event)$/i;

const REDACTED = '[redacted]';
const MAX_STRING = 500;
/** A stack keeps its frames only (R10) — room for the application frames below a library's own. */
const MAX_STACK = 2000;

const truncate = (value: string, max: number = MAX_STRING): string => (value.length > max ? `${value.slice(0, max)}…` : value);

/** `/api/v1/patients?q=secret` → `/api/v1/patients` — a log line never carries query values. */
export const stripQuery = (value: string): string => value.split('?')[0];

/** Luhn checksum over the digits of `value` (separators ignored). */
const passesLuhn = (value: string): boolean => {
  const digits = value.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
};

/**
 * Value patterns, narrowest first. A digit pattern only matches a whole token — never next to a letter, digit or
 * dash — so a uuid, an ISO timestamp or an `INV-2026-00001` number never looks like a phone or an id.
 */
const VALUE_PATTERNS: { kind: string; pattern: RegExp; replace?: (match: string, ...groups: string[]) => string }[] = [
  // `?token=…`, `&code=…` — the parameter name stays, the value goes.
  { kind: 'url_token', pattern: /\b(token|code|key|secret|signature|password)=[^&\s#"']+/gi, replace: (_m, name) => `${name}=${REDACTED}` },
  { kind: 'jwt', pattern: /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/g },
  { kind: 'email', pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { kind: 'card', pattern: /(?<![\w-])\d(?:[ -]?\d){12,18}(?![\w-])/g, replace: (m) => (passesLuhn(m) ? '[redacted:card]' : m) },
  { kind: 'national_id', pattern: /(?<![\w-])[12]\d{9}(?![\w-])/g },
  { kind: 'phone', pattern: /(?<![\w-])\+?\d(?:[ ()-]?\d){8,14}(?![\w-])/g },
];

/** Replaces every personal value pattern in `value` with `[redacted:<kind>]`. */
export const maskValues = (value: string): string => {
  let out = value;
  for (const { kind, pattern, replace } of VALUE_PATTERNS) {
    out = out.replace(pattern, (match, ...groups: string[]) => (replace ? replace(match, ...groups) : `[redacted:${kind}]`));
  }
  return out;
};

const redactValue = (value: unknown, seen: Set<unknown>, max: number = MAX_STRING, holder = ''): unknown => {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return truncate(maskValues(value), max);
  if (typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);

  // an array of people (`patients: [{ name }]`) is held by the same key as one person
  if (Array.isArray(value)) return value.map((item) => redactValue(item, seen, max, holder));
  if (value instanceof Date) return value;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY.test(key) || (key.toLowerCase() === 'name' && PERSON_OBJECT_KEY.test(holder))) {
      out[key] = REDACTED;
      continue;
    }
    if ((key === 'url' || key === 'path' || key === 'uri') && typeof val === 'string') {
      out[key] = truncate(maskValues(stripQuery(val)));
      continue;
    }
    if (typeof val === 'string' && NO_VALUE_SCAN_KEY.test(key)) {
      out[key] = truncate(val);
      continue;
    }
    out[key] = redactValue(val, seen, key === 'stack' ? MAX_STACK : MAX_STRING, key);
  }
  return out;
};

/** Deep-walks `value`, replacing any key matching the sensitive pattern with `[redacted]`, masking personal value
 * patterns in every string and stripping query strings from `url`/`path`/`uri`. Safe to call on anything (primitives,
 * arrays, nested objects, circular references). */
export const redact = <T>(value: T): T => redactValue(value, new Set()) as T;
