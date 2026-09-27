import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * SC-003: styling goes through design tokens only. Raw colours, arbitrary
 * colour/shadow/radius utilities and Tailwind's default palette classes are
 * forbidden outside src/styles/. Pages join the scan once they are migrated.
 */
const SCAN_LAYOUT = true; // the shell (layout/) is built on tokens
const SCAN_PAGES = true; // screens are recomposed on the kit (US4)

const srcDir = path.resolve(__dirname, '..');
const roots = ['components', ...(SCAN_LAYOUT ? ['layout'] : []), ...(SCAN_PAGES ? ['pages'] : [])]; // components/ includes the kit and feature components

const walk = (dir: string): string[] =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : /\.tsx?$/.test(entry.name) ? [full] : [];
      })
    : [];

const rel = (f: string) => path.relative(srcDir, f).replace(/\\/g, '/');

const PALETTE =
  /\b(bg|text|border|ring|from|to|via|fill|stroke|outline|divide|placeholder|accent|caret|decoration|shadow)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;
const RULES: Array<{ name: string; re: RegExp }> = [
  { name: 'raw hex colour', re: /#[0-9a-fA-F]{3,8}\b/g },
  { name: 'rgb()/rgba()', re: /\brgba?\(/g },
  { name: 'arbitrary colour value', re: /\b(bg|text|border|ring|shadow|outline|fill|stroke|from|to|via)-\[[^\]]*(#|rgb|hsl)[^\]]*\]/g },
  { name: 'arbitrary radius/shadow (use tokens)', re: /\b(rounded(-[a-z]+)?|shadow)-\[[^\]]+\]/g },
  { name: 'default palette class', re: PALETTE },
  // 013 B001-3: white/black surfaces and the untokened bare `shadow` utility bypass the palette too.
  { name: 'non-token surface colour (use bg-surface/bg-bg)', re: /\bbg-(white|black)\b/g },
  { name: 'bare shadow (use shadow-xs…xl)', re: /(?<=[\s"'`])shadow(?=[\s"'`])/g },
];

// Arbitrary *sizes* (w-[46px], text-[12px]) are allowed; colours, radii and shadows must be tokens.

describe('token-only styling (SC-003)', () => {
  const files = roots.flatMap((r) => walk(path.join(srcDir, r)));

  it('scans the kit, layout and pages', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('uses no raw colours, arbitrary colour utilities or default palette classes', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const rule of RULES) {
        for (const m of content.matchAll(rule.re)) {
          offenders.push(`${rel(file)}: ${rule.name} → ${m[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('tokens.css defines the full token set', () => {
  const css = fs.readFileSync(path.join(srcDir, 'styles', 'tokens.css'), 'utf8');
  const defined = new Set([...css.matchAll(/--([a-z0-9-]+)\s*:/g)].map((m) => m[1]));

  const expectedColours = [
    'primary', 'primary-hover', 'primary-strong', 'primary-light', 'primary-soft', 'primary-deep', 'accent', 'accent-soft', 'ring',
    'bg', 'surface', 'surface-subtle', 'border', 'text', 'text-secondary', 'text-faint', 'table-header', 'sidebar-hover',
    ...['success', 'warning', 'info', 'danger'].flatMap((s) => [s, `${s}-bg`, `${s}-text`]),
  ].map((c) => `color-${c}`);
  const expectedText = ['h1', 'h2', 'h3', 'lg', 'md', 'sm'].flatMap((t) => [`text-${t}`, `text-${t}--line-height`, `text-${t}--font-weight`]);
  const expectedSpacing = Array.from({ length: 10 }, (_, i) => `spacing-ds-${i + 1}`).concat(['spacing-sidebar', 'spacing-header']);
  const expectedRadii = ['sm', 'md', 'lg', 'xl', 'pill', 'full'].map((r) => `radius-${r}`);
  const expectedShadows = ['xs', 'sm', 'md', 'lg', 'xl', 'primary'].map((s) => `shadow-${s}`);
  const expectedMisc = ['font-sans', 'font-display', 'font-data', 'container-content', 'container-filter', 'ease-ds', 'duration-fast', 'duration-base'];

  it.each([
    ['colours', expectedColours],
    ['text scale', expectedText],
    ['spacing', expectedSpacing],
    ['radii', expectedRadii],
    ['shadows', expectedShadows],
    ['fonts, layout, motion', expectedMisc],
  ])('defines every %s token', (_group, names) => {
    expect(names.filter((n) => !defined.has(n))).toEqual([]);
  });
});
