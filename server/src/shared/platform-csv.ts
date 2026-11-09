/**
 * 062 FR-045: the heading row of a platform CSV (clinics, leads, audit log, revenue) in the operator's language - `platform_csv.<file>.<column>` in the locale files. Without a
 * translator (a job, a test of the service alone) the heading is the column key, as before.
 */
export type CsvTranslate = (key: string) => string;

export const platformHeaders = (t: CsvTranslate | undefined, file: 'clinics' | 'leads' | 'audit' | 'revenue', keys: readonly string[]): Record<string, string> =>
  Object.fromEntries(keys.map((key) => [key, t ? t(`platform_csv.${file}.${key}`) : key]));
