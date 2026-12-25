import {
  assertApprovedRevisionCurrent,
  assertCommitAllowed,
  assertRevisionOpenForDecision,
  lineTotalMinor,
  nextRevisionState,
  quoteTotals,
  rankQuotes,
} from '../../src/modules/procurement/procurement.domain';

/**
 * 079 WP-18 T108/T109 (OD-24, FR-059, FR-061): the purchasing rules that decide money and commitment, without a database.
 * Each case is a way the naive implementation is wrong rather than a restatement of the code.
 */
describe('purchasing line money', () => {
  it('multiplies milli-quantities by minor-unit prices exactly, rounding a half up', () => {
    // 3.5 units at 1.01 -> 3.535 -> 3.54 (rounds half up, not half to even)
    expect(lineTotalMinor({ quantity_milli: 3500n, unit_price_minor: 101n })).toBe(354n);
    // 1 unit at 1.005 is unrepresentable in minor units; 0.5 milli-units of it must round up
    expect(lineTotalMinor({ quantity_milli: 1n, unit_price_minor: 500n })).toBe(1n);
    // a large line stays exact instead of drifting through a double
    expect(lineTotalMinor({ quantity_milli: 1_000_000_000n, unit_price_minor: 3n })).toBe(3_000_000n);
  });

  it('refuses a quantity of zero or less and a negative price', () => {
    expect(() => lineTotalMinor({ quantity_milli: 0n, unit_price_minor: 100n })).toThrow(/quantity_positive/);
    expect(() => lineTotalMinor({ quantity_milli: -1n, unit_price_minor: 100n })).toThrow(/quantity_positive/);
    expect(() => lineTotalMinor({ quantity_milli: 1000n, unit_price_minor: -1n })).toThrow(/price_not_negative/);
  });
});

describe('quote landed total', () => {
  const lines = [{ quantity_milli: 2000n, unit_price_minor: 1500n }]; // 2 × 15.00 = 30.00

  it('adds freight and subtracts the discount from the line subtotal', () => {
    expect(quoteTotals({ lines, freight_minor: 500n, discount_minor: 200n })).toEqual({ subtotal_minor: 3000n, total_minor: 3300n });
  });

  it('refuses a total that would go negative', () => {
    expect(() => quoteTotals({ lines, freight_minor: 0n, discount_minor: 4000n })).toThrow(/total_not_negative/);
  });
});

describe('quote comparison', () => {
  const quote = (id: string, unitPrice: bigint, freight: bigint, currency = 'EGP') => ({
    id, supplier_name: `supplier ${id}`, currency, freight_minor: freight, discount_minor: 0n,
    lines: [{ quantity_milli: 1000n, unit_price_minor: unitPrice }],
  });

  it('ranks on the landed total, so the cheapest unit price can lose to freight', () => {
    const ranked = rankQuotes([quote('a', 1000n, 500n), quote('b', 1200n, 0n)]);
    expect(ranked.map((row) => row.id)).toEqual(['b', 'a']);
    expect(ranked[0].rank).toBe(1);
    expect(ranked[0].total_minor).toBe(1200n);
  });

  it('keeps the earlier quote first when two totals tie', () => {
    expect(rankQuotes([quote('first', 1000n, 0n), quote('second', 1000n, 0n)]).map((row) => row.id)).toEqual(['first', 'second']);
  });

  it('refuses to compare across currencies rather than inventing a rate', () => {
    expect(() => rankQuotes([quote('egp', 1000n, 0n, 'EGP'), quote('usd', 1000n, 0n, 'USD')])).toThrow(/quote_currency_mismatch/);
  });
});

describe('versioned approval (OD-24)', () => {
  const approvedOrder = { status: 'approved', current_revision_no: 2, approved_revision_no: 2 };

  it('commits an order whose approved revision is the current one', () => {
    expect(() => assertCommitAllowed({ ...approvedOrder, committed_at: null })).not.toThrow();
  });

  it('refuses an order whose approval belongs to an earlier revision', () => {
    // revision 3 was written after revision 2 was approved: the approval is history, not permission
    expect(() => assertCommitAllowed({ ...approvedOrder, current_revision_no: 3 })).toThrow(/order_revision_not_approved/);
  });

  it('refuses an unapproved order and a cancelled one', () => {
    expect(() => assertCommitAllowed({ status: 'draft', current_revision_no: 1, approved_revision_no: null })).toThrow(/order_not_approved/);
    expect(() => assertApprovedRevisionCurrent({ status: 'cancelled', current_revision_no: 1, approved_revision_no: 1 })).toThrow(/order_cancelled/);
  });

  it('refuses a second commit', () => {
    expect(() => assertCommitAllowed({ ...approvedOrder, committed_at: new Date() })).toThrow(/order_already_committed/);
  });

  it('clears the approval when a new revision is written', () => {
    expect(nextRevisionState({ current_revision_no: 2 })).toEqual({ current_revision_no: 3, approved_revision_no: null, status: 'draft' });
  });

  it('accepts one decision per revision, and only on the current one', () => {
    expect(() => assertRevisionOpenForDecision({ current_revision_no: 2 }, 2, false)).not.toThrow();
    expect(() => assertRevisionOpenForDecision({ current_revision_no: 2 }, 2, true)).toThrow(/revision_already_decided/);
    expect(() => assertRevisionOpenForDecision({ current_revision_no: 3 }, 2, false)).toThrow(/revision_superseded/);
  });
});
