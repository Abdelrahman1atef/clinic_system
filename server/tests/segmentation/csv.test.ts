import { toCsv } from '../../src/shared/csv';
import { toCsv as exchangeToCsv } from '../../src/modules/clinical-exchange/csv';

const BOM = '﻿';
const text = (buffer: Buffer) => buffer.toString('utf8');

/** 024 T006 (research R6; MVP v1.19 §14 rule 11, §21 *Segmentation* #11): the shared CSV writer. */
describe('shared CSV writer', () => {
  it('is the one the clinical exports use (re-exported, no behaviour change)', () => {
    expect(exchangeToCsv).toBe(toCsv);
  });

  it('writes a byte-order mark, the first row’s keys as headers and CRLF line ends', () => {
    const csv = text(toCsv([{ a: 1, b: 'x' }, { a: 2, b: 'y' }]));
    expect(csv).toBe(`${BOM}a,b\r\n1,x\r\n2,y`);
    expect(toCsv([{ a: 1 }]).subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  });

  it('062 FR-041: without headers the columns are the keys of all the rows in order of first appearance, so rows of different kinds keep every column', () => {
    const csv = text(toCsv([{ tooth: 14, condition: 'caries' }, { tooth: 24, kind: 'filling' }]));
    expect(csv).toBe(`${BOM}tooth,condition,kind\r\n14,caries,\r\n24,,filling`);
  });

  it('writes only the byte-order mark for no rows and no headers', () => {
    expect(text(toCsv([]))).toBe(BOM);
  });

  it('quotes cells with commas, quotes and line breaks (quotes doubled), joins arrays with ; and leaves null empty', () => {
    const csv = text(toCsv([{ a: 'x,y', b: 'say "hi"', c: 'one\ntwo', d: 'one\rtwo', e: ['VIP', 'Ortho'], f: null, g: undefined, h: true }]));
    expect(csv.split('\r\n')[1]).toBe('"x,y","say ""hi""","one\ntwo","one\rtwo","VIP;Ortho",,,true');
  });

  it('keeps Arabic text as UTF-8', () => {
    expect(text(toCsv([{ name: 'سارة أحمد' }]))).toBe(`${BOM}name\r\nسارة أحمد`);
  });

  describe('headers', () => {
    it('takes the columns in the order of the map and writes their labels', () => {
      const csv = text(toCsv([{ b: 2, a: 1, extra: 'dropped' }], { headers: { a: 'First, column', b: 'رقم المريض' } }));
      expect(csv).toBe(`${BOM}"First, column",رقم المريض\r\n1,2`);
    });

    it('writes the header row even with no rows', () => {
      expect(text(toCsv([], { headers: { a: 'A', b: 'B' } }))).toBe(`${BOM}A,B`);
    });

    it('leaves a column the row does not have empty', () => {
      expect(text(toCsv([{ a: 1 }], { headers: { a: 'A', b: 'B' } }))).toBe(`${BOM}A,B\r\n1,`);
    });
  });

  describe('formula guard', () => {
    const one = (value: unknown, guardFormulas = true) => text(toCsv([{ v: value }], { guardFormulas })).split('\r\n')[1];

    it.each([
      ['=1+1', "'=1+1"],
      ['+966500000000', "'+966500000000"],
      ['-2', "'-2"],
      ['@SUM(A1)', "'@SUM(A1)"],
      ['	cmd', `"'	cmd"`], // C3-11: a tab is quoted too
      ['\rcmd', `"'\rcmd"`],
      ['=HYPERLINK("http://x","y")', `"'=HYPERLINK(""http://x"",""y"")"`],
    ])('prefixes %j with a quote', (value, expected) => {
      expect(one(value)).toBe(expected);
    });

    it('leaves other text, numbers and booleans alone', () => {
      expect(one('Sara')).toBe('Sara');
      expect(one('1+1=2')).toBe('1+1=2');
      expect(one(' =1')).toBe(' =1');
      expect(one(-5)).toBe('-5');
      expect(one(0)).toBe('0');
      expect(one(false)).toBe('false');
    });

    it('checks an array cell as the text it is written as', () => {
      expect(one(['=cmd', 'VIP'])).toBe(`"'=cmd;VIP"`);
    });

    it('is off unless asked for (the clinical exports)', () => {
      expect(one('=1+1', false)).toBe('=1+1');
      expect(text(toCsv([{ v: '=1+1' }])).split('\r\n')[1]).toBe('=1+1');
    });

    it('guards a header label too', () => {
      expect(text(toCsv([], { headers: { v: '=label' }, guardFormulas: true }))).toBe(`${BOM}'=label`);
    });
  });

  // Finish plan B3 (audit C3-11): the list separator cannot be used to start a formula in a second piece.
  it('C3-11: guards every ;-separated piece of an array cell and quotes a cell holding ; or a tab', () => {
    const rows = text(toCsv([{ tags: ['x', '=1+1'], note: 'a;=2+2', tab: 'a\tb', plain: 'ok' }], { guardFormulas: true })).split('\r\n')[1];
    expect(rows).toBe(`"x;'=1+1","a;'=2+2","a\tb",ok`);
  });

});
