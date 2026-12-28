import { availableMilli, heldMilli, isHoldReason, HOLD_REASONS } from '../../src/modules/accounting/stock-availability';

// 079 WP-16 T102-01: available is the balance minus the open holds, and it is one function so every reader gets the same answer.

it('a balance with no holds is all available', () => {
  expect(availableMilli(10_000n, [])).toBe(10_000n);
});

it('open holds come off the balance, and the sum is the holds added up', () => {
  const holds = [{ quantity_milli: 3_000n }, { quantity_milli: 4_000n }];
  expect(heldMilli(holds)).toBe(7_000n);
  expect(availableMilli(10_000n, holds)).toBe(3_000n);
});

it('a hold larger than the balance answers with the difference, not with zero', () => {
  // Zero would read as "nothing available", which is a plausible number; a negative one is the disagreement itself and the reconciliation reports it.
  expect(availableMilli(1_000n, [{ quantity_milli: 2_500n }])).toBe(-1_500n);
});

it('holding exactly the balance leaves nothing available, and holding nothing leaves it all', () => {
  expect(availableMilli(5_000n, [{ quantity_milli: 5_000n }])).toBe(0n);
  expect(availableMilli(5_000n, [{ quantity_milli: 0n }])).toBe(5_000n);
});

it('a reason code is accepted by name and not by guess', () => {
  // The two this release writes. A third is a value the column already accepts; this list is what a code path may write without a change.
  expect(HOLD_REASONS).toEqual(['inspection', 'rejected']);
  expect(isHoldReason('inspection')).toBe(true);
  expect(isHoldReason('recall')).toBe(false);
  expect(isHoldReason('')).toBe(false);
});
