import {
  addPeriod, changeKind, daysLeft, fromHalalas, monthlyEquivalent, periodPrice, prorationSubtotal, toHalalas, vatOf, withVat,
} from '../../src/shared/subscription-math';

/** 032 (MVP v1.27 §25 rules B3, B13, B15; research R6): hand-checked cases. */
const clinic = { price_monthly: '299.00', price_yearly: '2990.00' };
const pro = { price_monthly: '499.00', price_yearly: '4990.00' };
const d = (iso: string) => new Date(iso);

describe('subscription math', () => {
  it('converts money to and from halalas exactly', () => {
    expect(toHalalas('299.00')).toBe(29900);
    expect(toHalalas('0.1')).toBe(10);
    expect(toHalalas(12.5)).toBe(1250);
    expect(fromHalalas(4485)).toBe('44.85');
    expect(fromHalalas(5)).toBe('0.05');
    expect(fromHalalas(-150)).toBe('-1.50');
  });

  it('computes VAT on the subtotal, half up', () => {
    expect(vatOf(29900, 15)).toBe(4485);
    expect(vatOf(1, 15)).toBe(0); // 0.15 halala → 0
    expect(vatOf(10, 15)).toBe(2); // 1.5 → 2 (half up)
    expect(withVat(29900, 15)).toEqual({ subtotal: '299.00', vat: '44.85', total: '343.85' });
  });

  it('prices a period and its monthly equivalent', () => {
    expect(periodPrice(clinic, 'monthly')).toBe(29900);
    expect(periodPrice(clinic, 'yearly')).toBe(299000);
    expect(monthlyEquivalent(clinic, 'yearly')).toBe(24917); // 2990.00 / 12 = 249.1666… → 249.17
  });

  it('ends a monthly period on the same day next month, clamped, and a yearly one a year later', () => {
    expect(addPeriod(d('2026-01-15T09:00:00Z'), 'monthly').toISOString()).toBe('2026-02-15T09:00:00.000Z');
    expect(addPeriod(d('2026-01-31T09:00:00Z'), 'monthly').toISOString()).toBe('2026-02-28T09:00:00.000Z');
    expect(addPeriod(d('2028-01-31T00:00:00Z'), 'monthly').toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(addPeriod(d('2026-12-10T00:00:00Z'), 'monthly').toISOString()).toBe('2027-01-10T00:00:00.000Z');
    expect(addPeriod(d('2028-02-29T00:00:00Z'), 'yearly').toISOString()).toBe('2029-02-28T00:00:00.000Z');
  });

  it('tells upgrades, downgrades and cycle changes apart', () => {
    const current = { plan_id: 'clinic', cycle: 'monthly' as const, plan: clinic };
    expect(changeKind(current, { plan_id: 'pro', cycle: 'monthly', plan: pro })).toBe('upgrade');
    expect(changeKind({ plan_id: 'pro', cycle: 'monthly', plan: pro }, { plan_id: 'clinic', cycle: 'monthly', plan: clinic })).toBe('downgrade');
    expect(changeKind(current, { plan_id: 'clinic', cycle: 'yearly', plan: clinic })).toBe('cycle');
    expect(changeKind(current, { plan_id: 'pro', cycle: 'yearly', plan: pro })).toBe('cycle');
    expect(changeKind(current, current)).toBe('none');
  });

  it('prorates an upgrade by the days left', () => {
    const start = d('2026-11-01T00:00:00Z');
    const end = d('2026-12-01T00:00:00Z'); // 30 days
    expect(daysLeft(start, end, d('2026-11-16T12:00:00Z'))).toEqual({ left: 15, total: 30 });
    // (499 − 299) × 15 / 30 = 100.00
    expect(prorationSubtotal(29900, 49900, start, end, d('2026-11-16T12:00:00Z'))).toBe(10000);
    // (499 − 299) × 7 / 30 = 46.666… → 46.67
    expect(prorationSubtotal(29900, 49900, start, end, d('2026-11-24T01:00:00Z'))).toBe(4667);
    expect(prorationSubtotal(29900, 49900, start, end, d('2026-12-01T00:00:00Z'))).toBe(0);
    expect(prorationSubtotal(49900, 29900, start, end, d('2026-11-10T00:00:00Z'))).toBe(0);
  });
});
