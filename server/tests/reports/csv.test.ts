import { CsvNumber, csvNumber, toCsv } from '../../src/shared/csv';

const BOM = '﻿';
const text = (buffer: Buffer) => buffer.toString('utf8');
const lines = (buffer: Buffer) => text(buffer).replace(BOM, '').split('\r\n');

/**
 * 025 T004 (research R8, spec I3; MVP v1.20 §15 rule 15, §21 Reporting #17): the report CSVs use the shared writer
 * with translated headers and the formula guard — `toCsv(rows, { headers, guardFormulas: true })`.
 */
describe('report CSV files (shared/csv.ts)', () => {
  const report = (rows: Record<string, unknown>[], headers: Record<string, string>) => toCsv(rows, { headers, guardFormulas: true });

  it('starts with the UTF-8 byte-order mark and ends lines with CRLF', () => {
    const buffer = report([{ a: 1 }, { a: 2 }], { a: 'A' });
    expect(buffer.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(text(buffer)).toBe(`${BOM}A\r\n1\r\n2`);
  });

  it('quotes cells holding a comma, a quote or a line break (RFC 4180, quotes doubled)', () => {
    const buffer = report([{ name: 'Ali, Sara', note: 'said "no"', address: 'line 1\nline 2' }], { name: 'Name', note: 'Note', address: 'Address' });
    expect(lines(buffer)[1]).toBe('"Ali, Sara","said ""no""","line 1\nline 2"');
  });

  it('writes the columns in the order of the headers map, whatever the row order, and drops other keys', () => {
    const headers = { period_start: 'Period start', period_end: 'Period end', billed: 'Billed', collection_ratio: 'Collection ratio (%)' };
    const buffer = report([{ billed: csvNumber('100.00'), collection_ratio: 85.5, period_end: '2026-10-01', period_start: '2026-10-01', hidden: 'x' }], headers);
    expect(lines(buffer)).toEqual(['Period start,Period end,Billed,Collection ratio (%)', '2026-10-01,2026-10-01,100.00,85.5']);
  });

  it('writes the header row of an empty table', () => {
    expect(text(report([], { a: 'Patient', b: 'Outstanding' }))).toBe(`${BOM}Patient,Outstanding`);
  });

  describe('formula guard (§21 Reporting #17)', () => {
    const cell = (value: unknown) => lines(report([{ v: value }], { v: 'V' }))[1];

    it.each([
      ['=HYPERLINK("http://evil","click")', `"'=HYPERLINK(""http://evil"",""click"")"`],
      ['+201000000', "'+201000000"],
      ['-Sara', "'-Sara"],
      ['@cmd', "'@cmd"],
      ['	Tab', `"'	Tab"`], // C3-11: a cell with a tab is quoted
      ['\rCarriage', `"'\rCarriage"`],
    ])('neutralises the text %j', (value, expected) => {
      expect(cell(value)).toBe(expected);
    });

    it('leaves numbers alone — negative ones included', () => {
      expect(cell(-500)).toBe('-500');
      expect(cell(-739.13)).toBe('-739.13');
      expect(cell(0)).toBe('0');
      expect(cell(42)).toBe('42');
    });

    it('keeps 2-decimal amounts exactly, negative ones unguarded (csvNumber)', () => {
      expect(cell(csvNumber('-739.13'))).toBe('-739.13');
      expect(cell(csvNumber('-500.00'))).toBe('-500.00');
      expect(cell(csvNumber('0.50'))).toBe('0.50');
      expect(cell(csvNumber(12))).toBe('12');
      expect(csvNumber('1200.00')).toBeInstanceOf(CsvNumber);
    });

    it('keeps text that only looks like an amount as text (and guards it)', () => {
      expect(csvNumber('-1+1')).toBe('-1+1');
      expect(cell(csvNumber('-1+1'))).toBe("'-1+1");
      expect(cell('-500.00')).toBe("'-500.00");
    });

    it('leaves dates and ordinary text as they are', () => {
      expect(cell('2026-10-08')).toBe('2026-10-08');
      expect(cell('Composite filling')).toBe('Composite filling');
      expect(cell('1–30')).toBe('1–30');
    });
  });

  it('round-trips Arabic headers and text through UTF-8', () => {
    const headers = { patient: 'المريض', outstanding: 'المستحق', source: 'المصدر' };
    const rows = [
      { patient: 'سارة أحمد', outstanding: csvNumber('1200.00'), source: 'وسائل التواصل الاجتماعي' },
      { patient: '=محمد', outstanding: csvNumber('-50.00'), source: 'إحالة، صديق' },
    ];
    const buffer = report(rows, headers);
    const decoded = Buffer.from(buffer.toString('utf8'), 'utf8');
    expect(decoded.equals(buffer)).toBe(true);
    expect(lines(buffer)).toEqual([
      'المريض,المستحق,المصدر',
      'سارة أحمد,1200.00,وسائل التواصل الاجتماعي',
      "'=محمد,-50.00,إحالة، صديق",
    ]);
  });
});
