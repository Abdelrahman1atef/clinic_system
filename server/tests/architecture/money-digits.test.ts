import fs from 'fs';
import path from 'path';

/**
 * 045 (MVP v1.43 §12 rule 36; audit 2026-10-25 FIN-04): clinic money carries the clinic currency's minor digits. A cents
 * helper, a `'0.00'` literal or a `toFixed(2)` on a clinic money path would silently round fils away — they belong to the
 * platform's SAR billing only. Percentages keep two decimals (allowed when the line names a rate, a percent or `pct`).
 */
const SRC = path.resolve(__dirname, '../../src');
const CLINIC_MONEY_DIRS = [
  'modules/invoice', 'modules/payment', 'modules/insurer-payment', 'modules/billing', 'modules/billing-settings', 'modules/report',
  'modules/service', 'modules/encounter', 'modules/treatment-plan', 'modules/segment', 'modules/campaign', 'modules/communication',
  'modules/message',
];

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

const offences = (pattern: RegExp, allow: (line: string) => boolean = () => false) =>
  CLINIC_MONEY_DIRS.flatMap((dir) => walk(path.join(SRC, dir)))
    .flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map((line, i) => ({ file: path.relative(SRC, file).replace(/\\/g, '/'), line: i + 1, text: line }))
        .filter(({ text }) => !text.trim().startsWith('*') && !text.trim().startsWith('//') && pattern.test(text) && !allow(text))
    )
    .map(({ file, line }) => `${file}:${line}`);

describe('clinic money in the currency digits (§12 rule 36)', () => {
  it('uses no cents helper on a clinic money path', () => {
    expect(offences(/\b(toCents|fromCents)\b/)).toEqual([]);
  });

  it('writes no two-decimal zero', () => {
    expect(offences(/'0\.00'/)).toEqual([]);
  });

  it('formats no clinic amount with toFixed(2) (percentages aside)', () => {
    expect(offences(/toFixed\(2\)/, (line) => /rate|pct|percent/i.test(line))).toEqual([]);
  });

  it('casts no clinic amount to a two-decimal numeric in SQL', () => {
    expect(offences(/numeric\(1[02],\s*2\)/i)).toEqual([]);
  });
});
