import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { checkAxiosOnlyInApiClient, checkGregorianDates, checkKitKeys, checkLocaleParity, checkNoRawTags, checkThemeInitFirst, checkTokensOnly } from '@clinic/ui/test-kit';

/**
 * 027 T046 (FR-040, FR-041, FR-042): the operator console is held to the same design-system and architecture rules as
 * the clinic app — the shared checks from `@clinic/ui/test-kit` run against this app's source and catalogues.
 */
const srcDir = path.resolve(__dirname, '..');
const localesDir = path.resolve(__dirname, '../../public/locales');

describe('operator console architecture', () => {
  it('uses no raw <input>, <select>, <textarea> or <button> (the kit renders them)', () => {
    const { scanned, offenders } = checkNoRawTags(srcDir);
    expect(scanned).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it('styles through design tokens only', () => {
    const { scanned, offenders } = checkTokensOnly(srcDir);
    expect(scanned).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it('imports axios only inside api/client.ts, with no hard-coded backend address elsewhere', () => {
    const checked = checkAxiosOnlyInApiClient(srcDir, { addressPattern: /localhost:5000|\/api\/v1/ });
    expect(checked.scanned).toBeGreaterThan(0);
    expect(checked.axiosImports).toEqual([]);
    expect(checked.hardCodedAddresses).toEqual([]);
    expect(checked.axiosDefaultsMutations).toEqual([]);
  });

  it('has en/ar parity (keys, plural forms, no empty strings)', () => {
    expect(checkLocaleParity(localesDir)).toEqual([]);
  });

  it('defines every key the shared kit reads, in both languages', () => {
    expect(checkKitKeys(localesDir)).toEqual([]);
  });

  it('030: loads the pre-paint theme script first in <head>, with no inline script', () => {
    expect(checkThemeInitFirst(path.resolve(srcDir, '../index.html'))).toEqual([]);
  });

  // Audit 2026-10-19 (A13-03): a bare 'ar-SA' (or the browser's) locale showed Arabic dates in the Umm al-Qura calendar.
  it('formats dates with dateLocale() — never a bare ar-SA locale nor the browser’s', () => {
    const { scanned, offenders } = checkGregorianDates(srcDir);
    expect(scanned).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it('never stores a token or session in browser storage', async () => {
    const { default: fs } = await import('node:fs');
    const offenders: string[] = [];
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'test' ? [] : walk(path.join(dir, e.name))) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
    for (const file of walk(srcDir)) {
      if (/\b(localStorage|sessionStorage|indexedDB)\b/.test(fs.readFileSync(file, 'utf8'))) offenders.push(path.relative(srcDir, file));
    }
    expect(offenders).toEqual([]);
  });

  // 062 (FR-050): every download goes through the kit's saveBlob (the URL is revoked after a real delay) - no private copy, no revoke here.
  it('062: saves files only through @clinic/ui/download - no local saveBlob and no revokeObjectURL', async () => {
    const { default: fs } = await import('node:fs');
    const offenders: string[] = [];
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'test' ? [] : walk(path.join(dir, e.name))) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
    for (const file of walk(srcDir)) {
      const text = fs.readFileSync(file, 'utf8');
      const name = path.relative(srcDir, file).split(path.sep).join('/');
      if (/revokeObjectURL/.test(text)) offenders.push(`${name}: revokeObjectURL`);
      if (/(const|function)\s+saveBlob\b/.test(text)) offenders.push(`${name}: a local saveBlob`);
      if (/window\.print\(/.test(text)) offenders.push(`${name}: window.print()`);
    }
    expect(offenders).toEqual([]);
  });
});
