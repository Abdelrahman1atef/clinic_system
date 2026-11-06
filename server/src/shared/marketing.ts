/**
 * 024 research R11 (MVP v1.19 §14 rules 16 and 20): the marketing opt-out — the stop words a patient may reply on
 * WhatsApp, the stop button of an approved MARKETING template, and the opt-out line every campaign message ends with
 * (unless it is sent as an approved WhatsApp template, whose stop button does the job). Pure, no I/O.
 */
import { foldSearchText } from './arabic';

export type MarketingChannel = 'whatsapp' | 'sms' | 'email';

/**
 * A reply as it is compared: case, spaces, Arabic letter forms and diacritics folded (`foldSearchText`), then every character that is not a
 * letter, a digit or a space dropped (a hyphen or underscore counts as a space: `opt-out` = `opt out`) - `STOP.`, `Stop!`, `"stop"`, `stop 🛑` and `إيقاف.` all read as the bare word (E1, audit MSG-08).
 */
export const normaliseReply = (text: string): string => foldSearchText(text).replace(/[-_]+/g, ' ').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

/**
 * Rule 20 / E1 decision D7 (audit MSG-08): the whole normalised reply is one of these - the common English opt-out words and the Arabic ones
 * (`إيقاف`, `ايقاف`, `توقف`, `الغاء`, `إلغاء`, `الغاء الاشتراك`). The whole text counts: `stop it` and `please cancel` do not stop.
 */
export const STOP_WORDS = [
  'stop', 'unsubscribe', 'cancel', 'end', 'quit', 'opt out',
  'إيقاف', 'ايقاف', 'توقف', 'الغاء', 'إلغاء', 'الغاء الاشتراك',
] as const;

const NORMALISED_STOP_WORDS = new Set(STOP_WORDS.map(normaliseReply));

/** `"STOP"`, `" stop. "`, `"Unsubscribe!"`, `"إلغاء"`, `"الغاء الاشتراك"` stop; `"stop it"`, `"please stop"` do not (the whole text counts). */
export const isStopReply = (text: unknown): boolean => typeof text === 'string' && NORMALISED_STOP_WORDS.has(normaliseReply(text));

/** Rule 20: the quick-reply payloads / labels of an approved MARKETING template's stop button (matched normalised, so case and punctuation never matter). */
export const STOP_BUTTON_PAYLOADS = ['STOP', 'Stop promotions', 'إيقاف العروض', 'إيقاف الرسائل الترويجية'] as const;

const NORMALISED_STOP_PAYLOADS = new Set(STOP_BUTTON_PAYLOADS.map(normaliseReply));

export const isStopButton = (payload: unknown): boolean => typeof payload === 'string' && NORMALISED_STOP_PAYLOADS.has(normaliseReply(payload));

/**
 * Rule 16: the server locale key of the opt-out line for a channel. WhatsApp: *reply STOP* — it needs no phone number;
 * SMS and e-mail: *call the branch on {{phone}}*, or the `_no_phone` variant naming the clinic (`{{clinic}}`) when the
 * branch has no phone. Rendered in the message's language (`i18next.getFixedT(language)`), not the request's.
 */
export const optOutLineKey = (channel: MarketingChannel, hasPhone: boolean): string =>
  channel === 'whatsapp' ? 'campaign.opt_out.whatsapp' : `campaign.opt_out.${channel}${hasPhone ? '' : '_no_phone'}`;
