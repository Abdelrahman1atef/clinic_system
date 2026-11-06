import { differenceOf, expectedOf, floatOf, mayCount, mayReview, stateOf } from '../../src/modules/cash-count/cash-count.rules';

/** v1.63.13 (MVP §12 rule 47): the pure rules of a cash count. Who may review is one function: its test is the only place an owner's different answer changes. */
describe('cash count rules', () => {
  it('expected = opening + cash received - cash refunded, and may be negative', () => {
    expect(expectedOf(3000, 3000, 0)).toBe(6000);
    expect(expectedOf(0, 0, 1000)).toBe(-1000);
  });

  it('the float is what stays after the hand-over', () => {
    expect(floatOf(4500, 1500)).toBe(3000);
    expect(floatOf(0, 0)).toBe(0);
  });

  it('the difference is counted - expected; a baseline compares nothing', () => {
    expect(differenceOf({ baseline: false, opening: 3000, received: 3000, refunded: 0, counted: 5500, handedOver: 5500 })).toBe(-500);
    expect(differenceOf({ baseline: false, opening: 0, received: 0, refunded: 1000, counted: 0, handedOver: 0 })).toBe(1000);
    expect(differenceOf({ baseline: true, opening: 0, received: 0, refunded: 0, counted: 4500, handedOver: 1500 })).toBeNull();
  });

  it('the state: voided wins, a baseline and a balanced count are final, a difference is open until reviewed', () => {
    const base = { is_baseline: false, voided_at: null, resolution: null, difference_units: -500 };
    expect(stateOf(base)).toBe('open');
    expect(stateOf({ ...base, resolution: 'accepted' })).toBe('reviewed');
    expect(stateOf({ ...base, difference_units: 0 })).toBe('balanced');
    expect(stateOf({ ...base, difference_units: 300 })).toBe('open');
    expect(stateOf({ ...base, is_baseline: true, difference_units: null })).toBe('baseline');
    expect(stateOf({ ...base, voided_at: new Date(), resolution: 'accepted' })).toBe('voided');
  });

  it('nobody counts their own cash - the Owner excepted', () => {
    expect(mayCount({ id: 'accountant', roles: ['accountant'] }, 'cashier')).toBe(true);
    expect(mayCount({ id: 'cashier', roles: ['accountant'] }, 'cashier')).toBe(false);
    expect(mayCount({ id: 'cashier', roles: ['owner'] }, 'cashier')).toBe(true);
  });

  it('a reviewer is never the cashier or the counter - the Owner excepted', () => {
    const count = { cashier_id: 'cashier', counted_by: 'counter' };
    expect(mayReview({ id: 'other', roles: ['admin'] }, count)).toBe(true);
    expect(mayReview({ id: 'cashier', roles: ['admin'] }, count)).toBe(false);
    expect(mayReview({ id: 'counter', roles: ['accountant'] }, count)).toBe(false);
    expect(mayReview({ id: 'counter', roles: ['owner'] }, count)).toBe(true);
    expect(mayReview({ id: 'cashier', roles: ['owner', 'doctor'] }, count)).toBe(true);
  });
});
