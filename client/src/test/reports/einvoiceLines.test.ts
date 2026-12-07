import { describe, it, expect } from 'vitest';
import { KSA_TIME_ZONE, addressText, buyerLines, issueTimeText, phase1RateRows, rateLines, sellerLines } from '../../reports/einvoiceLines';
import { creditNoteRateRows } from '../../reports/CreditNoteReport';
import { invoiceRateRows } from '../../reports/InvoiceReport';
import type { EInvoicePrint, EInvoiceSeller } from '../../api/einvoicing';
import type { Invoice } from '../../api/invoices';

const SELLER: EInvoiceSeller = {
  name: 'عيادة الاختبار', name_en: 'Test Clinic', vat_number: '399999999900003', cr_number: '1010010000',
  address: { building: '1234', street: 'King Fahd Road', district: 'Olaya', city: 'Riyadh', postal: '12345' },
};
const t = (key: string) => key;

/** 063 (planner review, research R11): the Annex 2 lines come from the document's own snapshot and are written in Saudi time, never the device's. */
describe('e-invoice print lines', () => {
  // 21:30 UTC is already the next day, 00:30, in Riyadh (UTC+3) and still 16:30 the same day in New York.
  const INSTANT = '2026-11-03T21:30:08.000Z';

  it('writes the issue time in Saudi time, the same from any device - the date and time the signed XML carries', () => {
    expect(KSA_TIME_ZONE).toBe('Asia/Riyadh');
    expect(issueTimeText(INSTANT, 'en')).toBe('04/11/2026, 00:30:08');
    // a month boundary: 21:30 UTC on 31 October is 1 November in the XML's IssueDate
    expect(issueTimeText('2026-10-31T21:30:00.000Z', 'en')).toBe('01/11/2026, 00:30:00');
    // the device zone changes nothing: the formatting names the zone itself
    const device = process.env.TZ;
    try {
      process.env.TZ = 'Pacific/Kiritimati';
      expect(issueTimeText(INSTANT, 'en')).toBe('04/11/2026, 00:30:08');
      process.env.TZ = 'America/Los_Angeles';
      expect(issueTimeText(INSTANT, 'en')).toBe('04/11/2026, 00:30:08');
    } finally {
      if (device === undefined) delete process.env.TZ;
      else process.env.TZ = device;
    }
  });

  it('returns text it cannot read as a date unchanged', () => {
    expect(issueTimeText('not a date', 'en')).toBe('not a date');
  });

  it('joins the address with the comma of the print language', () => {
    expect(addressText(SELLER.address, 'en')).toBe('1234, King Fahd Road, Olaya, Riyadh, 12345');
    expect(addressText(SELLER.address, 'ar')).toBe('1234، King Fahd Road، Olaya، Riyadh، 12345');
    expect(addressText({ building: '', street: 'King Fahd Road', district: '', city: 'Riyadh', postal: '' }, 'ar')).toBe('King Fahd Road، Riyadh');
  });

  it('prints the seller of the document and its issue time, and nothing without a document', () => {
    const lines = sellerLines(SELLER, INSTANT, 'en', t);
    expect(lines.map((l) => l.label)).toEqual([
      'reports.einvoice.seller_name', 'reports.einvoice.seller_vat', 'reports.einvoice.seller_address', 'reports.einvoice.seller_cr', 'reports.einvoice.issued_at',
    ]);
    expect(lines[0].value).toBe('عيادة الاختبار / Test Clinic');
    expect(lines[1].value).toBe('399999999900003');
    expect(lines[4].value).toBe('04/11/2026, 00:30:08');
    expect(sellerLines(null, undefined, 'en', t)).toEqual([]);
  });

  /** 063 hardening (Annex 2): the buyer block and the VAT by rate come from the signed document's own snapshot; Phase 1 derives one rate from the totals. */
  describe('buyer and VAT by rate', () => {
    const tr = (key: string, options?: Record<string, unknown>) => (options?.rate !== undefined ? `${key}:${options.rate}` : key);
    const print: EInvoicePrint = {
      lines: [{ id: 1, name: 'Filling', quantity: '1', unit_price: '100.00', discount: null, taxable: '100.00', vat_rate: '0.00', vat_amount: '0.00', total: '100.00' }],
      subtotals: [{ category: 'Z', rate: '0.00', taxable: '100.00', vat: '0.00', exemption: 'Private healthcare to citizen' }],
      totals: { taxable: '100.00', vat: '0.00', total: '100.00' },
      buyer: { name: 'سارة علي', national_id: '1234567890' },
    };

    it('prints the buyer name and national ID only when the document carries them', () => {
      expect(buyerLines(print, t).map((l) => l.value)).toEqual(['سارة علي', '1234567890']);
      expect(buyerLines({ ...print, buyer: null }, t)).toEqual([]);
      expect(buyerLines(null, t)).toEqual([]);
    });

    it('lists the taxable amount and VAT of every rate, and the exemption reason of a zero rate', () => {
      const lines = rateLines(invoiceRateRows({} as Invoice, print), 'SAR', 'en', tr);
      expect(lines).toHaveLength(1);
      expect(lines[0].label).toBe('reports.einvoice.rate_row:0.00');
      expect(lines[0].value).toContain('(Private healthcare to citizen)');
      expect(lines[0].value).toMatch(/100\.00/);
    });

    it('Phase 1: one rate from the totals - the whole invoice at its rate, zero for a citizen', () => {
      expect(phase1RateRows('115.00', '15.00', '15', false)).toEqual([{ rate: '15.00', taxable: '100.00', vat: '15.00', exemption: null }]);
      expect(phase1RateRows('100.00', '0.00', '15', true)).toEqual([{ rate: '0.00', taxable: '100.00', vat: '0.00', exemption: null }]);
      const invoice = { total: '115.00', tax_amount: '15.00', vat_rate: '15', vat_exempt_reason: 'none' } as Invoice;
      expect(invoiceRateRows(invoice, null)).toEqual([{ rate: '15.00', taxable: '100.00', vat: '15.00', exemption: null }]);
    });

    it('keeps three-decimal currency amounts in the taxable residual', () => {
      expect(phase1RateRows('1.235', '0.005', '5', false, 'KWD')).toEqual([{ rate: '5.00', taxable: '1.230', vat: '0.005', exemption: null }]);
    });

    it('a Phase 1 credit note without VAT is at zero rate; with VAT at the invoice rate', () => {
      const invoice = { invoice_number: 'INV-1', currency: 'SAR', vat_rate: '15' };
      const note = (patient_tax: string) => ({ credit_number: 'CN-1', reason: 'x', patient_amount: '57.50', insurer_amount: '0.00', patient_tax, insurer_tax: '0.00' });
      expect(creditNoteRateRows({ note: note('7.50'), invoice }, null)).toEqual([{ rate: '15.00', taxable: '50.00', vat: '7.50', exemption: null }]);
      expect(creditNoteRateRows({ note: note('0.00'), invoice }, null)[0].rate).toBe('0.00');
    });
  });
});
