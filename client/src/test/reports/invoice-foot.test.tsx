import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => {
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => props;
    Component.displayName = name;
    return Component;
  };
  return {
    Document: passthrough('Document'),
    Page: passthrough('Page'),
    View: passthrough('View'),
    Text: passthrough('Text'),
    Image: passthrough('Image'),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
  };
});

import { InvoiceReport } from '../../reports/InvoiceReport';
import { wrapFootLine } from '../../reports/printStandard';
import type { Invoice } from '../../api/invoices';

const t = (key: string) => key;
const patient = { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali' };

const invoice = {
  id: 'inv1',
  invoice_number: 'INV-2026-00042',
  invoice_date: '2026-12-22',
  due_date: null,
  status: 'issued',
  currency: 'EGP',
  subtotal: '100.00',
  discount_amount: '0.00',
  tax_amount: '15.00',
  total: '115.00',
  patient_total: '115.00',
  patient_paid: '0.00',
  patient_balance: '115.00',
  insurer_total: '0.00',
  insurer_balance: '0.00',
  encounter: null,
  items: [],
} as unknown as Invoice;

const org = (details: { address?: string | null; phone?: string | null; payment_instructions?: string | null; address_ar?: string | null; payment_instructions_ar?: string | null }) => ({
  name: 'El Nour Dental Clinic',
  name_ar: 'عيادة النور للأسنان',
  tax_id: '310012345600003',
  tax_id_label: 'Tax number',
  logo: null,
  ...details,
});

const print = (organization: ReturnType<typeof org>, rtl: boolean) =>
  JSON.stringify(InvoiceReport({ invoice, patient, organization, rtl, language: rtl ? 'ar' : 'en', t }));

/**
 * The foot alone. The document's props carry the organisation object, so two clinics whose pages print identically still
 * serialize differently when one has `address: '  '` and the other `address: null`. What the test is about is the page.
 */
const foot = (organization: ReturnType<typeof org>, rtl: boolean) =>
  JSON.stringify((JSON.parse(print(organization, rtl)) as { props: { anchor: unknown } }).props.anchor);

/** The invoice's foot: the clinic's own details under its name and tax number, one line each, and nothing at all when they are blank. */
describe('invoice foot - the clinic details', () => {
  const address = '٢٧ شارع الجمهورية، المنصورة، الدقهلية';
  const phone = '0100 123 4567';
  const payment = 'فودافون كاش 01001234567';

  it('prints the address, the phone and the payment line in Arabic', () => {
    const doc = print(org({ address, phone, payment_instructions: payment }), true);
    expect(doc).toContain('عيادة النور للأسنان');
    expect(doc).toContain(address);
    expect(doc).toContain(phone);
    expect(doc).toContain(payment);
  });

  it('prints them in English too, under the English name', () => {
    const doc = print(org({ address: '27 El Gomhoria St, Mansoura', phone: '0100 123 4567', payment_instructions: 'InstaPay clinic@instapay' }), false);
    expect(doc).toContain('El Nour Dental Clinic');
    expect(doc).toContain('27 El Gomhoria St, Mansoura');
    expect(doc).toContain('InstaPay clinic@instapay');
  });

  // #466: the address and the payment line print in the document's own language, falling back to the one that is filled.
  it('prints each language on its own document when the clinic has filled both', () => {
    const both = org({
      address: '27 El Gomhoria St, Mansoura',
      address_ar: '٢٧ شارع الجمهورية، المنصورة',
      payment_instructions: 'InstaPay clinic@instapay',
      payment_instructions_ar: 'فودافون كاش 01001234567',
    });
    const arabic = foot(both, true);
    expect(arabic).toContain('٢٧ شارع الجمهورية، المنصورة');
    expect(arabic).toContain('فودافون كاش 01001234567');
    expect(arabic).not.toContain('27 El Gomhoria St, Mansoura');
    expect(arabic).not.toContain('InstaPay clinic@instapay');
    const english = foot(both, false);
    expect(english).toContain('27 El Gomhoria St, Mansoura');
    expect(english).toContain('InstaPay clinic@instapay');
    expect(english).not.toContain('٢٧ شارع الجمهورية، المنصورة');
    expect(english).not.toContain('فودافون كاش 01001234567');
  });

  it('keeps the foot on both documents when the clinic has filled only one language', () => {
    const englishOnly = org({ address: '27 El Gomhoria St, Mansoura', payment_instructions: 'InstaPay clinic@instapay' });
    expect(foot(englishOnly, true)).toContain('27 El Gomhoria St, Mansoura');
    expect(foot(englishOnly, true)).toContain('InstaPay clinic@instapay');
    expect(foot(englishOnly, false)).toContain('27 El Gomhoria St, Mansoura');
    const arabicOnly = org({ address_ar: '٢٧ شارع الجمهورية، المنصورة', payment_instructions_ar: 'فودافون كاش 01001234567' });
    expect(foot(arabicOnly, true)).toContain('٢٧ شارع الجمهورية، المنصورة');
    expect(foot(arabicOnly, false)).toContain('٢٧ شارع الجمهورية، المنصورة');
    expect(foot(arabicOnly, false)).toContain('فودافون كاش 01001234567');
  });

  it('prints exactly the foot it printed before when all three are blank', () => {
    // The baseline is a clinic whose three fields are unset, in the same shape as the cases it is compared with: the
    // document's props now carry the keys, so comparing a shape without them would fail on the shape and not on the page.
    const before = foot(org({ address: null, phone: null, payment_instructions: null }), false);
    const blankStrings = foot(org({ address: '  ', phone: '', payment_instructions: '   ' }), false);
    expect(blankStrings).toBe(before);
    // What must not appear is the content: no address, no phone and no payment line.
    expect(before).not.toContain('payment');
    expect(before).not.toContain(phone);
  });

  it('breaks a long address at its spaces, never inside a word', () => {
    const long = '٢٧ شارع الجمهورية، برج النور الطبي، الدور الثالث، شقة ١٢، أمام مسجد النور الكبير، بجوار صيدلية العزبي الكبرى، أمام موقف المنصورة الجديد، المنصورة، محافظة الدقهلية، جمهورية مصر العربية ٣٥٥١١';
    const lines = wrapFootLine(long, 535, 8.5);
    expect(lines.length).toBeGreaterThan(1);
    // Every line is a run of whole words of the address: joining them back gives the address, and no line starts or ends mid-word.
    expect(lines.join(' ')).toBe(long);
    for (const line of lines) expect(long.split(' ')).toEqual(expect.arrayContaining([line.split(' ')[0], line.split(' ').at(-1)]));
  });

  it('breaks a single word wider than the line, which is the only case that has to', () => {
    const word = 'ا'.repeat(40);
    const lines = wrapFootLine(word, 100, 8.5);
    expect(lines.join('')).toBe(word);
    expect(lines.length).toBeGreaterThan(1);
  });

  it('omits each line on its own: a clinic that filled only the phone prints only the phone', () => {
    const doc = print(org({ phone }), false);
    expect(doc).toContain(phone);
    expect(doc).not.toContain('payment');
  });
});
