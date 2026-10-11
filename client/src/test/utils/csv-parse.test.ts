import { describe, it, expect } from 'vitest';
import { parseCsv } from '../../utils/csv-parse';

describe('parseCsv (RFC 4180)', () => {
  it('parses a simple comma-separated file', () => {
    const { header, rows } = parseCsv('First Name,Last Name,Phone\nJohn,Smith,+966500000001\nJane,Doe,+966500000002');
    expect(header).toEqual(['First Name', 'Last Name', 'Phone']);
    expect(rows).toEqual([
      ['John', 'Smith', '+966500000001'],
      ['Jane', 'Doe', '+966500000002'],
    ]);
  });

  it('detects a semicolon separator from the header line', () => {
    const { header, rows } = parseCsv('First Name;Last Name;Phone\nJohn;Smith;+966500000001');
    expect(header).toEqual(['First Name', 'Last Name', 'Phone']);
    expect(rows).toEqual([['John', 'Smith', '+966500000001']]);
  });

  it('honours quoted cells containing the separator, doubled quotes and embedded newlines', () => {
    const csv = 'Name,Notes\n"Smith, John","Said ""hello""\nand left"\nJane,plain';
    const { header, rows } = parseCsv(csv);
    expect(header).toEqual(['Name', 'Notes']);
    expect(rows).toEqual([
      ['Smith, John', 'Said "hello"\nand left'],
      ['Jane', 'plain'],
    ]);
  });

  it('handles CRLF line endings', () => {
    const { header, rows } = parseCsv('A,B\r\n1,2\r\n3,4');
    expect(header).toEqual(['A', 'B']);
    expect(rows).toEqual([['1', '2'], ['3', '4']]);
  });

  it('ignores a trailing blank line', () => {
    const { rows } = parseCsv('A,B\n1,2\n');
    expect(rows).toEqual([['1', '2']]);
  });

  it('returns an empty header and no rows for an empty string', () => {
    const { header, rows } = parseCsv('');
    expect(header).toEqual([]);
    expect(rows).toEqual([]);
  });
});
