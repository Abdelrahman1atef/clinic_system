import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../utils/csvTable';

describe('parseCsv (062 FR-041)', () => {
  it('reads the server\'s files: the byte-order mark, CRLF, quoted cells with commas, quotes and line breaks', () => {
    const text = '﻿a,b,c\r\n1,"x,y","say ""hi"""\r\n2,"one\r\ntwo",\r\n';
    expect(parseCsv(text)).toEqual([
      ['a', 'b', 'c'],
      ['1', 'x,y', 'say "hi"'],
      ['2', 'one\r\ntwo', ''],
    ]);
  });

  it('a file without a final line break and an empty file', () => {
    expect(parseCsv('a,b\r\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('')).toEqual([]);
  });

  it('keeps Arabic text and an empty last cell', () => {
    expect(parseCsv('الاسم,المدينة\r\nسارة,')).toEqual([['الاسم', 'المدينة'], ['سارة', '']]);
  });
});
