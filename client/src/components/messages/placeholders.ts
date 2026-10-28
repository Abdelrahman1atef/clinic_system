/**
 * Client mirror of `server/src/shared/message-placeholders.ts`, line by line (the server is the source of truth).
 * 023 research R2 (MVP v1.18 §13 *Message Template Placeholders*, rules 10, 11 and 19): the placeholder catalogue, the
 * placeholders each template type may use, and rendering with the clinic's formats — used by the template editor
 * (placeholder chips, sample preview) and the send dialog. Both are checked against
 * `tests/fixtures/message-placeholders-reference.json` (the client keeps a copy in `src/test/fixtures/`).
 *
 * Dates, times and amounts are formatted by hand (month and weekday tables), not with `Intl`, so the server and the
 * browser always produce the same text whatever their ICU version: Gregorian calendar, Latin digits, the template's
 * language (`Thursday, 8 October 2026` / `الخميس، 8 أكتوبر 2026`), 12-hour times (`10:30 AM` / `10:30 ص`), amounts with
 * thousands separators and the currency's digits followed by the currency (`1,250.00 SAR`, `12.345 KWD` / `1,250.00 ريال`).
 */
import { minorDigits } from '../../utils/currencyUnits';

/** §13: the twelve placeholders a template body may contain, written `{{name}}`. */
export const PLACEHOLDERS = [
  'patient_name',
  'patient_first_name',
  'appointment_date',
  'appointment_time',
  'doctor_name',
  'clinic_name',
  'branch_name',
  'branch_phone',
  'invoice_amount',
  'outstanding_balance',
  'follow_up_date',
  'custom_message',
] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** §13 MessageTemplate.type. */
export const TEMPLATE_TYPES = [
  'appointment_reminder',
  'appointment_confirmation',
  'follow_up',
  'payment_reminder',
  'general',
  'report',
  'marketing',
] as const;
export type TemplateType = (typeof TEMPLATE_TYPES)[number];

export type MessageChannelName = 'whatsapp' | 'sms' | 'email';
export type MessageLanguage = 'ar' | 'en';

/** Rule 10: every type may use these. */
export const COMMON: readonly Placeholder[] = ['patient_name', 'patient_first_name', 'clinic_name', 'branch_name', 'branch_phone', 'custom_message'];

const APPOINTMENT: readonly Placeholder[] = [...COMMON, 'appointment_date', 'appointment_time', 'doctor_name'];

/**
 * Rule 10: the common placeholders plus each type's own; `general`, `report` and `marketing` (024, MVP v1.19 §14 rule 13 —
 * campaigns only) the common ones only.
 */
export const ALLOWED_BY_TYPE: Readonly<Record<TemplateType, readonly Placeholder[]>> = {
  appointment_reminder: APPOINTMENT,
  appointment_confirmation: APPOINTMENT,
  follow_up: [...COMMON, 'follow_up_date', 'doctor_name'],
  payment_reminder: [...COMMON, 'invoice_amount', 'outstanding_balance'],
  general: COMMON,
  report: COMMON,
  marketing: COMMON,
};

/** Rule 19: the longest body each channel accepts (characters). */
export const BODY_LIMITS: Readonly<Record<MessageChannelName, number>> = { sms: 1000, whatsapp: 4096, email: 10000 };
export const SUBJECT_LIMIT = 200;

export const bodyLimit = (channel: MessageChannelName): number => BODY_LIMITS[channel];

/** `{{ name }}` — anything between double braces, so a misspelt or spaced name is caught too (spaces around it allowed). */
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;

const isPlaceholder = (name: string): name is Placeholder => (PLACEHOLDERS as readonly string[]).includes(name);

/** The placeholder names of a text in order of first appearance, each once (the template's `variables`; WhatsApp parameters). */
export const extractPlaceholders = (body: string): string[] => {
  const seen: string[] = [];
  for (const match of body.matchAll(PLACEHOLDER)) {
    const name = match[1].trim();
    if (!seen.includes(name)) seen.push(name);
  }
  return seen;
};

/** Rule 10: placeholders that do not exist, and existing ones this template type cannot fill — each once, in order. */
export const invalidPlaceholders = (body: string, type: TemplateType): { unknown: string[]; notAllowed: string[] } => {
  const names = extractPlaceholders(body);
  const allowed = ALLOWED_BY_TYPE[type] ?? [];
  return {
    unknown: names.filter((name) => !isPlaceholder(name)),
    notAllowed: names.filter((name) => isPlaceholder(name) && !allowed.includes(name)),
  };
};

export type PlaceholderValues = Partial<Record<string, string | null | undefined>>;

/**
 * Rule 11: fills every placeholder that has a value (an empty string is a value — `custom_message` of an automatic
 * message). A placeholder without one, or an unknown name, is left as written and reported in `unfilled` (in order,
 * each once). Values are inserted as they are: a value containing braces is never rendered again.
 */
export const render = (text: string, values: PlaceholderValues): { text: string; unfilled: string[] } => {
  const unfilled: string[] = [];
  const out = text.replace(PLACEHOLDER, (whole, inner: string) => {
    const name = inner.trim();
    const value = isPlaceholder(name) ? values[name] : undefined;
    if (value === undefined || value === null) {
      if (!unfilled.includes(name)) unfilled.push(name);
      return whole;
    }
    return value;
  });
  return { text: out, unfilled };
};

