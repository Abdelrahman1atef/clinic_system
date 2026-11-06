/**
 * 021 US14 (clinical_exchange) T133/T136 — builds an XLSX file in the browser from the same JSON rows the
 * server returns for `format=json` (FR-088, research R29). `write-excel-file` is lazy-loaded so the permission
 * check stays on the server endpoint, not on a client bundle that is always downloaded.
 *
 * SEC-11 (write-excel-file 2 -> 4): the browser build is its own entry (`write-excel-file/browser`) and the call returns an object - `.toBlob()` here, saved with the
 * app's own `saveBlob` - instead of taking a `fileName`. A Date value is written as a date (an `yyyy-mm-dd` format) rather than a bare serial number.
 */
import type { SheetData } from 'write-excel-file/browser';
import { saveBlob } from '../../utils/download';

type Row = Record<string, unknown>;

export const buildXlsx = async (rows: Row[], fileName: string): Promise<void> => {
  const writeXlsxFile = (await import('write-excel-file/browser')).default;

  const keys = rows.length > 0 ? Object.keys(rows[0]).filter((k) => k !== 'id') : [];

  const headerRow: SheetData[number] = keys.map((key) => ({ value: key }));
  const dataRows: SheetData = rows.map((row) =>
    keys.map((key) => {
      const value = row[key];
      const cell = value === null ? undefined : (value as string | number | boolean | Date | undefined);
      return cell instanceof Date ? { value: cell, format: 'yyyy-mm-dd' } : { value: cell };
    })
  );

  const sheetRows: SheetData = [headerRow, ...dataRows];

  saveBlob(await writeXlsxFile(sheetRows).toBlob(), fileName);
};
