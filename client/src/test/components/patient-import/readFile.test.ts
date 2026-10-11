import { describe, it, expect, vi } from 'vitest';
import { readImportFile } from '../../../components/patient-import/readFile';

const csvFile = (content: string, name = 'patients.csv') => new File([content], name, { type: 'text/csv' });

describe('readImportFile', () => {
  it('reads a plain UTF-8 CSV without a BOM', async () => {
    const result = await readImportFile(csvFile('First Name,Last Name,Phone\nJohn,Smith,+966500000001'));
    expect(result).toEqual({ ok: true, data: { header: ['First Name', 'Last Name', 'Phone'], rows: [['John', 'Smith', '+966500000001']] } });
  });

  it('reads a UTF-8 CSV with a byte-order mark, stripping it', async () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
    const text = new TextEncoder().encode('First Name,Last Name,Phone\nJohn,Smith,+966500000001');
    const file = new File([bom, text], 'patients.csv', { type: 'text/csv' });
    const result = await readImportFile(file);
    expect(result).toEqual({ ok: true, data: { header: ['First Name', 'Last Name', 'Phone'], rows: [['John', 'Smith', '+966500000001']] } });
  });

  it('refuses Windows-1256 bytes (invalid UTF-8) with patient_import.not_utf8', async () => {
    // 0xC7 is a UTF-8 lead byte expecting a continuation byte; followed by plain ASCII it is invalid UTF-8 —
    // exactly the shape a Windows-1256 byte (e.g. the Arabic ا) takes when fed to a strict UTF-8 decoder.
    const bytes = new Uint8Array([0xc7, 0x41, 0x42, 0x0a, 0x43, 0x44]);
    const file = new File([bytes], 'patients.csv', { type: 'text/csv' });
    const result = await readImportFile(file);
    expect(result).toEqual({ ok: false, error: 'patient_import.not_utf8' });
  });

  it('refuses a file over 5 MB', async () => {
    const big = new File([new Blob([new Uint8Array(5 * 1024 * 1024 + 1)])], 'patients.csv', { type: 'text/csv' });
    const result = await readImportFile(big);
    expect(result).toEqual({ ok: false, error: 'patient_import.too_large' });
  });

  it('refuses a CSV with more than 10,000 data rows', async () => {
    const rows = Array.from({ length: 10_001 }, (_, i) => `John${i},Smith,+96650000${String(i).padStart(4, '0')}`);
    const file = csvFile(`First Name,Last Name,Phone\n${rows.join('\n')}`);
    const result = await readImportFile(file);
    expect(result).toEqual({ ok: false, error: 'patient_import.too_many_rows' });
  });

  it('reads an .xlsx file through read-excel-file', async () => {
    vi.doMock('read-excel-file', () => ({
      default: vi.fn().mockResolvedValue([
        ['First Name', 'Last Name', 'Phone'],
        ['John', 'Smith', '+966500000001'],
      ]),
    }));
    const { readImportFile: readWithMock } = await import('../../../components/patient-import/readFile');
    const file = new File(['ignored - the mock supplies the rows'], 'patients.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const result = await readWithMock(file);
    expect(result).toEqual({ ok: true, data: { header: ['First Name', 'Last Name', 'Phone'], rows: [['John', 'Smith', '+966500000001']] } });
    vi.doUnmock('read-excel-file');
  });
});
