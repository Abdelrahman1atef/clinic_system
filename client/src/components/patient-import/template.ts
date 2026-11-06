import type { ImportColumn } from '../../api/patient-imports';
import { saveBlob } from '../../utils/download';

/**
 * 026 US5 (R31, T056, FR-044): the downloadable import template — bilingual column headings (one language per
 * download; the server recognises either), an example row, from the column catalogue `GET /patient-imports` returns
 * (one source of truth, no extra route). `.xlsx` uses the same lazy `write-excel-file` idiom as
 * `components/exchange/buildXlsx.ts`; `.csv` is a minimal RFC 4180 writer with the formula guard (FR-052) — the
 * client never needs the server's full `shared/csv.ts` for one header + one example row.
 */
const headingOf = (column: ImportColumn, language: 'en' | 'ar') => (language === 'ar' ? column.heading_ar : column.heading_en);

const FORMULA_START = /^[=+\-@\t\r]/;

const escapeCell = (value: string): string => {
  const guarded = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
};

export const TEMPLATE_FILE_NAME = 'patient-import-template';

export const downloadCsvTemplate = (columns: readonly ImportColumn[], language: 'en' | 'ar'): void => {
  const header = columns.map((c) => headingOf(c, language));
  const example = columns.map((c) => c.example);
  const text = [header, example].map((row) => row.map(escapeCell).join(',')).join('\r\n');
  const blob = new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' });
  saveBlob(blob, `${TEMPLATE_FILE_NAME}.csv`);
};

export const downloadXlsxTemplate = async (columns: readonly ImportColumn[], language: 'en' | 'ar'): Promise<void> => {
  const writeXlsxFile = (await import('write-excel-file/browser')).default;
  const header = columns.map((c) => ({ value: headingOf(c, language) }));
  const example = columns.map((c) => ({ value: c.example }));
  saveBlob(await writeXlsxFile([header, example]).toBlob(), `${TEMPLATE_FILE_NAME}.xlsx`);
};
