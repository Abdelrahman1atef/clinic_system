import { jsonSafe } from '../../src/shared/json-safe';
import { bigintSafe } from '../../src/utils/response';

/**
 * 079 (#888): the read wrapper is a type assertion, not a serialiser.
 *
 * `jsonSafe` used to be `JSON.parse(JSON.stringify(value, replacer))`. A round trip is not a cast: it copied the row, turned every
 * `Date` on a procurement read into a string inside the service, and dropped any key whose value was `undefined`. The envelope's
 * replacer is what converts a bigint for the wire, so the wrapper's remaining job is the type - and a case has to hold that,
 * because nothing on the wire can: both versions serialise to the same JSON, so an HTTP case sees no difference at all.
 *
 * What these cases prove, and what they do not: they prove the wrapper returns the value it was given, and that the replacer is
 * what turns a bigint and a `Date` into the strings the wire carries. They do not prove that any route passes its row through
 * this wrapper - `procurement.http.test.ts` is what shows the amounts and quantities arriving as strings on the real endpoints.
 */
describe('the read wrapper (#888)', () => {
  it('does not re-serialise the row it wraps', () => {
    const neededBy = new Date('2026-12-26T09:00:00.000Z');
    const row = { id: 'request-1', needed_by: neededBy, quantity_milli: 5000n };

    const safe = jsonSafe(row);

    // The same Date, not the ISO string a round trip would have left. A service that quietly rewrites a Date is a serialiser
    // wearing a type's name, and the rewrite was invisible: the wire reads the same either way.
    expect(safe.needed_by).toBe(neededBy);
    expect(safe.quantity_milli).toBe(5000n);
  });

  it('keeps a key whose value is undefined, which a round trip dropped', () => {
    const safe = jsonSafe({ note: undefined, id: 'request-1' });

    expect(Object.keys(safe)).toEqual(['note', 'id']);
  });

  it('leaves the wire conversion to the envelope replacer, which is installed once', () => {
    // The two halves together: the wrapper keeps the value, the replacer makes it what JSON can carry. This is the reason the
    // wrapper may assert at all - the conversion happens at every `res.json`, not at each call site.
    const row = jsonSafe({ quantity_milli: 5000n, needed_by: new Date('2026-12-26T09:00:00.000Z') });

    expect(JSON.stringify(row, bigintSafe)).toBe('{"quantity_milli":"5000","needed_by":"2026-12-26T09:00:00.000Z"}');
  });
});
