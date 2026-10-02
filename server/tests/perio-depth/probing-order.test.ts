import { PERIO_SEGMENTS, PROBING_ORDER, probingOrder, type CustomProbingStep } from '../../src/shared/perio';

/**
 * Spec §10 FR-064, 021 research R19. `probingOrder` builds the four probing-order choices (standard, Bern,
 * right-to-left, custom); the client mirror (`client/src/components/perio/metrics.ts`) is checked byte-for-byte
 * against this file in `tests/perio/rules.test.ts`, so this file only exercises behaviour.
 */
describe('probingOrder (FR-064, R19)', () => {
  it('standard equals the 019 PROBING_ORDER constant', () => {
    expect(probingOrder('standard')).toBe(PROBING_ORDER);
  });

  it('bern keeps the upper passes but visits the lower arch buccal-then-lingual', () => {
    const bern = probingOrder('bern')!;
    expect(bern).toHaveLength(192);
    expect(new Set(bern.map((s) => `${s.tooth}${s.side}${s.site}`)).size).toBe(192);
    // Upper arch unchanged.
    expect(bern.slice(0, 96)).toEqual(PROBING_ORDER.slice(0, 96));
    // Lower arch: buccal first (32 -> 17 serpentine becomes 17 -> 32 buccal then 32 -> 17 lingual).
    expect(bern[96]).toEqual({ tooth: 17, side: 'buccal', site: 'db' });
    expect(bern[191]).toEqual({ tooth: 17, side: 'lingual', site: 'dl' });
  });

  it('right_to_left keeps the patient right -> left direction on every one of the four passes', () => {
    const rtl = probingOrder('right_to_left')!;
    expect(rtl).toHaveLength(192);
    expect(new Set(rtl.map((s) => `${s.tooth}${s.side}${s.site}`)).size).toBe(192);
    expect(rtl[0]).toEqual({ tooth: 1, side: 'buccal', site: 'db' });
    expect(rtl[48]).toEqual({ tooth: 1, side: 'lingual', site: 'dl' });
    expect(rtl[96]).toEqual({ tooth: 32, side: 'buccal', site: 'db' });
    expect(rtl[144]).toEqual({ tooth: 32, side: 'lingual', site: 'dl' });
  });

  it('custom accepts the eight segments in any order, each once, and covers all 192 steps', () => {
    const shuffled: CustomProbingStep[] = [...PERIO_SEGMENTS].reverse().map((segment) => ({ segment, direction: 'md' }));
    const custom = probingOrder('custom', shuffled)!;
    expect(custom).toHaveLength(192);
    expect(new Set(custom.map((s) => `${s.tooth}${s.side}${s.site}`)).size).toBe(192);
  });

  it('refuses a custom order that repeats a segment, is missing one, or has fewer than eight entries', () => {
    const base: CustomProbingStep[] = PERIO_SEGMENTS.map((segment) => ({ segment, direction: 'md' }));
    const withRepeat = [...base.slice(0, 7), base[0]];
    expect(probingOrder('custom', withRepeat)).toBeNull();
    expect(probingOrder('custom', base.slice(0, 7))).toBeNull();
    expect(probingOrder('custom')).toBeNull();
  });

  it('refuses an unknown segment or direction', () => {
    const base: CustomProbingStep[] = PERIO_SEGMENTS.map((segment) => ({ segment, direction: 'md' }));
    expect(probingOrder('custom', [...base.slice(0, 7), { segment: 'nope' as never, direction: 'md' }])).toBeNull();
    expect(probingOrder('custom', [...base.slice(0, 7), { segment: base[7].segment, direction: 'sideways' as never }])).toBeNull();
  });

  it('every segment direction choice still skips no site and produces 192 unique steps', () => {
    const allDm: CustomProbingStep[] = PERIO_SEGMENTS.map((segment) => ({ segment, direction: 'dm' }));
    const result = probingOrder('custom', allDm)!;
    expect(result).toHaveLength(192);
    expect(new Set(result.map((s) => `${s.tooth}${s.side}${s.site}`)).size).toBe(192);
  });
});