const MONTHS: Readonly<Record<MessageLanguage, readonly string[]>> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
};

const WEEKDAYS: Readonly<Record<MessageLanguage, readonly string[]>> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * A calendar day (`YYYY-MM-DD`, already in the branch's time zone) as weekday, day, month and year in the template's
 * language: `Thursday, 8 October 2026` / `الخميس، 8 أكتوبر 2026`. Anything that is not a date is returned unchanged.
 */
export const formatDate = (iso: string, lang: MessageLanguage): string => {
  const m = ISO_DATE.exec(iso);
  if (!m) return iso;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return iso;
  const weekday = WEEKDAYS[lang][date.getUTCDay()];
  const monthName = MONTHS[lang][month - 1];
  return lang === 'ar' ? `${weekday}، ${day} ${monthName} ${year}` : `${weekday}, ${day} ${monthName} ${year}`;
};

const MERIDIEM: Readonly<Record<MessageLanguage, { am: string; pm: string }>> = { en: { am: 'AM', pm: 'PM' }, ar: { am: 'ص', pm: 'م' } };

const HHMM = /^(\d{1,2}):(\d{2})$/;

/** `HH:mm` (24-hour, as stored) as a 12-hour time: `13:05` → `1:05 PM` / `1:05 م`. Anything else is returned unchanged. */
export const formatTime = (hhmm: string, lang: MessageLanguage): string => {
  const m = HHMM.exec(hhmm.trim());
  if (!m) return hhmm;
  const hour = Number(m[1]);
  if (hour > 23 || Number(m[2]) > 59) return hhmm;
  const labels = MERIDIEM[lang];
  return `${hour % 12 === 0 ? 12 : hour % 12}:${m[2]} ${hour < 12 ? labels.am : labels.pm}`;
};

/** Arabic names of the currencies of the supported countries (§7 rule 3); any other code is written as the code. */
const CURRENCY_AR: Readonly<Record<string, string>> = {
  SAR: 'ريال',
  AED: 'درهم',
  KWD: 'دينار',
  QAR: 'ريال',
  BHD: 'دينار',
  OMR: 'ريال',
  EGP: 'جنيه',
  JOD: 'دينار',
};

/** The currency as written after an amount: its Arabic name in Arabic (the code when unknown), the code in English. */
export const currencyName = (currency: string, lang: MessageLanguage): string => {
  const code = currency.trim().toUpperCase();
  return lang === 'ar' ? (CURRENCY_AR[code] ?? code) : code;
};

/**
 * Rule 11: an amount (number or decimal string) as `1,250.00 SAR` / `1,250.00 ريال`, Latin digits. 045 (MVP v1.43 §12
 * rule 36): with the currency's own digits — `12.345 KWD` / `12.345 دينار`.
 */
export const formatAmount = (amount: number | string, currency: string, lang: MessageLanguage): string => {
  const digits = minorDigits(currency);
  const factor = 10 ** digits;
  const value = Number(amount);
  const units = Number.isFinite(value) ? Math.round(value * factor) : 0;
  const sign = units < 0 ? '-' : '';
  const abs = Math.abs(units);
  const whole = String(Math.floor(abs / factor)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = digits > 0 ? `.${String(abs % factor).padStart(digits, '0')}` : '';
  return `${sign}${whole}${fraction} ${currencyName(currency, lang)}`;
};

// ---------------------------------------------------------------------------------------------------------------
// Client only (contracts/ui.md *MessageTemplateDialog*): the sample preview of a template being edited.
// ---------------------------------------------------------------------------------------------------------------

/** The sample names shown in a template preview — translated texts (`messages.sample.*`), passed in by the caller. */
export interface SampleLabels {
  patient_name: string;
  patient_first_name: string;
  doctor_name: string;
  clinic_name: string;
  branch_name: string;
  custom_message: string;
}

/** Sample date, time, phone and amounts of the preview (formatted in the template's language like a real message). */
export const SAMPLE = { date: '2026-10-08', time: '10:30', followUpDate: '2026-10-22', phone: '+966 11 234 5678', invoiceAmount: 350, outstandingBalance: 1250 };

/** Every placeholder filled with a sample value, in the template's language (`SampleLabels` from `messages.sample.*`). */
export const sampleValues = (lang: MessageLanguage, labels: SampleLabels, currency = 'SAR'): Record<Placeholder, string> => ({
  ...labels,
  appointment_date: formatDate(SAMPLE.date, lang),
  appointment_time: formatTime(SAMPLE.time, lang),
  follow_up_date: formatDate(SAMPLE.followUpDate, lang),
  branch_phone: SAMPLE.phone,
  invoice_amount: formatAmount(SAMPLE.invoiceAmount, currency, lang),
  outstanding_balance: formatAmount(SAMPLE.outstandingBalance, currency, lang),
});

/** A template body (or subject) as a patient would read it with sample values; unknown names stay and are reported. */
export const renderSample = (text: string, lang: MessageLanguage, labels: SampleLabels, currency = 'SAR') =>
  render(text, sampleValues(lang, labels, currency));
