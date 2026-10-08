/**
 * CSV files (moved here from `modules/clinical-exchange/csv.ts` by 024 research R6, which re-exports it): UTF-8 with a
 * byte-order mark (so Excel on Windows opens Arabic text correctly), CRLF line ends, a cell quoted when it holds a comma,
 * a double quote or a line break (quotes doubled), an array cell joined with `;`, `null` / `undefined` empty.
 *
 * Options:
 * - `headers` — the columns, in order, as `{ key: label }` (the export's translated header row). Without it the columns
 *   are the first row's keys and the header row is those keys (the 021 exports); with it a file with no rows still has
 *   its header row.
 * - `guardFormulas` — MVP v1.19 §14 rule 11 (§21 *Segmentation* #11, OWASP *CSV injection*): a text cell beginning with
 *   `=`, `+`, `-`, `@`, a tab or a carriage return is written with a leading `'`, so a spreadsheet shows it as text and
 *   never runs it. Numbers and booleans the code wrote are left as they are.
 */
const BOM = '﻿';

export interface CsvOptions {
  headers?: Readonly<Record<string, string>>;
  guardFormulas?: boolean;
}

const FORMULA_START = /^[=+\-@\t\r]/;

const escapeCell = (value: unknown, guardFormulas: boolean): string => {
  if (value == null) return '';
  const isText = typeof value === 'string' || Array.isArray(value);
  let str = Array.isArray(value) ? value.join(';') : String(value);
  if (guardFormulas && isText && FORMULA_START.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
};

export const toCsv = (rows: ReadonlyArray<Record<string, unknown>>, options: CsvOptions = {}): Buffer => {
  const guard = options.guardFormulas ?? false;
  if (!options.headers && rows.length === 0) return Buffer.from(BOM, 'utf8');
  const keys = options.headers ? Object.keys(options.headers) : Object.keys(rows[0]);
  const labels = options.headers ? keys.map((key) => options.headers![key]) : keys;
  const lines = [labels.map((label) => escapeCell(label, guard)).join(',')];
  for (const row of rows) {
    lines.push(keys.map((key) => escapeCell(row[key], guard)).join(','));
  }
  return Buffer.from(BOM + lines.join('\r\n'), 'utf8');
};
