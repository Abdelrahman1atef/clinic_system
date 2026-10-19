import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkNoRawTags, checkTokensOnly } from '@clinic/ui/test-kit';
import { findClaims } from '../scripts/check-claims.mjs';

/** 031 (constitution IV, FR-014; LANDING §14): the site styles with tokens only, uses the kit's controls, and promises nothing unbuilt. */
const srcDir = path.resolve(__dirname, '../src');
const FOLDERS = ['components', 'layouts', 'islands', 'pages'];

describe('public site architecture', () => {
  it('uses design tokens only (no raw colours or default palette), .astro files included', () => {
    const { scanned, offenders } = checkTokensOnly(srcDir, FOLDERS, /\.(tsx?|astro)$/);
    expect(scanned).toBeGreaterThan(20);
    expect(offenders).toEqual([]);
  });

  it('uses the kit controls instead of raw form tags', () => {
    const { scanned, offenders } = checkNoRawTags(srcDir, FOLDERS, /\.(tsx|astro)$/);
    expect(scanned).toBeGreaterThan(10);
    expect(offenders).toEqual([]);
  });

  it('never imports both dictionaries into an island (the per-language copy keeps the JavaScript small)', () => {
    const offenders = fs
      .readdirSync(path.join(srcDir, 'islands'))
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /from '\.\.\/i18n(\/index)?'/.test(fs.readFileSync(path.join(srcDir, 'islands', f), 'utf8').replace(/import type[^;]+;/g, '')));
    expect(offenders).toEqual([]);
  });
});

describe('claims guardrail (LANDING §14)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claims-'));
  const page = (name: string, html: string) => fs.writeFileSync(path.join(dir, name), html);

  it('finds a forbidden claim in English and Arabic', () => {
    page('a.html', '<main><p>Fully HIPAA compliant</p></main>');
    page('b.html', '<main><p>متوافق مع التقويم الهجري</p></main>');
    expect(findClaims(dir).sort()).toEqual(['a.html: "HIPAA"', 'b.html: "التقويم الهجري"']);
  });

  it('ignores scripts and blocks marked data-claims-ok', () => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    page('c.html', '<script>const x = "ZATCA";</script><div data-claims-ok><p>We do not claim NPHIES support.</p></div><p>Clean text</p>');
    expect(findClaims(dir)).toEqual([]);
  });
});
