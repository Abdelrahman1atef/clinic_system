import { describe, expect, it } from 'vitest';
import { balanceAfterPayment } from '../../../components/billing/receiptBalance';

/** 062 FR-011: the receipt reprint's balance is the one right after that payment. */
const pay = (id: string, amount: string, kind: 'payment' | 'refund' = 'payment') => ({ id, kind, amount });

describe('balanceAfterPayment', () => {
  it('puts every later payment back: 786.60 owed, 300 paid first and 100 later -> 486.60 right after the first', () => {
    const invoice = { currency: 'SAR', patient_balance: '386.60', payments: [pay('p1', '300.00'), pay('p2', '100.00')] };
    expect(balanceAfterPayment(invoice, 'p1')).toBe('486.60');
    expect(balanceAfterPayment(invoice, 'p2')).toBe('386.60');
  });

  it('a later refund lowers what was owed then', () => {
    const invoice = { currency: 'SAR', patient_balance: '120.00', payments: [pay('p1', '300.00'), pay('r1', '20.00', 'refund')] };
    expect(balanceAfterPayment(invoice, 'p1')).toBe('100.00');
  });

  it('follows the currency digits (three for KWD) and an unknown payment has no figure', () => {
    const invoice = { currency: 'KWD', patient_balance: '10.500', payments: [pay('p1', '4.250'), pay('p2', '1.125')] };
    expect(balanceAfterPayment(invoice, 'p1')).toBe('11.625');
    expect(balanceAfterPayment(invoice, 'missing')).toBeNull();
  });
});
