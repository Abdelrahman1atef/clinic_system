import {
  extractPlaceholders, formatAmount, formatDate, formatPrescriptionLines, formatTime, render, type MessageLanguage, type PlaceholderValues,
  type PrescriptionLine,
} from '../../shared/message-placeholders';
import { isoDate } from '../../shared/time';

/**
 * 023 (MVP v1.18 §13 rule 11, research R2): the placeholder values of one message, from what the service loaded — the
 * patient, the message's branch, the organisation, the doctor and the appointment / follow-up / amounts it is about —
 * in the template's language: names in Arabic when the Arabic names exist, dates, times and amounts in the clinic's
 * formats (`shared/message-placeholders.ts`). Pure: no I/O. A value that is `null` stays unfilled (`{{name}}` is kept
 * and reported); `custom_message` is `''` for automatic messages and the sender's text (or `null`) for manual ones.
 */

export interface NameParts {
  first_name: string;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
}

export interface RenderData {
  language: MessageLanguage;
  currency: string;
  patient: NameParts;
  organization: { name: string; name_ar: string | null; phone: string | null };
  branch: { name: string; name_ar: string | null; phone: string | null };
  /** The related appointment, else the patient's next one. */
  appointment: { date: Date | string; start_time: string } | null;
  /** The related visit's follow-up date, else the patient's next one. */
  follow_up_date: Date | string | null;
  doctor: NameParts | null;
  /** Rule 11: the related invoice's patient share, else the sum of the unpaid patient balances (decimal). */
  invoice_amount: string | number | null;
  /** Rule 11: the patient's balance, positive part (decimal). */
  outstanding_balance: string | number | null;
  custom_message: string | null;
  /** 053 phase 1b (§28 RX17): the related issued prescription — its number, verification code and lines (absent otherwise). */
  prescription?: { number: string | null; verification_code: string | null; lines: readonly PrescriptionLine[] } | null;
}

const blank = (value: string | null | undefined) => !value || value.trim() === '';

/** The full name in the message's language: the Arabic names when both exist, else the English ones. */
export const personName = (p: NameParts, language: MessageLanguage): string =>
  language === 'ar' && !blank(p.first_name_ar) && !blank(p.last_name_ar)
    ? `${p.first_name_ar!.trim()} ${p.last_name_ar!.trim()}`
    : `${p.first_name} ${p.last_name}`.trim();

export const firstName = (p: NameParts, language: MessageLanguage): string =>
  language === 'ar' && !blank(p.first_name_ar) ? p.first_name_ar!.trim() : p.first_name.trim();

const localized = (o: { name: string; name_ar: string | null }, language: MessageLanguage) =>
  language === 'ar' && !blank(o.name_ar) ? (o.name_ar as string).trim() : o.name;

const dayOf = (value: Date | string) => (value instanceof Date ? isoDate(value) : value.slice(0, 10));

const amount = (value: string | number | null, data: RenderData) =>
  value === null || value === undefined ? null : formatAmount(value, data.currency, data.language);

/** Rule 11: every placeholder's value for this message (`null` = no value). */
export const placeholderValues = (data: RenderData): PlaceholderValues => {
  const lang = data.language;
  const phone = !blank(data.branch.phone) ? data.branch.phone : !blank(data.organization.phone) ? data.organization.phone : null;
  return {
    patient_name: personName(data.patient, lang),
    patient_first_name: firstName(data.patient, lang),
    clinic_name: localized(data.organization, lang),
    branch_name: localized(data.branch, lang),
    branch_phone: phone,
    appointment_date: data.appointment ? formatDate(dayOf(data.appointment.date), lang) : null,
    appointment_time: data.appointment ? formatTime(data.appointment.start_time, lang) : null,
    doctor_name: data.doctor ? personName(data.doctor, lang) : null,
    follow_up_date: data.follow_up_date ? formatDate(dayOf(data.follow_up_date), lang) : null,
    invoice_amount: amount(data.invoice_amount, data),
    outstanding_balance: amount(data.outstanding_balance, data),
    custom_message: data.custom_message,
    // 053 phase 1b (RX17): the lines are one line of text (a WhatsApp template parameter holds no line break).
    prescription_number: data.prescription?.number ?? null,
    prescription_lines: data.prescription ? formatPrescriptionLines(data.prescription.lines, lang) : null,
    verify_code: data.prescription?.verification_code ?? null,
  };
};

/** The placeholders a subject and a body use — what the service has to load. */
export const placeholdersOf = (subject: string | null, body: string): Set<string> =>
  new Set([...extractPlaceholders(body), ...(subject ? extractPlaceholders(subject) : [])]);

export interface Rendered {
  subject: string | null;
  body: string;
  /** Placeholders left without a value, subject and body together, each once. */
  unfilled: string[];
  /** Rule 21: the values of the template's `variables`, in order (the approved WhatsApp template's parameters). */
  params: string[];
}

/**
 * Renders a subject and a body. `fillMissing` (automatic messages) writes an empty text for a value that does not
 * exist instead of keeping `{{name}}` — a trigger only uses placeholders its type can fill (rule 10).
 */
export const renderMessage = (
  text: { subject: string | null; body: string; variables: readonly string[] }, values: PlaceholderValues, fillMissing = false
): Rendered => {
  const effective: PlaceholderValues = fillMissing
    ? Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v ?? '']))
    : values;
  const body = render(text.body, effective);
  const subject = text.subject === null ? null : render(text.subject, effective);
  const unfilled = [...new Set([...(subject?.unfilled ?? []), ...body.unfilled])];
  return {
    subject: subject?.text ?? null,
    body: body.text,
    unfilled,
    params: text.variables.map((name) => effective[name] ?? ''),
  };
};
