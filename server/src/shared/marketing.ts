/**
 * 024 research R11 (MVP v1.19 §14 rules 16 and 20): the marketing opt-out — the stop words a patient may reply on
 * WhatsApp, the stop button of an approved MARKETING template, and the opt-out line every campaign message ends with
 * (unless it is sent as an approved WhatsApp template, whose stop button does the job). Pure, no I/O.
 */
import { foldSearchText } from './arabic';

export type MarketingChannel = 'whatsapp' | 'sms' | 'email';

/** Rule 20: the whole reply, folded (case, spaces, Arabic letter forms and diacritics), is one of these. */
export const STOP_WORDS = ['stop', 'إيقاف', 'ايقاف'] as const;

const FOLDED_STOP_WORDS = new Set(STOP_WORDS.map(foldSearchText));

/** `"STOP"`, `" stop "`, `"إيقاف"`, `"ايقاف"` stop; `"stop it"`, `"please stop"`, `"cancel"` do not (the whole text counts). */
export const isStopReply = (text: unknown): boolean => typeof text === 'string' && FOLDED_STOP_WORDS.has(foldSearchText(text));

/** Rule 20: the quick-reply payloads of an approved MARKETING template's stop button (matched ignoring case). */
export const STOP_BUTTON_PAYLOADS = ['STOP', 'Stop promotions'] as const;

const FOLDED_STOP_PAYLOADS = new Set(STOP_BUTTON_PAYLOADS.map((p) => p.toLowerCase()));

export const isStopButton = (payload: unknown): boolean =>
  typeof payload === 'string' && FOLDED_STOP_PAYLOADS.has(payload.trim().replace(/\s+/g, ' ').toLowerCase());

/**
 * Rule 16: the server locale key of the opt-out line for a channel. WhatsApp: *reply STOP* — it needs no phone number;
 * SMS and e-mail: *call the branch on {{phone}}*, or the `_no_phone` variant naming the clinic (`{{clinic}}`) when the
 * branch has no phone. Rendered in the message's language (`i18next.getFixedT(language)`), not the request's.
 */
export const optOutLineKey = (channel: MarketingChannel, hasPhone: boolean): string =>
  channel === 'whatsapp' ? 'campaign.opt_out.whatsapp' : `campaign.opt_out.${channel}${hasPhone ? '' : '_no_phone'}`;
