import { csvNumber, toCsv } from '../../shared/csv';

/**
 * 024 US3 (MVP v1.19 §14 rule 11, research R6; contracts/endpoints.md *Segments* export; spec D6): the CSV export of a
 * segment's patients — the 27 fixed columns in order, headed in the request language (`segment.export.columns.*`), enum
 * and yes / no cells as labels of that language (`segment.values.*`), dates `YYYY-MM-DD` (registration in the
 * organisation's local day), amounts with two decimals, tags joined with `; `, empty cells for missing values. Written by
 * `shared/csv.ts` `toCsv` with `guardFormulas` (a text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return
 * gets a leading `'` — §21 Segmentation #11). Pure: no I/O.
 */

export const EXPORT_COLUMNS = [
  'patient_number',
  'first_name',
  'middle_name',
  'last_name',
  'first_name_ar',
  'middle_name_ar',
  'last_name_ar',
  'gender',
  'age',
  'date_of_birth',
  'phone',
  'whatsapp_number',
  'email',
  'city',
  'country',
  'nationality',
  'preferred_language',
  'tags',
  'referral_source',
  'registration_date',
  'last_visit_date',
  'total_visits',
  'outstanding_balance',
  'whatsapp_opt_in',
  'sms_opt_in',
  'email_opt_in',
  'marketing_opt_in',
] as const;
export type ExportColumn = (typeof EXPORT_COLUMNS)[number];

/** One exported patient as the repository reads it (consent flags with the defaults applied). */
export interface ExportRow {
  patient_number: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  first_name_ar: string | null;
  middle_name_ar: string | null;
  last_name_ar: string | null;
  gender: string | null;
  age: number | null;
  date_of_birth: string | null;
  phone: string | null;
  whatsapp_number: string | null;
  email: string | null;
  city: string | null;
  country: string | null;
  nationality: string | null;
  preferred_language: string | null;
  tags: string[] | null;
  referral_source: string | null;
  registration_date: string | null;
  last_visit_date: string | null;
  total_visits: number;
  outstanding_balance: string;
  whatsapp_opt_in: boolean;
  sms_opt_in: boolean;
  email_opt_in: boolean;
  marketing_opt_in: boolean;
}

/** The request's translator (`req.t`). */
export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A label of the request language, or the stored value when no label exists for it. */
const label = (t: Translate, key: string, value: string | null): string | null =>
  value === null || value === '' ? null : t(`segment.values.${key}.${value}`, { defaultValue: value });

const yesNo = (t: Translate, value: boolean) => t(value ? 'segment.values.yes' : 'segment.values.no');

const text = (value: string | null | undefined) => (value === null || value === undefined || value.trim() === '' ? null : value);

export const headersOf = (t: Translate): Record<ExportColumn, string> =>
  Object.fromEntries(EXPORT_COLUMNS.map((column) => [column, t(`segment.export.columns.${column}`)])) as Record<ExportColumn, string>;

export const cellsOf = (row: ExportRow, t: Translate): Record<ExportColumn, string | number | null> => ({
  patient_number: row.patient_number,
  first_name: row.first_name,
  middle_name: text(row.middle_name),
  last_name: row.last_name,
  first_name_ar: text(row.first_name_ar),
  middle_name_ar: text(row.middle_name_ar),
  last_name_ar: text(row.last_name_ar),
  gender: label(t, 'gender', row.gender),
  age: row.age,
  date_of_birth: row.date_of_birth,
  phone: text(row.phone),
  whatsapp_number: text(row.whatsapp_number),
  email: text(row.email),
  city: text(row.city),
  country: text(row.country),
  nationality: text(row.nationality),
  preferred_language: label(t, 'language', row.preferred_language),
  tags: row.tags && row.tags.length > 0 ? row.tags.join('; ') : null,
  referral_source: label(t, 'referral_source', row.referral_source),
  registration_date: row.registration_date,
  last_visit_date: row.last_visit_date,
  total_visits: row.total_visits,
  outstanding_balance: row.outstanding_balance,
  whatsapp_opt_in: yesNo(t, row.whatsapp_opt_in),
  sms_opt_in: yesNo(t, row.sms_opt_in),
  email_opt_in: yesNo(t, row.email_opt_in),
  marketing_opt_in: yesNo(t, row.marketing_opt_in),
});

/** The file: the header row, then one row per patient (rows already ordered by patient number). */
export const buildCsv = (rows: readonly ExportRow[], t: Translate): Buffer =>
  toCsv(
    // 062 FR-042: a negative balance is written as a number, not as a text the guard would prefix with a quote
    rows.map((row) => ({ ...cellsOf(row, t), outstanding_balance: csvNumber(row.outstanding_balance) })),
    { headers: headersOf(t), guardFormulas: true }
  );

/** The segment's name for a file name: letters and digits of any script, other runs as one `-`, at most 60 characters. */
export const slugOf = (name: string): string =>
  name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '') || 'patients';

/** contracts/endpoints.md: `segment-<slug>-<YYYY-MM-DD>.csv` (the organisation's date). */
export const fileNameOf = (segmentName: string, today: string) => `segment-${slugOf(segmentName)}-${today}.csv`;
