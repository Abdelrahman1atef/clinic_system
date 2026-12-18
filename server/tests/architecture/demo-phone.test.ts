export {};

import { demoPhone } from '../../src/cli/demo/names';

/**
 * #250: the demo clinic's numbers are fictional and cannot be dialled.
 *
 * The first Egyptian version used the live Vodafone prefix `10` (`+201000000001`) and called it a reserved test range; nothing in the tree documents such a block
 * for Egypt, and a well-formed subscriber number in a screenshot is somebody's phone. This asserts the property instead of the wording: every generated number is
 * `+20` followed by a national number that begins with `0`, which E.164 does not allow, so no number of this shape exists to ring.
 */
describe('the demo clinic phone numbers', () => {
  it('never produces a dialable Egyptian number', () => {
    for (const index of [0, 1, 2, 9, 42, 999, 12345]) {
      const phone = demoPhone(index);
      expect(phone).toMatch(/^\+200\d{9}$/);
      // The national number starts with 0 - the one thing an Egyptian subscriber number never does.
      expect(phone.slice(3, 4)).toBe('0');
    }
  });

  it('is deterministic and unique per index, so a roster has no shared number', () => {
    expect(demoPhone(7)).toBe(demoPhone(7));
    const seen = new Set(Array.from({ length: 200 }, (_, i) => demoPhone(i)));
    expect(seen.size).toBe(200);
  });
});
