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

  it('keeps the bones and organs of the layered figure visible on the stage (036 FR-012)', () => {
    for (const name of ['scene-bone', 'scene-organ']) expect(contrast(token(scene, name), deep)).toBeGreaterThanOrEqual(3);
  });
});

/**
 * 036 (T006; US3; MVP v1.32 G34; FR-010, SC-003): the heart and lungs move only without a reduced-motion preference,
 * for at most 5 seconds by themselves (WCAG 2.2.2), and again only while pointed at.
 */
describe('figure motion', () => {
  const MEDIA = '@media (prefers-reduced-motion: no-preference)';
  /** The bodies of every no-preference block, and the stylesheet without them. */
  const split = (css: string) => {
    const inside: string[] = [];
    let outside = '';
    let from = 0;
    for (let at = css.indexOf(MEDIA); at >= 0; at = css.indexOf(MEDIA, from)) {
      outside += css.slice(from, at);
      const open = css.indexOf('{', at);
      let depth = 1;
      let i = open + 1;
      for (; depth > 0; i += 1) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0;
      inside.push(css.slice(open + 1, i - 1));
      from = i;
    }
    return { inside: inside.join('\n'), outside: outside + css.slice(from) };
  };
  const { inside, outside } = split(scene);
  const rules = [...inside.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
  const animated = rules
    .map((r) => ({ ...r, parts: r.body.match(/(?:^|;)\s*animation:\s*([^;]+)/)?.[1].trim().split(/\s+/) }))
    .filter((r): r is typeof r & { parts: string[] } => !!r.parts);
  const seconds = (parts: string[]) => {
    const value = parts.find((p) => /^\d+(\.\d+)?m?s$/.test(p))!;
    return value.endsWith('ms') ? Number(value.slice(0, -2)) / 1000 : Number(value.slice(0, -1));
  };
  const count = (parts: string[]) => (parts.includes('infinite') ? Infinity : Number(parts.find((p) => /^\d+$/.test(p)) ?? 1));
  const opening = (name: string) => animated.filter((r) => r.parts[0] === name && !r.selector.includes('is-pointed'));

  it('declares the heartbeat and the breath only for visitors without reduced motion', () => {
    expect(inside).toMatch(/@keyframes anatomy-heartbeat\b/);
    expect(inside).toMatch(/@keyframes anatomy-breathe\b/);
    expect(outside).not.toMatch(/@keyframes/);
    expect(outside).not.toMatch(/(?:^|[;{\s])animation(?:-[a-z-]+)?\s*:/);
  });

  it('beats about once a second and breathes about every four seconds, ending by itself within 5 seconds', () => {
    const heart = opening('anatomy-heartbeat');
    const lungs = opening('anatomy-breathe');
    expect(heart.length).toBeGreaterThan(0);
    expect(lungs.length).toBeGreaterThan(0);
    for (const r of heart) {
      expect(seconds(r.parts)).toBeGreaterThanOrEqual(60 / 65);
      expect(seconds(r.parts)).toBeLessThanOrEqual(60 / 55);
      expect(seconds(r.parts) * count(r.parts)).toBeLessThanOrEqual(5);
    }
    for (const r of lungs) {
      expect(seconds(r.parts)).toBeGreaterThanOrEqual(3.5);
      expect(seconds(r.parts)).toBeLessThanOrEqual(4.5);
      expect(seconds(r.parts) * count(r.parts)).toBeLessThanOrEqual(5);
    }
  });

  it('keeps a pointed heart or lung moving until it is no longer lit', () => {
    const pointed = animated.filter((r) => r.selector.includes('.is-pointed'));
    expect(pointed.map((r) => r.parts[0]).sort()).toEqual(['anatomy-breathe', 'anatomy-heartbeat']);
    for (const r of pointed) expect(count(r.parts)).toBe(Infinity);
  });

  it('scales each organ round its own centre', () => {
    expect(scene).toMatch(/transform-box:\s*fill-box/);
    expect(scene).toMatch(/transform-origin:\s*center/);
  });
});
