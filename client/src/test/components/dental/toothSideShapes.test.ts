import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PRIMARY_FALLBACK_SCALE, SIDE_SOURCE, SIDE_TEMPLATES, SIDE_TEMPLATE_OF, type SideArt } from '../../../components/dental/anatomical/toothSideShapes';

/** 016 R16 — the generated artwork is complete, colour-free and sane. */
const RANGES = [
  ...[1, 2, 3, 4].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((p) => q * 10 + p)),
  ...[5, 6, 7, 8].flatMap((q) => [1, 2, 3, 4, 5].map((p) => q * 10 + p)),
];

const allPaths = (art: SideArt): string[] =>
  Object.values(art).flatMap((v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v : []));

describe('toothSideShapes', () => {
  it('maps every permanent and deciduous FDI number to a template', () => {
    expect(RANGES).toHaveLength(52);
    for (const fdi of RANGES) expect(SIDE_TEMPLATE_OF[fdi], `FDI ${fdi}`).toBeDefined();
    for (const fdi of RANGES) expect(SIDE_TEMPLATES[SIDE_TEMPLATE_OF[fdi]]).toBeDefined();
  });

  it('has a non-empty outline and pulp on every drawing, free of colours and references', () => {
    for (const [key, { permanent, primary }] of Object.entries(SIDE_TEMPLATES)) {
      for (const art of primary ? [permanent, primary] : [permanent]) {
        expect(art.outline.length, key).toBeGreaterThan(10);
        expect(art.pulp.length, key).toBeGreaterThan(0);
        for (const d of allPaths(art)) {
          expect(d).not.toMatch(/#|rgb|url\(/i);
          expect(d).toMatch(/^[Mm]/);
        }
      }
    }
  });

  it('puts the neck line between 25% and 75% of the height and records a mesial sign', () => {
    for (const [key, { permanent, primary }] of Object.entries(SIDE_TEMPLATES)) {
      for (const art of primary ? [permanent, primary] : [permanent]) {
        expect(art.cejY, key).toBeGreaterThan(art.height * 0.25);
        expect(art.cejY, key).toBeLessThan(art.height * 0.75);
        expect([1, -1]).toContain(art.mesialSign);
      }
    }
  });

  it('resolves each deciduous tooth to milk art or the flagged scaled fallback', () => {
    for (const fdi of RANGES.filter((n) => n >= 51)) {
      const template = SIDE_TEMPLATES[SIDE_TEMPLATE_OF[fdi]];
      expect(Boolean(template.primary) || PRIMARY_FALLBACK_SCALE === 0.8, `FDI ${fdi}`).toBe(true);
    }
    // 16, 17 and 46 have no milk-tooth art (the extraction report) — they use the scaled fallback.
    expect(['16', '17', '46'].filter((k) => !SIDE_TEMPLATES[k as keyof typeof SIDE_TEMPLATES].primary)).toEqual(['16', '17', '46']);
  });

  it('carries the MIT source and ships both licence notices', () => {
    expect(SIDE_SOURCE.license).toBe('MIT');
    const notices = readFileSync(resolve(__dirname, '../../../../public/licenses/THIRD_PARTY_NOTICES.txt'), 'utf8');
    expect(notices).toContain('react-odontogram');
    expect(notices).toContain('React-Advanced-Odontogram');
    expect(notices.match(/MIT License/g)).toHaveLength(2);
  });
});
