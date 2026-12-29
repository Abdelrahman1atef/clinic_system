import { describe, it, expect } from 'vitest';
import fixture from '../../fixtures/billing-reference.json';
import {
  checkInPaymentSatisfied, consultationFee, fromCents, invoiceTotals, isPastDue, lineNet, lineShares, statusOf, taxOf, toCents,
  type CheckInPaymentInput, type CheckinPaymentRuleValue, type ConsultationFeeInput, type CoverageInput, type InvoiceDiscount, type LineShares, type LineSharesInput, type Settled, type StatusInput, type TaxInput,
} from '../../../components/billing/math';

/** 022 research R1: cents math against the shared fixture (the client mirror runs the same cases). */
describe('billing math', () => {
  it.each(fixture.lineNet)('lineNet: $name', (c) => {
    expect(lineNet(c.unit_price, c.quantity, c.discount)).toBe(c.expected);
  });

  it.each(fixture.lineShares)('lineShares: $name', (c) => {
    const out = lineShares(c.line as LineSharesInput, c.coverage as CoverageInput, c.tax as TaxInput);
    expect(out).toEqual(c.expected);
    if (c.coverage.file_type === 'insurance') expect(out.patient_share + out.insurer_share).toBe(out.net);
  });

  it.each(fixture.invoiceTotals)('invoiceTotals: $name', (c) => {
    expect(invoiceTotals(c.lines as LineShares[], c.discount as InvoiceDiscount | null, c.settled as Settled)).toEqual(c.expected);
  });

  it.each(fixture.statusOf)('statusOf: $name', (c) => {
    expect(statusOf(c.input as StatusInput)).toBe(c.expected);
  });

  it.each(fixture.isPastDue)('isPastDue: $due_date vs $today', (c) => {
    expect(isPastDue(c.due_date, c.today)).toBe(c.expected);
  });

  it.each(fixture.consultationFee)('consultationFee: $name', (c) => {
    expect(consultationFee({ provider: c.provider, category: c.category, settings: c.settings, follow_up_sequence: (c as { follow_up_sequence?: number | null }).follow_up_sequence } as ConsultationFeeInput)).toBe(c.expected);
  });

  it.each(fixture.toCents)('toCents: $value', (c) => {
    expect(toCents(c.value)).toBe(c.expected);
  });

  // 039 (MVP v1.35 §12 rule 33): the check-in invoice admits the patient to the waiting room.
  it.each(fixture.checkInPaymentSatisfied)('checkInPaymentSatisfied: $name', (c) => {
    expect(checkInPaymentSatisfied(c.rule as CheckinPaymentRuleValue, c.invoice as CheckInPaymentInput)).toBe(c.expected);
  });

  it('formats cents and taxes a share', () => {
    expect(fromCents(1250)).toBe('12.50');
    expect(taxOf(10000, 15, false)).toBe(1500);
    expect(taxOf(10000, 15, true)).toBe(0);
  });
});
