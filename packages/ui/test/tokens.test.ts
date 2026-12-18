import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { checkTokensOnly, RAW_HEX_COLOUR } from '../test-kit/arch-checks';

/**
 * SC-003 (027 T030): the kit itself styles through design tokens only, and tokens.css defines the full token set every
 * app builds on. The apps run the same scan over their own source (`checkTokensOnly` from `@clinic/ui/test-kit`).
 */
const stylesDir = path.resolve(__dirname, '../styles');

describe('token-only styling of the kit (SC-003)', () => {
  const { scanned, offenders } = checkTokensOnly(path.resolve(__dirname, '../src'), ['.']);

  it('scans the kit', () => {
    expect(scanned).toBeGreaterThan(20);
  });

  it('uses no raw colours, arbitrary colour utilities or default palette classes', () => {
    expect(offenders).toEqual([]);
  });
});

describe('the raw-hex-colour rule (#224, #249)', () => {
  const matches = (text: string) => [...text.matchAll(RAW_HEX_COLOUR)].map((m) => m[0]);

  it('does not read an issue reference in a comment as a colour', () => {
    // Both of these failed a build: a comment citing the issue was reported as a raw hex colour.
    expect(matches('// #249: the fallback is not an outage')).toEqual([]);
    expect(matches('see #224 for the first time')).toEqual([]);
    expect(matches('// #1234 is four digits')).toEqual([]);
  });

  it('still catches a real colour, in every length a browser accepts', () => {
    expect(matches('color: #fff')).toEqual(['#fff']);
    expect(matches('color: #ffff')).toEqual(['#ffff']);
    expect(matches('color: #ffffff')).toEqual(['#ffffff']);
    expect(matches('color: #ffffffcc')).toEqual(['#ffffffcc']);
    expect(matches('bg-[#0a0]')).toEqual(['#0a0']);
  });

  it('does not match a run longer than eight digits, or a five-digit run', () => {
    expect(matches('#123456789')).toEqual([]);
    expect(matches('#12345')).toEqual([]);
  });
});

describe('tokens.css defines the full token set', () => {
  const css = fs.readFileSync(path.join(stylesDir, 'tokens.css'), 'utf8');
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
