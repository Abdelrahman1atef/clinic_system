import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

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
  it('imports axios only inside api/client.ts', () => {
    const offenders = walk(srcDir)
      .filter((f) => rel(f) !== 'api/client.ts')
      .filter((f) => /from ['"]axios['"]/.test(fs.readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('has no hard-coded backend address outside api/client.ts', () => {
    const offenders = walk(srcDir)
      .filter((f) => rel(f) !== 'api/client.ts')
      .filter((f) => /localhost:5000|\/api\/v1/.test(fs.readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('never mutates axios.defaults', () => {
    const offenders = walk(srcDir).filter((f) => /axios\.defaults/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(offenders).toEqual([]);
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
});
