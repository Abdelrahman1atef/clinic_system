/**
 * 023 research R3 (MVP v1.18 §13 rule 21): the port every patient-message channel driver implements. Drivers only
 * talk to their provider — no Prisma, no message rows: the send worker owns the message's state and classifies the
 * outcome by the error class (a temporary error is retried with backoff, a permanent one fails the message at once).
 */

export type Channel = 'whatsapp' | 'sms' | 'email';
export const CHANNELS: readonly Channel[] = ['whatsapp', 'sms', 'email'];

/** `memory` under test; the others as configured (`WHATSAPP_PROVIDER`, `SMS_PROVIDER`, `EMAIL_PROVIDER`). */
export type DriverMode = 'meta' | 'http' | 'smtp' | 'log' | 'memory' | 'none';

export interface OutgoingMessage {
  /** The message id — the SMS gateway's `reference` and, for providers that take one, the idempotency key. */
  id: string;
  channel: Channel;
  /** Canonical E.164 number (WhatsApp, SMS) or e-mail address. */
  recipient: string;
  /** Rendered subject (e-mail). */
  subject?: string | null;
  /** Rendered text. */
  body: string;
  /** The template's language (`ar` / `en`) — the language code of an approved WhatsApp template. */
  language: 'ar' | 'en';
  /**
   * Rule 21: send as this provider-approved WhatsApp template, its body parameters in the order of the template's
   * `variables`. Without it a WhatsApp message goes as plain text.
   */
  whatsapp_template?: { name: string; parameters: string[] } | null;
  /**
   * 024 (MVP v1.19 §14 rule 16, research R12): a campaign (promotional) message — the SMS gateway sends it under the
   * promotional sender name (`SMS_MARKETING_SENDER`) when the installation sets one. Absent for every other message.
   */
  marketing?: boolean;
}

export interface SendResult {
  /** WhatsApp `wamid`, the SMS gateway's id, the e-mail Message-ID — matched by delivery reports. */
  provider_message_id?: string;
}

export interface ChannelDriver {
  channel: Channel;
  mode: DriverMode;
  /** Resolves when the provider accepted the message; rejects with a Temporary- or PermanentChannelError. */
  send(message: OutgoingMessage): Promise<SendResult>;
}

/** Rule 18: worth retrying later — rate limit, timeout, network error, provider server error. */
export class TemporaryChannelError extends Error {
  readonly temporary = true;
  constructor(message: string, readonly code?: string | number) {
    super(message);
    this.name = 'TemporaryChannelError';
  }
}

/** Rule 18: retrying cannot help — invalid recipient, content refused, channel not set up. */
export class PermanentChannelError extends Error {
  readonly temporary = false;
  constructor(message: string, readonly code?: string | number) {
    super(message);
    this.name = 'PermanentChannelError';
  }
}

/** Provider texts kept on the message row (`error_message`) are cut to this length. */
export const ERROR_TEXT_LIMIT = 500;
export const errorText = (text: string): string => (text.length > ERROR_TEXT_LIMIT ? `${text.slice(0, ERROR_TEXT_LIMIT - 1)}…` : text);
