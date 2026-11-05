import { planPatientOnly, type InvoiceFacts, type InvoiceLineFacts } from '../../src/modules/clinic-einvoice/clinic-einvoice.strategy';

/**
 * 063 hardening (review item c; research R12): the document reproduces the clinic's record to the halala. ZATCA's BR-S-09 / BR-CO-17 ask for
 * `tax = round(taxable x rate)` per tax category; when the clinic's own per-line rounding differs by a halala ZATCA answers with a WARNING (the report is still
 * accepted), never an error - so the document is never bent away from what the patient was charged. These fixtures pin that: totals are exact, the lines add up to
 * the subtotal, and the distance from the category rule stays within a halala per line.
 */
const BUYER = { name: 'Sara Ali', name_ar: null, national_id: null, national_id_type: null };

const line = (description: string, net: number, rate = 0.15): InvoiceLineFacts => {
  const tax = Math.round(net * rate);
  return { description, quantity: 1, unit_price: net, net, patient_share: net, insurer_share: 0, patient_tax: tax, insurer_tax: 0, vat_exempt: false };
};
const invoiceOf = (lines: InvoiceLineFacts[], rate = 0.15): InvoiceFacts => {
  const net = lines.reduce((s, l) => s + l.net, 0);
  const tax = lines.reduce((s, l) => s + l.patient_tax, 0);
  return { number: 'INV-2026-00001', lines, patient_total: net + tax, insurer_total: 0, total: net + tax, tax_amount: tax, vat_rate: rate * 100, citizen_exempt: false };
};
const halalas = (text: string) => Math.round(Number(text) * 100);

describe('document amounts against the clinic record and the category rule (063 hardening)', () => {
  const cases: [string, InvoiceLineFacts[]][] = [
    ['one line, an exact rate', [line('Filling', 100_000)]],
    ['one line whose tax rounds up', [line('Crown', 86_957)]],
    ['two lines that each round up', [line('Scaling', 10_010), line('Polishing', 10_010)]],
    ['five lines of odd prices', [line('A', 3_333), line('B', 6_667), line('C', 12_345), line('D', 999), line('E', 50_001)]],
  ];

  it.each(cases)('%s: the totals equal the clinic record exactly, the lines add up, the category rule is within a halala per line', (_name, lines) => {
    const invoice = invoiceOf(lines);
    const plan = planPatientOnly(invoice, BUYER);
    expect(halalas(plan.totals.taxInclusive)).toBe(invoice.total);
    expect(halalas(plan.totals.taxTotal)).toBe(invoice.tax_amount);
    expect(plan.lines.reduce((s, l) => s + halalas(l.net) + halalas(l.vatAmount), 0)).toBe(invoice.total);
    const [subtotal] = plan.taxSubtotals;
    expect(halalas(subtotal.tax)).toBe(plan.lines.reduce((s, l) => s + halalas(l.vatAmount), 0));
    const byRule = Math.round(halalas(subtotal.taxable) * 0.15);
    expect(Math.abs(halalas(subtotal.tax) - byRule)).toBeLessThanOrEqual(lines.length);
  });

  it('refuses a record the document cannot reproduce, instead of bending the amounts', () => {
    const invoice = invoiceOf([line('Filling', 100_000)]);
    expect(() => planPatientOnly({ ...invoice, patient_total: invoice.patient_total + 1 }, BUYER)).toThrow(/amount_mismatch|mismatch/i);
  });

  it("an invoice discount is carried as each line's allowance, the tax follows the discounted amount, and the totals stay exact", () => {
    // two services of 1,000.00; a 10 % invoice discount: net 1,800.00, VAT 270.00, total 2,070.00. The clinic stores each line's tax before the discount (150.00)
    // and the invoice's tax after it (270.00); the document spreads the discount and the tax over the lines by their shares.
    const lines = [line('Filling', 100_000), line('Crown', 100_000)];
    const invoice: InvoiceFacts = { number: 'INV-2026-00002', lines, patient_total: 207_000, insurer_total: 0, total: 207_000, tax_amount: 27_000, vat_rate: 15, citizen_exempt: false };
    const plan = planPatientOnly(invoice, BUYER);
    expect(plan.totals.taxInclusive).toBe('2070.00');
    expect(plan.totals.taxTotal).toBe('270.00');
    expect(plan.lines.map((l) => l.net)).toEqual(['900.00', '900.00']);
    expect(plan.lines.map((l) => l.vatAmount)).toEqual(['135.00', '135.00']);
    expect(plan.lines.map((l) => l.allowance)).toEqual(['100.00', '100.00']);
  });
});
