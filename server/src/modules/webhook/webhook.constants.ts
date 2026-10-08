/**
 * 023 US8 (MVP v1.18 §13 rule 22, research R13): the WhatsApp Business Cloud API webhook — Meta's verification
 * handshake and its signed message status reports.
 */

/** Meta signs each report: `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body with the app secret>`. */
export const SIGNATURE_HEADER = 'x-hub-signature-256';
export const SIGNATURE_PREFIX = 'sha256=';

/** The raw body is read before `express.json()` (the signature is over the exact bytes) — at most this much. */
export const RAW_BODY_LIMIT = '1mb';

/** The report statuses that move a message (`shared/message-status.ts` decides whether they may); others are ignored. */
export const REPORT_STATUSES = ['sent', 'delivered', 'read', 'failed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/**
 * 024 (MVP v1.19 §14 rule 20, research R16): the incoming message types a stop reply can come as — a text, the quick-reply
 * button of an approved MARKETING template, an interactive button reply. Others (images, locations …) are ignored.
 */
export const INCOMING_TYPES = ['text', 'button', 'interactive'] as const;
export type IncomingType = (typeof INCOMING_TYPES)[number];

/** A provider message id (`wamid.…`) longer than the column is not ours. */
export const PROVIDER_ID_MAX = 128;

/** The verification challenge echoed back (Meta sends a short number). */
export const CHALLENGE_MAX = 256;

/** The verification handshake's query parameters. */
export const VERIFY_QUERY = { mode: 'hub.mode', token: 'hub.verify_token', challenge: 'hub.challenge' } as const;
export const VERIFY_MODE = 'subscribe';
