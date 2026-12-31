import { assertAvailable, availableMilli, heldMilli, isHoldReason, HOLD_REASONS } from '../../src/modules/accounting/stock-availability';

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

// 079 WP-16 T102-02: the same subtraction is what refuses a movement, and the refusal names the rows that claimed the quantity.

const refusalOf = (requestedMilli: bigint, balanceMilli: bigint, holds: Parameters<typeof assertAvailable>[0]['holds']) => {
  try {
    assertAvailable({ requestedMilli, balanceMilli, holds });
    return null;
  } catch (err) {
    return err as { status?: number; messageKey?: string; details?: unknown };
  }
};

it('a request inside the available quantity is allowed, and one milli past it is refused', () => {
  const holds = [{ id: 'hold-1', storage_location_id: 'shelf-1', reason_code: 'inspection', quantity_milli: 3_000n }];
  expect(refusalOf(7_000n, 10_000n, holds)).toBeNull();
  expect(refusalOf(7_001n, 10_000n, holds)).toMatchObject({ status: 409, messageKey: 'accounting.stock_held' });
});

it('answers stock_insufficient, not stock_held, when the clinic does not hold the quantity at all', () => {
  // The case a caller's ordering used to hide: 11000 against a balance of 10000 with nothing held. The guard owns both answers now, so whoever reaches it
  // is told the truth - the stock is not there - instead of "held" with a zero held quantity to prove it.
  expect(refusalOf(11_000n, 10_000n, [])).toMatchObject({ status: 409, messageKey: 'accounting.stock_insufficient' });
});

it('tells the shortage and the hold apart when both are true of the same balance', () => {
  const holds = [{ id: 'hold-1', storage_location_id: 'shelf-1', reason_code: 'inspection', quantity_milli: 4_000n }];
  // 11000 is beyond the balance, so it is a shortage whatever is held; 7000 is inside the balance but past the 6000 available, so it is the hold.
  expect(refusalOf(11_000n, 10_000n, holds)).toMatchObject({ status: 409, messageKey: 'accounting.stock_insufficient' });
  expect(refusalOf(7_000n, 10_000n, holds)).toMatchObject({ status: 409, messageKey: 'accounting.stock_held' });
});

it('the refusal carries the arithmetic and the rows behind it, rather than a clamped number', () => {
  const holds = [
    { id: 'hold-1', storage_location_id: 'shelf-1', reason_code: 'inspection', quantity_milli: 3_000n },
    { id: 'hold-2', storage_location_id: 'shelf-2', reason_code: 'rejected', quantity_milli: 1_500n },
  ];
  expect(refusalOf(6_000n, 10_000n, holds)).toMatchObject({ status: 409, messageKey: 'accounting.stock_held', details: {
    requested_milli: '6000', available_milli: '5500', held_milli: '4500',
    holds: [
      { id: 'hold-1', storage_location_id: 'shelf-1', reason_code: 'inspection', quantity_milli: '3000' },
      { id: 'hold-2', storage_location_id: 'shelf-2', reason_code: 'rejected', quantity_milli: '1500' },
    ],
  } });
});

it('a hold larger than the balance leaves nothing issuable, and the refusal says so instead of rounding to zero', () => {
  // The balance is 1000 and a hold claims 2500: the drift is the finding, and available is negative rather than 0, so even a request for one milli is
  // refused rather than answered from a number that reads like a plausible zero.
  const holds = [{ id: 'hold-1', storage_location_id: 'shelf-1', reason_code: 'inspection', quantity_milli: 2_500n }];
  expect(refusalOf(1n, 1_000n, holds)).toMatchObject({ status: 409, messageKey: 'accounting.stock_held',
    details: { requested_milli: '1', available_milli: '-1500', held_milli: '2500' } });
});
