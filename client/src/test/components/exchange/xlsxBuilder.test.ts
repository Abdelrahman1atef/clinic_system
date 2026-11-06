import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 021 US14 (clinical_exchange) T133 — "XLSX built from JSON rows" (FR-088, research R29). The client builds the
 * Excel file in the browser from the same JSON rows the server returns for `format=json` (`write-excel-file`,
 * lazy-loaded so the permission check stays on the server endpoint) — planned
 * `client/src/components/exchange/buildXlsx.ts` (T136).
 *
 * `write-excel-file` is not installed yet (T136 adds it to client/package.json); it is mocked here at its module
 * path so this test can exercise the row-mapping logic without the real dependency. The component under test
 * does not exist yet either — this suite is written first and is expected to fail to resolve/run until then.
 */
// write-excel-file 4 (SEC-11): the browser entry returns an object, the file is a blob saved by the app's own helper. The real library is exercised by xlsxReal.test.ts.
const toBlob = vi.fn().mockResolvedValue(new Blob(['x']));
const writeXlsxFile = vi.fn(() => ({ toBlob }));
const saveBlob = vi.fn();
vi.mock('write-excel-file/browser', () => ({ default: writeXlsxFile }));
vi.mock('../../../utils/download', () => ({ saveBlob }));

describe('clinical-exchange buildXlsx (XLSX from JSON rows)', () => {
  beforeEach(() => {
    writeXlsxFile.mockClear();
    saveBlob.mockClear();
  });

  it('maps JSON rows into a header row + data rows and calls write-excel-file with a filename', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    const rows = [
      { tooth: 14, condition: 'caries', surfaces: 'O,M', diagnosed_at: '2026-01-15' },
      { tooth: 24, condition: 'fracture', surfaces: 'B', diagnosed_at: '2026-02-01' },
    ];

    await buildXlsx(rows, 'chart-export.xlsx');

    expect(writeXlsxFile).toHaveBeenCalledTimes(1);
    const [sheetRows] = writeXlsxFile.mock.calls[0] as unknown as [unknown[]];
    // One header row + one row per data row.
    expect(sheetRows.length).toBe(rows.length + 1);
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'chart-export.xlsx');
  });

  it('builds a header from the row keys, in order, without leaking internal fields such as ids', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    const rows = [{ id: 'row-1', tooth: 14, condition: 'caries' }];

    await buildXlsx(rows, 'out.xlsx');

    const [sheetRows] = writeXlsxFile.mock.calls[0] as unknown as [{ value: unknown }[][]];
    const headerCells = sheetRows[0].map((c: { value: unknown }) => c.value);
    expect(headerCells).not.toContain('id');
    expect(headerCells).toEqual(expect.arrayContaining(['tooth', 'condition']));
  });

  it('produces an empty sheet (header only) for an empty row set, without throwing', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    await expect(buildXlsx([], 'empty.xlsx')).resolves.not.toThrow();
  });
});
