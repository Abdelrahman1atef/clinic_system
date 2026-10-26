import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { checkAxiosOnlyInApiClient, checkGregorianDates, checkThemeInitFirst } from '@clinic/ui/test-kit';

const srcDir = path.resolve(__dirname, '..');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });

const rel = (f: string) => path.relative(srcDir, f).replace(/\\/g, '/');

/** FR-015 / FR-016: one configured API client, no hard-coded backend addresses. */
describe('client architecture', () => {
  // 027: the rules live in @clinic/ui/test-kit so the operator console is held to the same ones.
  const checked = checkAxiosOnlyInApiClient(srcDir);

  it('imports axios only inside api/client.ts', () => {
    expect(checked.scanned).toBeGreaterThan(0);
    expect(checked.axiosImports).toEqual([]);
  });

  it('has no hard-coded backend address outside api/client.ts', () => {
    expect(checked.hardCodedAddresses).toEqual([]);
  });

  it('never mutates axios.defaults', () => {
    expect(checked.axiosDefaultsMutations).toEqual([]);
  });

  it('030: loads the pre-paint theme script first in <head>, with no inline script', () => {
    expect(checkThemeInitFirst(path.resolve(srcDir, '../index.html'))).toEqual([]);
  });

  /**
   * 026 (R11, FR-015): `dangerouslySetInnerHTML` inserts markup without sanitising it — an XSS seam unless the
   * source is known-safe. Only one allowlisted use exists: `QrExportModal` renders an SVG this codebase generates
   * itself (the `qrcode-generator` library's own output, never patient- or user-supplied text).
   */
  const DANGEROUS_HTML_ALLOWLIST = ['components/exchange/QrExportModal.tsx'];

  it('uses dangerouslySetInnerHTML only in the allowlist', () => {
    const offenders = walk(srcDir)
      .filter((f) => !DANGEROUS_HTML_ALLOWLIST.includes(rel(f)))
      .filter((f) => /dangerouslySetInnerHTML/.test(fs.readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  /**
   * Audit 2026-10-25 CLN-02 (wrong-tooth risk): teeth are stored in Universal numbering and shown in the reader's notation
   * through `toothLabelOf` / `toothLabel` / `toothWithSurfacesOf` (components/dental/teeth.ts). Screens that printed the
   * stored number — `#${item.tooth_number}`, `{p.tooth_number}` as text, `tooth_numbers.join(', ')` — showed a dentist
   * working in FDI "#18" for FDI 37. Template keys (`${tooth.tooth_number}-…`) and props (`toothNumber={…}`) are fine.
   */
  it('never shows a stored tooth number without the notation-aware label', () => {
    const RAW = [
      /#\$\{[^}]*tooth/, // `#${item.tooth_number}`
      /[^=\w$]\{[A-Za-z_?.!]*\.tooth_number(?: \?\? '[^']*')?\}/, // JSX text {p.tooth_number}
      /\.tooth_numbers\.join\(/, // a list of stored numbers as text
    ];
    const offenders = walk(srcDir)
      .flatMap((f) =>
        fs
          .readFileSync(f, 'utf8')
          .split(/\r?\n/)
          .map((line, i) => ({ line, at: `${rel(f)}:${i + 1}` }))
          .filter(({ line }) => RAW.some((re) => re.test(line))),
      )
      .map(({ at }) => at);
    expect(offenders).toEqual([]);
  });

  // Audit 2026-10-19 (A13-03): a bare 'ar-SA' date locale showed Arabic dates in the Umm al-Qura (Hijri) calendar.
  it('formats dates with dateLocale() — never a bare ar-SA locale nor the browser’s', () => {
    const { scanned, offenders } = checkGregorianDates(srcDir);
    expect(scanned).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
