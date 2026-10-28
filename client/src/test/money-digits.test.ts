import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 045 (MVP v1.43 §12 rule 36; audit 2026-10-25 FIN-04): the clinic app writes clinic money in its currency's digits. A
 * `toFixed(2)`, a `step="0.01"` or a `'0.00'` on a money path would round fils away or refuse them — percentages and
 * rates keep two decimals (allowed when the line names a rate, a percent or `pct`). The server's twin is
 * `server/tests/architecture/money-digits.test.ts`.
 */
const srcDir = path.resolve(__dirname, '..');
// Perio research statistics and the billing fixture's two-decimal helpers are not clinic money.
const NOT_MONEY = ['pages/PerioResearch.tsx', 'components/perio/', 'components/billing/math.ts'];

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });

const offences = (pattern: RegExp) =>
  walk(srcDir)
    .map((file) => ({ file, name: path.relative(srcDir, file).replace(/\\/g, '/') }))
    .filter(({ name }) => !NOT_MONEY.some((skip) => name.startsWith(skip)))
    .flatMap(({ file, name }) =>
      fs
        .readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map((text, i) => ({ text, at: `${name}:${i + 1}` }))
        .filter(({ text }) => !/^\s*(\*|\/\/|\/\*)/.test(text) && pattern.test(text) && !/rate|pct|percent/i.test(text))
        .map(({ at }) => at)
    );

describe('clinic money in the currency digits (§12 rule 36)', () => {
  it('formats no amount with toFixed(2)', () => {
    expect(offences(/toFixed\(2\)/)).toEqual([]);
  });

  it('steps no money input by 0.01', () => {
    expect(offences(/step=["{']+0\.01/)).toEqual([]);
  });

  it('writes no two-decimal zero', () => {
    expect(offences(/['"]0\.00['"]/)).toEqual([]);
  });
});
