import { buildUbl, type UblDocumentInput } from '../../src/shared/einvoicing/ubl';
import { qrOf } from '../../src/shared/einvoicing/xades';
import { decodeTlv } from '../../src/shared/einvoicing/tlv';
import { KSA_TIME_ZONE, ksaStamp } from '../../src/shared/einvoicing';

/**
 * 063 (research R11, planner decision): a ZATCA document is dated in Saudi time (UTC+3, no daylight saving), whatever the clinic's own time zone. IssueDate,
 * IssueTime and the QR's timestamp come from one function and carry no suffix; the print shows the same value.
 */
const seller = { name: 'Clinica Dental', vatNumber: '399999999900003', crNumber: null, address: { street: 'King Fahd Rd', building: '1234', district: 'Olaya', city: 'Riyadh', postal: '12345' } };
const doc = (issuedAt: string): UblDocumentInput => ({
  kind: 'invoice', subtype: '02', number: 'INV-2026-00007', uuid: '8d487816-70b8-4ade-a618-9d620b73814a', issuedAt: new Date(issuedAt), icv: 12n, pih: 'p', currency: 'SAR', seller,
  buyer: { name: 'Sara Ali' },
  lines: [{ id: 1, name: 'Scaling', quantity: '1', unitPrice: '100.00', net: '100.00', vatAmount: '15.00', vatRate: '15.00', category: 'S' }],
  taxSubtotals: [{ category: 'S', rate: '15.00', taxable: '100.00', tax: '15.00' }],
  totals: { lineExtension: '100.00', taxExclusive: '100.00', taxInclusive: '115.00', taxTotal: '15.00', payable: '115.00' },
});
const textOf = (xml: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1];

describe('Saudi time on a document', () => {
  it('names the zone and shifts by exactly three hours', () => {
    expect(KSA_TIME_ZONE).toBe('Asia/Riyadh');
    expect(ksaStamp(new Date('2026-11-03T09:41:08.000Z'))).toEqual({ date: '2026-11-03', time: '12:41:08', timestamp: '2026-11-03T12:41:08' });
    expect(ksaStamp(new Date('2026-11-03T20:59:59.000Z'))).toMatchObject({ date: '2026-11-03', time: '23:59:59' });
    expect(ksaStamp(new Date('2026-11-03T21:00:00.000Z'))).toMatchObject({ date: '2026-11-04', time: '00:00:00' });
  });

  it('21:30Z is the next day at 00:30:00 in the XML', () => {
    const xml = buildUbl(doc('2026-11-03T21:30:00.000Z'));
    expect(textOf(xml, 'cbc:IssueDate')).toBe('2026-11-04');
    expect(textOf(xml, 'cbc:IssueTime')).toBe('00:30:00');
    expect(textOf(xml, 'cbc:ActualDeliveryDate')).toBe('2026-11-04');
  });

  it('crosses a month boundary: 2026-10-31T21:30Z is 1 November', () => {
    const xml = buildUbl(doc('2026-10-31T21:30:00.000Z'));
    expect(textOf(xml, 'cbc:IssueDate')).toBe('2026-11-01');
    expect(textOf(xml, 'cbc:IssueTime')).toBe('00:30:00');
  });

  it('crosses a year boundary: 2026-12-31T22:00Z is 1 January 2027', () => {
    const xml = buildUbl(doc('2026-12-31T22:00:00.000Z'));
    expect(textOf(xml, 'cbc:IssueDate')).toBe('2027-01-01');
    expect(textOf(xml, 'cbc:IssueTime')).toBe('01:00:00');
  });

  it('QR tag 3 equals the XML date and time exactly, with no suffix', () => {
    for (const instant of ['2026-11-03T09:41:08.000Z', '2026-11-03T21:30:00.000Z', '2026-10-31T21:30:00.000Z']) {
      const input = doc(instant);
      const xml = buildUbl(input);
      const qr = qrOf({ sellerName: seller.name, vatNumber: seller.vatNumber, issuedAt: input.issuedAt, total: '115.00', vatTotal: '15.00' });
      const tag3 = decodeTlv(qr).get(3)!.toString('utf8');
      expect(tag3).toBe(`${textOf(xml, 'cbc:IssueDate')}T${textOf(xml, 'cbc:IssueTime')}`);
      expect(tag3.endsWith('Z')).toBe(false);
    }
  });
});
