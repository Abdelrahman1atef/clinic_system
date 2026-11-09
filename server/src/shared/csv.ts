/**
 * CSV files (moved here from `modules/clinical-exchange/csv.ts` by 024 research R6, which re-exports it): UTF-8 with a
 * byte-order mark (so Excel on Windows opens Arabic text correctly), CRLF line ends, a cell quoted when it holds a comma,
 * a double quote or a line break (quotes doubled), an array cell joined with `;`, `null` / `undefined` empty.
 *
 * Options:
 * - `headers` — the columns, in order, as `{ key: label }` (the export's translated header row). Without it the columns
 *   are the keys of all the rows, in the order they first appear (062 FR-041: rows of different kinds - a condition and a procedure - keep every column),
 *   and the header row is those keys (the 021 exports); with it a file with no rows still has its header row.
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
  // C3-11: an array cell is joined with `;`, which is Excel's list separator in many locales - so each piece is guarded on its own,
  // and a cell holding `;` or a tab is quoted so the separator cannot split it into a formula.
  const guard = (piece: string) => (guardFormulas && isText && FORMULA_START.test(piece) ? `'${piece}` : piece);
  const pieces = Array.isArray(value) ? value.map(String) : String(value).split(';');
  const str = pieces.map(guard).join(';');
  if (/[",;\t\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
};

/**
 * 025 (MVP v1.20 §15 rule 15): a number the code wrote, kept exactly as given. Report amounts are 2-decimal strings
 * (`"-739.13"`, `"0.50"`); written as text they would lose nothing but a negative one would be taken for a formula by
 * the guard, and written as a JS number they would lose their trailing zeros. Wrapped, the cell is written as is —
 * a number, never guarded or quoted. Anything that is not a plain decimal number stays text (and is guarded).
 */
export class CsvNumber {
  constructor(private readonly text: string) {}

  toString(): string {
    return this.text;
  }
}

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

export const csvNumber = (value: string | number): CsvNumber | string => {
  const text = String(value);
  return PLAIN_NUMBER.test(text) ? new CsvNumber(text) : text;
};

/** The keys of all the rows, in the order they first appear. */
const unionKeys = (rows: ReadonlyArray<Record<string, unknown>>): string[] => {
  const seen = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) seen.add(key);
  return [...seen];
};

export const toCsv = (rows: ReadonlyArray<Record<string, unknown>>, options: CsvOptions = {}): Buffer => {
  const guard = options.guardFormulas ?? false;
  if (!options.headers && rows.length === 0) return Buffer.from(BOM, 'utf8');
  const keys = options.headers ? Object.keys(options.headers) : unionKeys(rows);
  const labels = options.headers ? keys.map((key) => options.headers![key]) : keys;
  const lines = [labels.map((label) => escapeCell(label, guard)).join(',')];
  for (const row of rows) {
    lines.push(keys.map((key) => escapeCell(row[key], guard)).join(','));
  }
  return Buffer.from(BOM + lines.join('\r\n'), 'utf8');
};
