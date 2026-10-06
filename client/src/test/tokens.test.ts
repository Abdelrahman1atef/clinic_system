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
  const expectedSpacing = Array.from({ length: 10 }, (_, i) => `spacing-ds-${i + 1}`).concat(['spacing-sidebar', 'spacing-sidebar-rail', 'spacing-header']);
  const expectedRadii = ['sm', 'md', 'lg', 'xl', 'pill', 'full'].map((r) => `radius-${r}`);
  const expectedShadows = ['xs', 'sm', 'md', 'lg', 'xl', 'primary'].map((s) => `shadow-${s}`);
  const expectedMisc = ['font-sans', 'font-display', 'font-data', 'container-content', 'container-filter', 'ease-ds', 'duration-fast', 'duration-base'];
  // 021 research R16: one colour per DentalMaterial (data-model A.2), the periodontal heatmap scale, the
  // comparison classes and the research chart series.
  const MATERIALS = [
    'amalgam', 'composite', 'glass-ionomer', 'temporary', 'lithium-disilicate', 'gold', 'zirconia', 'metal', 'metal-ceramic',
    'telescopic', 'fibre', 'acrylic', 'metal-framework',
  ];
  const expectedClinical = [
    ...MATERIALS.map((m) => `material-${m}`),
    ...[1, 2, 3, 4, 5].map((step) => `heatmap-${step}`),
    ...['improved', 'stable', 'worse'].map((c) => `compare-${c}`),
    ...[1, 2, 3].map((series) => `research-${series}`),
    // 021 US16 (FR-107): the waiting list's visit-category colours, each with its soft background.
    ...['new', 'followup', 'emergency'].flatMap((kind) => [`visit-${kind}`, `visit-${kind}-bg`]),
    // 021 US8 (FR-057): the Advanced chart's pulp and bone & gum layers.
    'pulp', 'bone', 'gum',
  ].map((c) => `color-${c}`);

  it.each([
    ['colours', expectedColours],
    ['clinical chart colours (021)', expectedClinical],
    ['text scale', expectedText],
    ['spacing', expectedSpacing],
    ['radii', expectedRadii],
    ['shadows', expectedShadows],
    ['fonts, layout, motion', expectedMisc],
  ])('defines every %s token', (_group, names) => {
    expect(names.filter((n) => !defined.has(n))).toEqual([]);
  });

  const value = (name: string) => css.match(new RegExp(`--${name}\\s*:\\s*(#[0-9a-fA-F]{6})`))?.[1] ?? '';
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  it('keeps every visit-category label readable on its soft background and on the surface (≥ 4.5:1)', () => {
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(value(a)), luminance(value(b))].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const kind of ['new', 'followup', 'emergency']) {
      expect(contrast(`color-visit-${kind}`, `color-visit-${kind}-bg`)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(`color-visit-${kind}`, 'color-surface')).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the heatmap scale one hue running light to dark', () => {
    const steps = [1, 2, 3, 4, 5].map((s) => luminance(value(`color-heatmap-${s}`)));
    expect(steps.every((l) => !Number.isNaN(l))).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => b - a));
    expect(new Set(steps).size).toBe(5);
  });
});
