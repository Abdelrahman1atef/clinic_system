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

describe('062 FR-041: the one builder (headers, union of keys, joined arrays, typed cells, right-to-left)', () => {
  beforeEach(() => {
    writeXlsxFile.mockClear();
    saveBlob.mockClear();
  });

  const sheetOf = () => (writeXlsxFile.mock.calls[0] as unknown as [{ value: unknown; format?: string }[][], Record<string, unknown>]);

  it('takes the columns from all the rows (a condition and a procedure keep their own columns) and the headings from the caller', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    await buildXlsx([{ tooth: 14, condition: 'caries' }, { tooth: 24, kind: 'filling' }], 'out.xlsx', { headers: { tooth: 'السن', condition: 'الحالة', kind: 'الإجراء' } });
    const [sheet] = sheetOf();
    expect(sheet[0].map((c) => c.value)).toEqual(['السن', 'الحالة', 'الإجراء']);
    expect(sheet[1].map((c) => c.value)).toEqual([14, 'caries', undefined]);
    expect(sheet[2].map((c) => c.value)).toEqual([24, undefined, 'filling']);
  });

  it('joins an array with "; ", writes an object as JSON and a date text as a date, and a decimal text of a named column as a number', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    await buildXlsx([{ surfaces: ['O', 'M'], extra: { a: 1 }, seen: '2026-01-15', amount: '-12.50', phone: '0501234567' }], 'out.xlsx', { numberKeys: ['amount'] });
    const [sheet] = sheetOf();
    const cells = Object.fromEntries(sheet[0].map((h, i) => [String(h.value), sheet[1][i]]));
    expect(cells.surfaces.value).toBe('O; M');
    expect(cells.extra.value).toBe('{"a":1}');
    expect(cells.seen.value).toEqual(new Date(Date.UTC(2026, 0, 15)));
    expect(cells.seen.format).toBe('yyyy-mm-dd');
    expect(cells.amount.value).toBe(-12.5);
    expect(cells.amount.format).toBe('0.00');
    // a code that looks like a number stays text unless its column is named
    expect(cells.phone.value).toBe('0501234567');
  });

  it('asks for a right-to-left sheet only in Arabic', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    await buildXlsx([{ a: 1 }], 'ar.xlsx', { rtl: true });
    expect(sheetOf()[1]).toMatchObject({ rightToLeft: true });
    writeXlsxFile.mockClear();
    await buildXlsx([{ a: 1 }], 'en.xlsx');
    expect(sheetOf()[1]).not.toHaveProperty('rightToLeft');
  });

  it('buildXlsxFromCsv reads the server\'s CSV: the guard taken off, numbers and dates typed, a phone left as text', async () => {
    const { buildXlsxFromCsv } = await import('../../../components/exchange/buildXlsx');
    const csv = '﻿الاسم,الهاتف,الرصيد,التاريخ\r\nسارة,"\'+966500000001",-20.00,2026-11-05\r\nOmar,0501234567,100,';
    await buildXlsxFromCsv(csv, 'segment.xlsx', { rtl: true });
    const [sheet, options] = sheetOf();
    expect(options).toMatchObject({ rightToLeft: true });
    expect(sheet[0].map((c) => c.value)).toEqual(['الاسم', 'الهاتف', 'الرصيد', 'التاريخ']);
    expect(sheet[1].map((c) => c.value)).toEqual(['سارة', '+966500000001', -20, new Date(Date.UTC(2026, 10, 5))]);
    expect(sheet[2].map((c) => c.value)).toEqual(['Omar', '0501234567', 100, undefined]);
  });
});
