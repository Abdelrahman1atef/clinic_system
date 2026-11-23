import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 030 (FR-001, FR-003, FR-021, FR-022; research R1–R3): the light set (`@theme` in tokens.css) and the dark set
 * (`themes.css`) of the same tokens. Every colour token has a dark value unless it only ever appears inside a light
 * island; the island block repeats the light values exactly; both blocks are screen-only so print is always light; the
 * documented text and non-text pairs reach WCAG 2.2 AA in both themes.
 */
const stylesDir = path.resolve(__dirname, '../styles');
const tokensCss = fs.readFileSync(path.join(stylesDir, 'tokens.css'), 'utf8');
const themesCss = fs.readFileSync(path.join(stylesDir, 'themes.css'), 'utf8');

/** Light-island-only tokens (research R3): validated on a light surface, carry clinical meaning, no dark value. */
export const SAME_IN_BOTH_THEMES = [
  // The dark inks (amalgam, metal, metal-ceramic, metal-framework) have a dark value since the tooth chart follows the theme (2026-10-31).
  ...['composite', 'glass-ionomer', 'temporary', 'lithium-disilicate', 'gold', 'zirconia', 'telescopic', 'fibre', 'acrylic'].map(
    (m) => `material-${m}`
  ),
  'pulp',
  'bone',
  'gum',
  ...[1, 2, 3, 4, 5].map((n) => `heatmap-${n}`),
  ...[1, 2, 3].map((n) => `research-${n}`),
  ...[1, 2, 3].map((n) => `chart-${n}`),
].map((name) => `color-${name}`);

