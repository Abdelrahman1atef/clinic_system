import { describe, it, expect, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';

/**
 * SEC-11 (write-excel-file 2 -> 4): the REAL library, not a mock - the workbook `buildXlsx` and the import template write is unzipped and read back, so what a
 * clinic gets in Excel is what is checked: Arabic text, a date as a date, money with its decimals, the sheet's right-to-left view when asked for. The reader
 * here is independent of the writer (plain zip + XML), so a change of writer version can't change what it sees.
 */
const saved: { blob: Blob | null; name: string | null } = { blob: null, name: null };
vi.mock('../../../utils/download', () => ({
  saveBlob: (blob: Blob, name: string) => {
    saved.blob = blob;
    saved.name = name;
  },
}));

const bytesOf = (blob: Blob): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

const workbookOf = async (blob: Blob) => {
  const files = unzipSync(await bytesOf(blob));
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : '');
  return { names: Object.keys(files), sheet: text('xl/worksheets/sheet1.xml'), strings: text('xl/sharedStrings.xml'), styles: text('xl/styles.xml') };
};

describe('the workbook buildXlsx writes (write-excel-file 4, read back)', () => {
  it('is a real .xlsx saved under the given name, with Arabic text intact, a date as a date and a number as a number', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    await buildXlsx(
      [
        { id: 'internal', patient: 'سارة علي', note: 'ألم في الضرس السفلي', amount: 12.345, seen: new Date(Date.UTC(2026, 0, 15)), done: true, empty: null },
        { id: 'internal-2', patient: 'Omar Ali', note: 'Routine', amount: 100, seen: new Date(Date.UTC(2026, 1, 1)), done: false, empty: null },
      ],
      'clinical-export.xlsx'
    );
    expect(saved.name).toBe('clinical-export.xlsx');
    const book = await workbookOf(saved.blob!);
    expect(book.names).toEqual(expect.arrayContaining(['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']));
    // text: the headings (the `id` column is left out) and Arabic, unchanged and unescaped to anything else
    for (const text of ['patient', 'note', 'amount', 'seen', 'سارة علي', 'ألم في الضرس السفلي', 'Omar Ali']) expect(book.strings).toContain(text);
    expect(book.strings).not.toContain('internal');
    // numbers keep every digit
    expect(book.sheet).toContain('<v>12.345</v>');
    expect(book.sheet).toContain('<v>100</v>');
    // a Date is the Excel serial of that day (2026-01-15 = 46037, 2026-02-01 = 46054) under a date format
    expect(book.sheet).toContain('<v>46037</v>');
    expect(book.sheet).toContain('<v>46054</v>');
    expect(book.styles).toMatch(/yyyy-mm-dd/);
  });

  it('writes a header-only sheet for no rows', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    await buildXlsx([], 'empty.xlsx');
    const book = await workbookOf(saved.blob!);
    expect(book.names).toContain('xl/worksheets/sheet1.xml');
  });
});

describe('the patient-import template (write-excel-file 4, read back)', () => {
  it('has the bilingual heading row and the example row, Arabic included', async () => {
    const { downloadXlsxTemplate, TEMPLATE_FILE_NAME } = await import('../../../components/patient-import/template');
    await downloadXlsxTemplate(
      [
        { key: 'first_name', heading_en: 'First name', heading_ar: 'الاسم الأول', example: 'Sara', required: true },
        { key: 'phone', heading_en: 'Phone', heading_ar: 'الهاتف', example: '0501234567', required: true },
      ] as never,
      'ar'
    );
    expect(saved.name).toBe(`${TEMPLATE_FILE_NAME}.xlsx`);
    const book = await workbookOf(saved.blob!);
    for (const text of ['الاسم الأول', 'الهاتف', 'Sara', '0501234567']) expect(book.strings).toContain(text);
  });
});

describe('what the library offers the 062 export work (read back from a real file)', () => {
  it('writes a right-to-left sheet view, three-decimal money and column widths when asked for', async () => {
    const writeXlsxFile = (await import('write-excel-file/browser')).default;
    const blob = await writeXlsxFile(
      [
        [{ value: 'المبلغ', fontWeight: 'bold' }, { value: 'التاريخ' }],
        [{ value: 12.345, format: '#,##0.000' }, { value: new Date(Date.UTC(2026, 0, 15)), format: 'yyyy-mm-dd' }],
      ],
      { rightToLeft: true, columns: [{ width: 18 }, { width: 14 }] }
    ).toBlob();
    const book = await workbookOf(blob);
    expect(book.sheet).toMatch(/rightToLeft="1"/);
    expect(book.sheet).toContain('<v>12.345</v>');
    expect(book.sheet).toMatch(/<col [^>]*width="18"/);
    expect(book.styles).toContain('#,##0.000');
  });
});

describe('062 FR-041: the one builder, read back from real files', () => {
  it('an Arabic file is a right-to-left sheet with the caller\'s headings, joined arrays and typed cells; an English one is not', async () => {
    const { buildXlsx } = await import('../../../components/exchange/buildXlsx');
    await buildXlsx([{ id: 'x', name: 'سارة علي', surfaces: ['O', 'M'], amount: '12.50', seen: '2026-01-15' }], 'ar.xlsx', {
      rtl: true,
      headers: { name: 'الاسم', surfaces: 'الأسطح', amount: 'المبلغ', seen: 'التاريخ' },
      numberKeys: ['amount'],
    });
    const arabic = await workbookOf(saved.blob!);
    expect(arabic.sheet).toMatch(/rightToLeft="1"/);
    for (const text of ['الاسم', 'الأسطح', 'المبلغ', 'التاريخ', 'سارة علي', 'O; M']) expect(arabic.strings).toContain(text);
    expect(arabic.sheet).toContain('<v>12.5</v>');
    expect(arabic.sheet).toContain('<v>46037</v>');
    expect(arabic.strings).not.toContain('[object Object]');
    await buildXlsx([{ name: 'Sara' }], 'en.xlsx');
    expect((await workbookOf(saved.blob!)).sheet).not.toMatch(/rightToLeft="1"/);
  });

  it('a CSV file becomes the same table in Excel: Arabic text, the formula guard taken off, a negative amount and a date typed', async () => {
    const { buildXlsxFromCsv } = await import('../../../components/exchange/buildXlsx');
    await buildXlsxFromCsv('﻿الاسم,الهاتف,الرصيد,التاريخ\r\nسارة,"\'+966500000001",-20.00,2026-11-05', 'segment.xlsx', { rtl: true });
    const book = await workbookOf(saved.blob!);
    expect(book.sheet).toMatch(/rightToLeft="1"/);
    for (const text of ['الاسم', 'الهاتف', 'سارة', '+966500000001']) expect(book.strings).toContain(text);
    expect(book.strings).not.toContain("'+966500000001");
    expect(book.sheet).toContain('<v>-20</v>');
    expect(book.sheet).toContain('<v>46331</v>');
  });
});
