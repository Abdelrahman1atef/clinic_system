import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 033 (T002; LANDING §4, §12 accessibility): the stage tokens are the only colour values of the scenes, and the journey's
 * text stays readable on them — the dark theme's text colours against the stage at WCAG AA (4.5:1 for text), the
 * figure's lines at 3:1 (graphics).
 */
const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
const scene = read('../src/styles/scene.css');
const themes = read('../../packages/ui/styles/themes.css');

const token = (css: string, name: string): string => {
  const match = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!match) throw new Error(`missing --color-${name}`);
  return match[1];
};
const darkBlock = themes.slice(themes.indexOf("[data-theme='dark']"));

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('scene tokens', () => {
  const deep = token(scene, 'scene-deep');

  it('keeps the journey text readable on the stage', () => {
    for (const name of ['text', 'text-secondary', 'primary']) expect(contrast(token(darkBlock, name), deep)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the figure and active regions visible on the stage', () => {
    for (const name of ['scene-line', 'scene-region', 'scene-region-active', 'scene-glow']) expect(contrast(token(scene, name), deep)).toBeGreaterThanOrEqual(3);
  });

  it('is imported by the site stylesheet right after the kit', () => {
    const site = read('../src/styles/site.css');
    expect(site).toMatch(/@import ['"]\.\/scene\.css['"]/);
  });
});