const declarations = (block: string) => new Map([...block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

const themeBlock = /@theme\s*\{([\s\S]*?)\n\}/.exec(tokensCss)?.[1] ?? '';
const light = declarations(themeBlock);
const blockOf = (theme: 'dark' | 'light') => new RegExp(`\\[data-theme='${theme}'\\]\\s*\\{([^}]*)\\}`).exec(themesCss)?.[1] ?? '';
const dark = declarations(blockOf('dark'));
const island = declarations(blockOf('light'));
const colourTokens = [...light.keys()].filter((name) => name.startsWith('color-'));

const rgb = (value: string): [number, number, number, number] => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as [number, number, number, number];
  const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)$/.exec(value);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : Number(fn[4])];
  throw new Error(`not a colour: ${value}`);
};
/** A translucent colour painted over an opaque base. */
const over = (top: string, base: string): [number, number, number, number] => {
  const [r, g, b, a] = rgb(top);
  const [br, bg, bb] = rgb(base);
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a), 1];
};
const luminance = ([r, g, b]: [number, number, number, number]) => {
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const ratio = (a: [number, number, number, number], b: [number, number, number, number]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// data-model.md *Contrast pairs* (foreground, background).
const TEXT_PAIRS: [string, string][] = [
  ...['text', 'text-secondary', 'text-faint'].flatMap((fg) => ['bg', 'surface', 'surface-subtle', 'table-header'].map((bg): [string, string] => [fg, bg])),
  ['primary', 'surface'],
  ['primary', 'bg'],
  ['on-primary', 'primary'],
  ['on-primary', 'primary-hover'],
  ['primary-strong', 'primary-soft'],
  ['primary-deep', 'primary-soft'],
  ...['success', 'warning', 'info', 'danger'].flatMap((s): [string, string][] => [[`${s}-text`, `${s}-bg`], [s, 'surface'], [s, 'bg']]),
  ...['new', 'followup', 'emergency'].flatMap((k): [string, string][] => [[`visit-${k}`, `visit-${k}-bg`], [`visit-${k}`, 'surface']]),
  ...['improved', 'stable', 'worse'].map((c): [string, string] => [`compare-${c}`, 'surface']),
  ['accent', 'surface'],
  ['text', 'accent-soft'],
  ['text-secondary', 'accent-soft'],
  // 068: the teal rail (side menu) — its labels, group names and the selected item's own fill.
  ['rail-text', 'rail'],
  ['rail-muted', 'rail'],
  ['rail-active-text', 'rail-active'],
];
const UI_PAIRS: [string, string][] = [
  ['ring', 'surface'],
  ['ring', 'bg'],
  ['control-border', 'surface'],
  ['control-border', 'bg'],
];

const palettes = { light, dark: new Map([...light, ...dark]) } as const;
const colour = (palette: Map<string, string>, name: string) => rgb(palette.get(`color-${name}`) ?? '');

describe('two themes of one token set (030)', () => {
  it('finds both theme blocks inside a screen-only media query', () => {
    expect(themesCss).toMatch(/@media screen\s*\{[\s\S]*\[data-theme='dark'\][\s\S]*\[data-theme='light'\][\s\S]*\}\s*$/);
    expect(dark.size).toBeGreaterThan(30);
    expect(blockOf('dark')).toMatch(/color-scheme:\s*dark/);
    expect(blockOf('light')).toMatch(/color-scheme:\s*light/);
  });

  it('gives every colour token a dark value unless it is light-island only (FR-001, FR-021)', () => {
    const missing = colourTokens.filter((name) => !dark.has(name) && !SAME_IN_BOTH_THEMES.includes(name));
    expect(missing).toEqual([]);
    expect(SAME_IN_BOTH_THEMES.filter((name) => dark.has(name))).toEqual([]);
  });

  it('only overrides tokens the light set defines', () => {
    expect([...dark.keys()].filter((name) => !light.has(name))).toEqual([]);
  });

  it('repeats the light values exactly in the island block', () => {
    expect([...island.keys()].sort()).toEqual([...dark.keys()].sort());
    const drift = [...island].filter(([name, value]) => light.get(name) !== value).map(([name]) => name);
    expect(drift).toEqual([]);
  });

  it.each(['light', 'dark'] as const)('reaches 4.5:1 for every text pair in %s (FR-003, FR-022)', (theme) => {
    const palette = palettes[theme];
    const failing = TEXT_PAIRS.map(([fg, bg]) => ({ pair: `${fg} on ${bg}`, r: ratio(colour(palette, fg), colour(palette, bg)) })).filter(({ r }) => r < 4.5);
    expect(failing).toEqual([]);
    const tint = over(palette.get('color-primary-light') ?? '', palette.get('color-surface') ?? '');
    expect(ratio(colour(palette, 'primary'), tint)).toBeGreaterThanOrEqual(4.5);
    const railHover = over(palette.get('color-rail-hover') ?? '', palette.get('color-rail') ?? '');
    expect(ratio(colour(palette, 'rail-text'), railHover)).toBeGreaterThanOrEqual(4.5);
  });

  // The tooth chart follows the theme: every material, pulp, bone and gum ink reads against the dark page surface (the light set was validated on white).
  it('keeps the tooth chart inks at 3:1 against the dark surface', () => {
    const palette = palettes.dark;
    const inks = [...['amalgam', 'composite', 'glass-ionomer', 'temporary', 'lithium-disilicate', 'gold', 'zirconia', 'metal', 'metal-ceramic', 'telescopic', 'fibre', 'acrylic', 'metal-framework'].map((m) => `material-${m}`), 'pulp', 'bone', 'gum'];
    const failing = inks.map((ink) => ({ ink, r: ratio(colour(palette, ink), colour(palette, 'surface')) })).filter(({ r }) => r < 3);
    expect(failing).toEqual([]);
  });

  it.each(['light', 'dark'] as const)('reaches 3:1 for focus rings and control borders in %s', (theme) => {
    const palette = palettes[theme];
    const failing = UI_PAIRS.map(([fg, bg]) => ({ pair: `${fg} on ${bg}`, r: ratio(colour(palette, fg), colour(palette, bg)) })).filter(({ r }) => r < 3);
    expect(failing).toEqual([]);
  });
});
