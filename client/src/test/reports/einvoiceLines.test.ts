import { describe, it, expect } from 'vitest';
import { KSA_TIME_ZONE, addressText, issueTimeText, sellerLines } from '../../reports/einvoiceLines';
import type { EInvoiceSeller } from '../../api/einvoicing';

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
});
