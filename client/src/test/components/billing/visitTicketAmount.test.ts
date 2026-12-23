import { describe, it, expect } from 'vitest';
import { visitTicketAmount } from '../../../components/billing/ticketPdf';
import type * as appointmentsApi from '../../../api/appointments';

/**
 * v1.73.3 (§12 rule 36): the visit ticket prints zero in the clinic currency's own digits. A clinic set to KWD, BHD, OMR or JOD
 * counts three, so a two-decimal zero is wrong on the printed document - and nothing else fails when it is. That is why the
 * behaviour is pinned here: the `money-digits` scan only bans the literal `'0.00'`, so a `'0'`, a `'0.0'` or a helper that
 * returns two decimals would slip past it and still print the wrong zero.
 */
describe('visitTicketAmount', () => {
  const card = (o: Partial<appointmentsApi.TodayCard>) =>
    o as Pick<appointmentsApi.TodayCard, 'invoice' | 'checkin_invoice' | 'billing_state' | 'consultation_fee'>;

  it('prints a no-charge visit as zero in the currency digits', () => {
    const noCharge = card({ billing_state: { state: 'no_charge', reason: null } });
    expect(visitTicketAmount(noCharge, 'SAR')).toBe('0.00');
    expect(visitTicketAmount(noCharge, 'KWD')).toBe('0.000');
  });

  it('prints the balance the card already shows, in the currency digits', () => {
    const owed = card({ checkin_invoice: { id: 'inv', status: 'issued', patient_balance: '12.345' } });
    expect(visitTicketAmount(owed, 'KWD')).toBe('12.345');
    expect(visitTicketAmount(owed, 'SAR')).toBe('12.35');
  });

  it('prints a dash rather than a figure when the card carries no balance', () => {
    expect(visitTicketAmount(card({ checkin_invoice: { id: 'inv', status: 'issued' } }), 'SAR')).toBeNull();
  });
});
