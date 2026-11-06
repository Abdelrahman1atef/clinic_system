import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * A coloured chip takes its colours from the kit's `tone` prop (`<Chip tone="danger">`), never from classes passed in. The Chip's own neutral colours (`bg-surface`,
 * `text-text-secondary`) and a colour class given to it are two utilities for one property, and which one shows is decided by the order of the generated
 * stylesheet, not by the class list: `bg-warning-bg` happened to come after `bg-surface` and `bg-danger-bg` before it, so an allergy alert, an expired card and a
 * balance owed all showed white (found on the patient-alerts visual check, 2026-11-06). Chips in the clinic app and the console are checked.
 */
const roots = [path.resolve(__dirname, '..'), path.resolve(__dirname, '../../../admin/src')];

const walk = (dir: string): string[] =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === 'test' || entry.name === 'node_modules' ? [] : walk(full);
        return /\.tsx$/.test(entry.name) ? [full] : [];
      })
    : [];

/** A utility that sets a colour: background, border or text colour of a token (layout and size utilities are not colours). */
const COLOUR = /(?:^|[\s'"`:])(?:hover:|focus:|focus-visible:|active:|disabled:)?(?:bg|border|text)-(?:danger|warning|info|success|primary|surface|background|table-header|text-secondary|text-faint)\b/;

/** Each `<Chip …>` opening tag, up to the `>` that closes it (an arrow function's `=>` is skipped). */
const chipTags = (source: string): { tag: string; line: number }[] =>
  [...source.matchAll(/<Chip\b((?:=>|[^>])*)>/g)].map((m) => ({ tag: m[1], line: source.slice(0, m.index).split('\n').length }));

describe('Chip colours come from the tone (kit Chip)', () => {
  const files = roots.flatMap(walk);

  it('scans the app and the console', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => /AlertChip|PatientHubHeader/.test(fs.readFileSync(f, 'utf8')))).toBe(true);
  });

  it('passes no colour utility to a Chip', () => {
    const offences = files.flatMap((file) =>
      chipTags(fs.readFileSync(file, 'utf8'))
        .filter(({ tag }) => COLOUR.test(tag))
        .map(({ line }) => `${path.relative(path.resolve(__dirname, '../../..'), file).replace(/\\/g, '/')}:${line}`)
    );
    expect(offences).toEqual([]);
  });

  it('keeps no class table made for overriding a Chip (the retired STATUS_CHIP)', () => {
    const left = files.filter((file) => /\bSTATUS_CHIP\b/.test(fs.readFileSync(file, 'utf8'))).map((f) => path.basename(f));
    expect(left).toEqual([]);
  });

  it('would see an offence: the check itself works', () => {
    const bad = `<Chip aria-label="x" className={cn('max-w-full', owes && 'border-danger-bg bg-danger-bg')} onClick={() => go()}>`;
    const good = `<Chip tone="danger" className="max-w-[min(320px,100%)]" onClick={() => go()}>`;
    expect(chipTags(bad).some(({ tag }) => COLOUR.test(tag))).toBe(true);
    expect(chipTags(good).some(({ tag }) => COLOUR.test(tag))).toBe(false);
  });
});
