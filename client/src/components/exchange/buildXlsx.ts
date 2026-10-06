/**
 * 021 US14 (clinical_exchange) T133/T136 — builds an XLSX file in the browser from the same JSON rows the
 * server returns for `format=json` (FR-088, research R29). `write-excel-file` is lazy-loaded so the permission
 * check stays on the server endpoint, not on a client bundle that is always downloaded.
 */
import type { SheetData } from 'write-excel-file';

type Row = Record<string, unknown>;

export const buildXlsx = async (rows: Row[], fileName: string): Promise<void> => {
  const writeXlsxFile = (await import('write-excel-file')).default;

  const keys = rows.length > 0 ? Object.keys(rows[0]).filter((k) => k !== 'id') : [];

  const headerRow: SheetData[number] = keys.map((key) => ({ value: key }));
  const dataRows: SheetData = rows.map((row) =>
    keys.map((key) => {
      const value = row[key];
      return { value: value === null ? undefined : (value as string | number | boolean | Date | undefined) };
    })
  );

  const sheetRows: SheetData = [headerRow, ...dataRows];

  await writeXlsxFile(sheetRows, { fileName });
};
