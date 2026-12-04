import { allocateMinorUnits, isBalancedJournal } from '../../src/modules/accounting/journal-math';

describe('journal arithmetic', () => {
  it('requires an exact balance and one positive side per line', () => {
    const debit = { debitMinor: 1001n, creditMinor: 0n };
    const credit = { debitMinor: 0n, creditMinor: 1001n };
    expect(isBalancedJournal([debit, credit])).toBe(true);
    expect(isBalancedJournal([debit, { ...credit, creditMinor: 1000n }])).toBe(false);
    expect(isBalancedJournal([debit, credit, { debitMinor: 1n, creditMinor: 1n }])).toBe(false);
    expect(isBalancedJournal([debit, credit, { debitMinor: 0n, creditMinor: 0n }])).toBe(false);
  });

  it('allocates the three-decimal fixture in stable ID order and preserves the sign of a reversal', () => {
    const weights = ['c', 'b', 'a'].map((id) => ({ id, weight: 1n }));
    expect(allocateMinorUnits(1001n, weights)).toEqual(new Map([['a', 334n], ['b', 334n], ['c', 333n]]));
    expect(allocateMinorUnits(-1001n, weights)).toEqual(new Map([['a', -334n], ['b', -334n], ['c', -333n]]));
  });

  it('conserves a shared cost across unequal weights', () => {
    expect(allocateMinorUnits(10_000n, [{ id: 'a', weight: 60n }, { id: 'b', weight: 40n }]))
      .toEqual(new Map([['a', 6000n], ['b', 4000n]]));
  });
});
