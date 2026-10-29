import { validateFilter } from '../../src/shared/segment-filters';

/**
 * 045 (MVP v1.43 §12 rule 36): a segment's *Outstanding balance* value takes the clinic currency's digits — 0.005 for a KWD
 * clinic, refused (as before) for a two-decimal one. The services pass `clinicDigits()`.
 */
describe('segment filters: money values in the currency digits (§12 rule 36)', () => {
  const balance = (value: number) => ({ conditions: [{ field: 'outstanding_balance', operator: 'gt', value }] });

  it('accepts a fils value for a three-decimal currency', () => {
    expect(validateFilter(balance(0.005), { moneyDigits: 3 })).toEqual({
      ok: true,
      filter: { logic: 'AND', conditions: [{ field: 'outstanding_balance', operator: 'gt', value: 0.005 }] },
    });
  });

  it('refuses a fourth decimal for a three-decimal currency', () => {
    expect(validateFilter(balance(0.0005), { moneyDigits: 3 })).toEqual({ ok: false, errors: [{ index: 0, key: expect.any(String) }] });
  });

  it('keeps two decimals by default (a two-decimal currency)', () => {
    expect(validateFilter(balance(0.005)).ok).toBe(false);
    expect(validateFilter(balance(0.05)).ok).toBe(true);
  });
});
