/**
 * 021 US14 (clinical_exchange) T133/T136 - builds an XLSX file in the browser. `write-excel-file` is lazy-loaded so the permission check stays on the server endpoint, not on a client
 * bundle that is always downloaded.
 *
 * SEC-11 (write-excel-file 2 -> 4): the browser build is its own entry (`write-excel-file/browser`) and the call returns an object - `.toBlob()` here, saved with the app's own `saveBlob`
 * - instead of taking a `fileName`.
 *
 * 062 FR-041 (tranche 5): ONE builder for every Excel file of the app. Headers come from the caller (translated; a key is the fallback), the columns are the keys of all the rows in order
 * of first appearance, an array is joined with "; ", an object is written as JSON, numbers, booleans and dates are typed cells (a date text `yyyy-mm-dd` or an ISO instant is a date, a
 * decimal text of a column the caller names in `numberKeys` is a number with its decimals), the heading row is bold, the widths fit the content, and an Arabic file is a right-to-left sheet.
 * `buildXlsxFromCsv` writes the same sheet from a CSV file the server produced (the files offered next to a CSV download), so the CSV and the Excel file hold the same table.
 */
import type { SheetData } from 'write-excel-file/browser';
import { saveBlob } from '../../utils/download';
import { parseCsv } from '../../utils/csvTable';

type Row = Record<string, unknown>;
type Cell = SheetData[number][number];

export interface XlsxOptions {
  /** Write a right-to-left sheet (Arabic). */
  rtl?: boolean;
  /** The heading of each column by its key (translated); a column without one shows its key. */
  headers?: Readonly<Record<string, string>>;
  /** Columns whose text values are decimal numbers (money, rates): written as numbers, with their decimals. */
  numberKeys?: readonly string[];
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
/** A number as a CSV file writes one: no leading zero (a phone number or a code is text), at most nine integer digits (a national ID is text), up to four decimals. */
const PLAIN_NUMBER = /^-?(0|[1-9]\d{0,8})(\.\d{1,4})?$/;
const ANY_DECIMAL = /^-?\d+(\.\d+)?$/;
/** The formula guard of a CSV file: a leading quote in front of `=`, `+`, `-`, `@`, a tab or a carriage return. */
const GUARDED = /^'[=+\-@\t\r]/;

const decimalsOf = (text: string) => text.split('.')[1]?.length ?? 0;

const numberCell = (text: string): Cell => {
  const decimals = decimalsOf(text);
  return { value: Number(text), format: decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0' };
};

const dayCell = (text: string): Cell => ({ value: new Date(`${text}T00:00:00Z`), format: 'yyyy-mm-dd' });

const instantCell = (text: string): Cell => ({ value: new Date(/(Z|[+-]\d{2}:\d{2})$/.test(text) ? text : `${text}Z`), format: 'yyyy-mm-dd hh:mm' });

/** A text value as the typed cell it stands for: a date, a number (when allowed) or the text itself. */
const textCell = (text: string, asNumber: boolean): Cell => {
  if (ISO_DAY.test(text)) return dayCell(text);
  if (ISO_INSTANT.test(text)) return instantCell(text);
  if (asNumber && ANY_DECIMAL.test(text)) return numberCell(text);
  return { value: text };
};

/** One value of a JSON row. */
export const cellOf = (value: unknown, asNumber = false): Cell => {
  if (value === null || value === undefined) return { value: undefined };
  if (value instanceof Date) return { value, format: 'yyyy-mm-dd' };
  if (typeof value === 'number' || typeof value === 'boolean') return { value };
  if (Array.isArray(value)) return { value: value.map((piece) => (typeof piece === 'object' && piece !== null ? JSON.stringify(piece) : String(piece))).join('; ') };
  if (typeof value === 'object') return { value: JSON.stringify(value) };
  return textCell(String(value), asNumber);
};

/** One cell of a CSV file: the formula guard taken off, numbers and dates typed. */
export const csvCell = (raw: string): Cell => {
  if (raw === '') return { value: undefined };
  const text = GUARDED.test(raw) ? raw.slice(1) : raw;
  if (PLAIN_NUMBER.test(text)) return numberCell(text);
  return textCell(text, false);
};

const widthOf = (rows: SheetData): { width: number }[] => {
  const widths: number[] = [];
  for (const row of rows.slice(0, 200)) {
    row.forEach((cell, index) => {
      const value = cell !== null && typeof cell === 'object' && 'value' in cell ? cell.value : cell;
      const length = value instanceof Date ? 16 : String(value ?? '').length;
      widths[index] = Math.max(widths[index] ?? 8, Math.min(40, length + 2));
    });
  }
  return widths.map((width) => ({ width }));
};

const save = async (sheet: SheetData, fileName: string, rtl: boolean): Promise<void> => {
  const writeXlsxFile = (await import('write-excel-file/browser')).default;
  saveBlob(await writeXlsxFile(sheet, { columns: widthOf(sheet), ...(rtl ? { rightToLeft: true } : {}) }).toBlob(), fileName);
};

const headingRow = (labels: string[]): SheetData[number] => labels.map((label) => ({ value: label, fontWeight: 'bold' as const }));

/** The keys of all the rows in order of first appearance, without the internal `id`. */
const keysOf = (rows: Row[]): string[] => {
  const seen = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) if (key !== 'id') seen.add(key);
  return [...seen];
};

export const buildXlsx = async (rows: Row[], fileName: string, options: XlsxOptions = {}): Promise<void> => {
  const keys = keysOf(rows);
  const numberKeys = new Set(options.numberKeys ?? []);
  const sheet: SheetData = [headingRow(keys.map((key) => options.headers?.[key] ?? key)), ...rows.map((row) => keys.map((key) => cellOf(row[key], numberKeys.has(key))))];
  await save(sheet, fileName, options.rtl ?? false);
};

const readBlobText = (blob: Blob): Promise<string> => {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
};

/** The Excel file of a CSV file (its text or the downloaded blob): the same table, typed. */
export const buildXlsxFromCsv = async (csv: string | Blob, fileName: string, options: { rtl?: boolean } = {}): Promise<void> => {
  const text = typeof csv === 'string' ? csv : await readBlobText(csv);
  const [headings = [], ...records] = parseCsv(text);
  const sheet: SheetData = [headingRow(headings), ...records.map((record) => headings.map((_, index) => csvCell(record[index] ?? '')))];
  await save(sheet, fileName, options.rtl ?? false);
};
