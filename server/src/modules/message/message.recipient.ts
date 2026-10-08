import type { MessageChannel } from '@prisma/client';
import { canonicalPhone } from '../../shared/phone';

/**
 * 023 (MVP v1.18 §13 rule 12, FR-008): who a message goes to. WhatsApp → the patient's WhatsApp number, else their
 * phone; SMS → the phone; e-mail → the e-mail address. Numbers in the canonical international form of §7 rule 3 with
 * the branch country's dialling code (`shared/phone.ts`); a number that cannot be made canonical is invalid — a manual
 * send is refused, the worker fails the message at once without retries (§21 #2). Pure: no I/O.
 */

export interface RecipientSource {
  phone: string | null;
  whatsapp_number: string | null;
  email: string | null;
}

export interface Recipient {
  /** The value on the patient's file, as typed (`null` = nothing recorded for this channel). */
  raw: string | null;
  /** What the message is sent to: the canonical number or the e-mail address; the typed value when it is invalid. */
  recipient: string | null;
  valid: boolean;
}

/** E.164: `+`, a country code that does not start with 0, 8–15 digits in all. */
const E164 = /^\+[1-9]\d{7,14}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** `messages.recipient` is varchar(255). */
const MAX_RECIPIENT = 255;

const present = (value: string | null | undefined) => (value && value.trim() !== '' ? value.trim() : null);

/** The field a channel reads: WhatsApp falls back to the phone only when no WhatsApp number is recorded. */
export const rawRecipient = (channel: MessageChannel, patient: RecipientSource): string | null => {
  switch (channel) {
    case 'whatsapp':
      return present(patient.whatsapp_number) ?? present(patient.phone);
    case 'sms':
      return present(patient.phone);
    case 'email':
      return present(patient.email);
  }
};

/** Whether a stored recipient can be sent to on this channel (the worker re-checks before calling the provider). */
export const isUsableRecipient = (channel: MessageChannel, recipient: string | null | undefined): boolean => {
  if (!recipient || recipient.length > MAX_RECIPIENT) return false;
  return channel === 'email' ? EMAIL.test(recipient) : E164.test(recipient);
};

export const recipientFor = (channel: MessageChannel, patient: RecipientSource, country: string | null | undefined): Recipient => {
  const raw = rawRecipient(channel, patient);
  if (!raw) return { raw: null, recipient: null, valid: false };
  if (channel === 'email') {
    const address = raw.toLowerCase();
    return { raw, recipient: address, valid: isUsableRecipient(channel, address) };
  }
  const canonical = canonicalPhone(raw, country);
  const valid = isUsableRecipient(channel, canonical);
  return { raw, recipient: valid ? canonical : raw, valid };
};
