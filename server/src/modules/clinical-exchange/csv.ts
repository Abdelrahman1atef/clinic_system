/**
 * 021 US14 (clinical_exchange) T134 — plain CSV builder for `format=csv` exports (research R29). Always
 * carries a UTF-8 BOM so Excel on Windows opens Arabic text correctly.
 */
const BOM = '﻿';

const escapeCell = (value: unknown): string => {
  if (value == null) return '';
  const str = Array.isArray(value) ? value.join(';') : String(value);
  if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
};

export const toCsv = (rows: ReadonlyArray<Record<string, unknown>>): Buffer => {
  if (rows.length === 0) return Buffer.from(BOM, 'utf8');
  const headers = Object.keys(rows[0]);
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCell(row[h])).join(','));
  }
  return Buffer.from(BOM + lines.join('\r\n'), 'utf8');
};
