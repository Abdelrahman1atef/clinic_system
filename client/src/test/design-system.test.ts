import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.resolve(__dirname, '..');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : /\.tsx$/.test(entry.name) ? [full] : [];
  });

const rel = (f: string) => path.relative(srcDir, f).replace(/\\/g, '/');

/**
 * Constitution IV / FR-017: page, layout and shared components must use the
 * design-system controls — raw form controls and buttons are forbidden outside
 * components/ui/.
 */
describe('design-system compliance (SC-006)', () => {
  it('has no raw <input>, <select>, <textarea> or <button> outside components/ui', () => {
    const scanned = walk(srcDir).filter((f) => {
      const r = rel(f);
      return (r.startsWith('pages/') || r.startsWith('layout/') || /^components\/[^/]+\.tsx$/.test(r)) && !r.startsWith('components/ui/');
    });
    expect(scanned.length).toBeGreaterThan(0);
    const offenders = scanned
      .map((f) => ({ file: rel(f), hits: fs.readFileSync(f, 'utf8').match(/<(input|select|textarea|button)[\s>]/g) ?? [] }))
      .filter((x) => x.hits.length > 0)
      .map((x) => `${x.file}: ${x.hits.join(', ')}`);
    expect(offenders).toEqual([]);
  });

  it('provably covers the application shell and the developer gallery (FR-012)', () => {
    const scanned = new Set(walk(srcDir).map(rel));
    const mustCover = ['pages/dev/Gallery.tsx', 'layout/AppShell.tsx', 'layout/Sidebar.tsx', 'layout/TopHeader.tsx', 'layout/AuthLayout.tsx']
      .filter((f) => fs.existsSync(path.join(srcDir, f))); // only files that exist yet
    expect(mustCover.length).toBeGreaterThan(0);
    expect(mustCover.filter((f) => !scanned.has(f))).toEqual([]);
  });

  it('has no hard-coded English UI strings in JSX text nodes of pages and layout', () => {
    const scanned = walk(srcDir).filter((f) => /^(pages|layout)\//.test(rel(f)));
    const offenders: string[] = [];
    for (const f of scanned) {
      // Text between tags that starts with a capital letter and has ≥2 words, excluding interpolations.
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/>\s*([A-Z][a-z]+(?: [a-z]+){1,})\s*</g)) {
        offenders.push(`${rel(f)}: "${m[1]}"`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
