import { describe, expect, it } from 'vitest';
import { jsonLd } from '../src/lib/jsonld';

/** Finish plan B3 (audit C3-12): operator-set values cannot break out of the JSON-LD script. */
describe('jsonLd', () => {
  it('escapes < so a </script> in a value cannot close the tag, and the JSON still parses to the same data', () => {
    const data = { name: 'Plan </script><script>alert(1)</script>', more: ['<!--', 'a\u2028b'] };
    const out = jsonLd(data);
    expect(out).not.toContain('<');
    expect(out).not.toContain('\u2028');
    expect(JSON.parse(out)).toEqual(data);
  });

  it('leaves ordinary data as plain JSON', () => {
    expect(jsonLd({ a: 1, b: 'x' })).toBe('{"a":1,"b":"x"}');
  });
});
