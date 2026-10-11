import { parseCsv } from '../../utils/csv-parse';

/**
 * 026 US5 (R31, T056, FR-045): reads a patient-import file in the browser — nothing is sent to the server until the
 * file is checked for size, encoding and row count. `.xlsx` is parsed with a lazily-loaded `read-excel-file` (kept
 * out of the main bundle, same idiom as `components/exchange/buildXlsx.ts`); `.csv` is decoded as UTF-8 (BOM
 * stripped) and parsed with `utils/csv-parse.ts`. The server re-checks everything (R31) — this is the client's own
 * first check, so a mistake is caught before a round trip.
 */
export const MAX_FILE_SIZE = 5 * 1024 * 1024;
export const MAX_ROWS = 10_000;

export interface ReadFileResult {
  header: string[];
  rows: string[][];
}

/** A `patient_import.*` translation key (contracts/ui.md *Reading errors*). */
export type ReadFileError = 'patient_import.too_large' | 'patient_import.not_utf8' | 'patient_import.too_many_rows' | 'patient_import.unreadable';

export type ReadFileOutcome = { ok: true; data: ReadFileResult } | { ok: false; error: ReadFileError };

const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

const cellToString = (cell: unknown): string => {
  if (cell == null) return '';
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  return String(cell);
};

/** `FileReader` rather than `Blob.arrayBuffer()` — the more broadly supported of the two (and the only one some
 * test environments implement), with no behavioural difference for a local file this size. */
const arrayBufferOf = (file: File): Promise<ArrayBuffer> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('file read failed'));
    reader.readAsArrayBuffer(file);
  });

const readCsv = async (file: File): Promise<ReadFileOutcome> => {
  const buffer = await arrayBufferOf(file);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return { ok: false, error: 'patient_import.not_utf8' };
  }
  const { header, rows } = parseCsv(stripBom(text));
  if (header.length === 0) return { ok: false, error: 'patient_import.unreadable' };
  if (rows.length > MAX_ROWS) return { ok: false, error: 'patient_import.too_many_rows' };
  return { ok: true, data: { header, rows } };
};

const readXlsx = async (file: File): Promise<ReadFileOutcome> => {
  const readXlsxFile = (await import('read-excel-file')).default;
  const sheetRows = await readXlsxFile(file);
  const stringRows = sheetRows.map((row) => row.map(cellToString));
  const [header, ...rows] = stringRows;
  if (!header || header.length === 0) return { ok: false, error: 'patient_import.unreadable' };
  if (rows.length > MAX_ROWS) return { ok: false, error: 'patient_import.too_many_rows' };
  return { ok: true, data: { header, rows } };
};

/** Reads one picked file (contracts/ui.md Step 1 *Choose file*): size first, then format-specific parsing. */
export const readImportFile = async (file: File): Promise<ReadFileOutcome> => {
  if (file.size > MAX_FILE_SIZE) return { ok: false, error: 'patient_import.too_large' };
  try {
    return /\.xlsx$/i.test(file.name) ? await readXlsx(file) : await readCsv(file);
  } catch {
    return { ok: false, error: 'patient_import.unreadable' };
  }
};
