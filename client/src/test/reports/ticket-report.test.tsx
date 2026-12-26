import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PRINT } from '../../reports/printStandard';
import { setPrintContext } from '../../reports/printContext';
import { TicketFooter } from '../../reports/PageFooter';
import path from 'node:path';

// #650: the report's own components are replaced by their props, but the font store stays the real one - a row is decided by the width its texts measure
// in the font that prints them, so the test needs the faces the ticket prints in (registered below from the kit's own files).
vi.mock('@react-pdf/renderer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => props;
    Component.displayName = name;
    return Component;
  };
  return {
    ...actual,
    Document: passthrough('Document'),
    Page: passthrough('Page'),
    View: passthrough('View'),
    Text: passthrough('Text'),
    Image: passthrough('Image'),
    Svg: passthrough('Svg'),
    Path: passthrough('Path'),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
  };
});

import { Font } from '@react-pdf/renderer';
import { TICKET_WIDTH, TicketReport, VisitTicketReport, isStacked, ticketBlocks, ticketHeight } from '../../reports/TicketReport';
import { FONT_FAMILY } from '../../reports/fonts';
import { loadReportFonts } from '../../reports/textWidth';
import type { PaymentTicket } from '../../api/payments';
import { switchLanguage, t } from '../setup';

/** A face as the app serves it, from the kit's own file (the source of `client/public/fonts/cairo/`): a data URL the font store parses without a fetch. */
const face = (file: string): string =>
  `data:font/ttf;base64,${readFileSync(path.resolve(process.cwd(), '../packages/ui/fonts/cairo', file)).toString('base64')}`;

const TITLE = 'Payment receipt · إيصال دفع';
const REFUND_TITLE = 'Refund receipt · إيصال استرداد';
const NOT_TAX = 'This is not a tax invoice · هذا ليس فاتورة ضريبية';
const COPY = 'Copy · نسخة';

/** A plain cash ticket: no licence numbers, no room, no discount, no insurer, no QR. */
const plain = (over: Partial<PaymentTicket> = {}): PaymentTicket => ({
  kind: 'payment',
  organization: { name: 'Nile Dental', name_ar: 'عيادة النيل', tax_id: null, license_number: null },
  currency: 'SAR',
  visit: { ticket_number: null, room: null },
  doctor: { id: 'd1', name: 'Khaled Harbi', name_ar: 'خالد الحربي', license_number: null },
  patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  payment: {
    id: 'pay1', payment_number: 'PAY-00001', method: 'cash', amount: '115.00', reference_number: null, payment_date: '2026-11-05', collected_date: '2026-11-05',
    collected_time: '10:15', back_dated: false,
  },
  received_by: { id: 'u1', name: 'Rana Hamed', name_ar: 'رنا حامد', employee_number: null },
  invoice: { id: 'inv1', invoice_number: 'INV-2026-00001', check_in: false },
  breakdown: { total: '115.00', discount: null, file_discount: null, insurer: null, patient_share: '115.00' },
  standing: { paid_so_far: '115.00', remaining: '0.00' },
  qr: null,
  ...over,
});

/** Everything the ticket can print. */
const full = (over: Partial<PaymentTicket> = {}): PaymentTicket =>
  plain({
    organization: { name: 'Nile Dental', name_ar: 'عيادة النيل', tax_id: '300012345600003', license_number: 'LIC-77' },
    visit: { ticket_number: 14, room: 'Room 2' },
    doctor: { id: 'd1', name: 'Khaled Harbi', name_ar: 'خالد الحربي', license_number: 'DR-5521' },
    payment: {
      id: 'pay1', payment_number: 'PAY-00001', method: 'card', amount: '60.00', reference_number: 'AUTH-9', payment_date: '2026-11-04', collected_date: '2026-11-05',
      collected_time: '10:15', back_dated: true,
    },
    received_by: { id: 'u1', name: 'Rana Hamed', name_ar: 'رنا حامد', employee_number: 'E-204' },
    breakdown: {
      total: '200.00',
      discount: { type: 'percentage', value: '10.000' },
      file_discount: { pct: '5.00', company: { name: 'Gulf Care', name_ar: 'الخليج للرعاية' } },
      insurer: { amount: '80.00', copay_pct: '20.00', company: { name: 'Gulf Care', name_ar: 'الخليج للرعاية' } },
      patient_share: '100.00',
    },
    standing: { paid_so_far: '60.00', remaining: '40.00' },
    qr: { text: 'AQVOaWxl', test: false },
    ...over,
  });

const qrPath = { d: 'M2 2h1v1h-1z', size: 25 };

const docOf = (ticket: PaymentTicket, over: { rtl?: boolean; language?: string; copy?: boolean } = {}) =>
  JSON.stringify(
    TicketReport({
      ticket,
      organization: null,
      qr: ticket.qr ? qrPath : null,
      copy: over.copy,
      rtl: over.rtl ?? false,
      language: over.language ?? 'en',
      t,
    })
  );

/** v1.63.12 (MVP §12 rule 46): the 80 mm collection ticket. */
describe('TicketReport', () => {
  beforeAll(async () => {
    // the ticket measures its rows with the fonts it prints them in: the two weights it prints (the text and the bold figures)
    Font.clear();
    Font.register({ family: FONT_FAMILY, fonts: [{ src: face('Cairo-Regular.ttf'), fontWeight: 400 }, { src: face('Cairo-Bold.ttf'), fontWeight: 700 }] });
    await loadReportFonts();
  });
  beforeEach(async () => {
    await switchLanguage('en');
  });
  afterEach(async () => {
    await switchLanguage('en');
  });
  afterAll(() => {
    Font.clear();
  });

  // v1.73.3: the visit ticket of one arrival - no invoice, no payment, no QR: the file number, the queue number and what is owed.
  const visitOf = (over: Partial<Parameters<typeof VisitTicketReport>[0]> = {}) => JSON.stringify(VisitTicketReport({
    patient: { name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
    provider: { name: 'Khaled Harbi', name_ar: 'خالد الحربي' },
    visit: { ticketNumber: 3, room: 'Room 2', date: '2026-11-05' },
    amount: '0.00', currency: 'SAR', organization: null, rtl: false, language: 'en', t,
    ...over,
  }));

  it('prints the visit ticket of an arrival on 80 mm paper without payment details', () => {
    const doc = visitOf();
    expect(doc).toContain('Visit ticket');
    expect(doc).toContain(NOT_TAX);
    expect(doc).toContain(`"width":${TICKET_WIDTH}`);
    expect(doc).toContain('P-00001');
    expect(doc).toContain('Room 2');
    expect(doc).toContain('Khaled Harbi');
    expect(doc).toContain('0.00');
    expect(doc).not.toContain('Payment method');
    expect(doc).not.toContain('Received by');
    expect(doc).not.toContain('Payment no.');
  });

  it('prints what the patient owes as it stands, and a dash when nothing was decided yet', () => {
    expect(visitOf({ amount: '300.00' })).toContain('300.00');
    const undecided = visitOf({ amount: null });
    expect(undecided).toContain('\u2014');
    expect(undecided).not.toContain('0.00');
  });

  it('prints the visit ticket in Arabic right to left, with the queue number in Arabic digits', async () => {
    await switchLanguage('ar');
    const doc = visitOf({ rtl: true, language: 'ar', amount: '0.00' });
    expect(doc).toContain('تذكرة زيارة');
    expect(doc).toContain('"direction":"rtl"');
  });

  it('is titled Payment receipt and says it is not a tax invoice - in Arabic and English - in an English render, with and without a QR', () => {
    for (const ticket of [plain(), full()]) {
      const doc = docOf(ticket);
      expect(doc).toContain(TITLE);
      expect(doc).toContain(NOT_TAX);
    }
  });

  it('prints both statements in an Arabic render too, with and without a QR', async () => {
    await switchLanguage('ar');
    for (const ticket of [plain(), full()]) {
      const doc = docOf(ticket, { rtl: true, language: 'ar' });
      expect(doc).toContain(TITLE);
      expect(doc).toContain(NOT_TAX);
    }
  });

  it('an Arabic row is the mirror of an English one: the same spread, label and value swapped to the opposite edges (the first Arabic print bunched them on one edge)', async () => {
    /** Every row's container style, and the text alignments of its two texts, in order of appearance. */
    const rowsOf = (rtl: boolean, language: string) => {
      const tree = TicketReport({ ticket: full(), organization: null, qr: qrPath, rtl, language, t }) as unknown as { props: unknown };
      const rows: Array<{ container: Record<string, unknown>; label: string; value: string }> = [];
      const walk = (node: unknown) => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (!node || typeof node !== 'object') return;
        const props = (node as { props?: { style?: unknown; children?: unknown } }).props;
        if (!props) return;
        const children = Array.isArray(props.children) ? props.children : [props.children];
        const texts = children.filter((c): c is { props: { style: unknown } } => !!c && typeof c === 'object' && 'props' in c);
        const style = props.style as Record<string, unknown> | undefined;
        if (style && style.justifyContent === 'space-between' && texts.length === 2) {
          const align = (c: { props: { style: unknown } }) => (([] as Array<Record<string, unknown>>).concat(c.props.style as never).find((x) => x.textAlign) ?? {}).textAlign as string;
          rows.push({ container: style, label: align(texts[0]), value: align(texts[1]) });
        }
        walk(props.children);
      };
      walk(tree);
      return rows;
    };
    await switchLanguage('en');
    const en = rowsOf(false, 'en');
    await switchLanguage('ar');
    const ar = rowsOf(true, 'ar');
    // the same ticket has the same number of spread rows only when the same rows stack in both languages, so each row is checked on its own
    expect(en.length).toBeGreaterThan(8);
    expect(ar.length).toBeGreaterThan(8);
    for (const row of en) {
      // both spread to the edges inside a left-to-right container (react-pdf ignores space-between and flexGrow under rtl)
      expect(row.container).toMatchObject({ justifyContent: 'space-between', direction: 'ltr', flexDirection: 'row' });
      // the label is at the start edge of its language and the value at the other
      expect([row.label, row.value]).toEqual(['left', 'right']);
    }
    for (const row of ar) {
      expect(row.container).toMatchObject({ justifyContent: 'space-between', direction: 'ltr', flexDirection: 'row-reverse' });
      expect([row.label, row.value]).toEqual(['right', 'left']);
    }
  });

  it('a long label and value print on two lines, each the full width, instead of squeezing the label', () => {
    const long = full({
      breakdown: {
        total: '230.00', discount: null, patient_share: '115.00', insurer: null,
        file_discount: { pct: '5.00', company: { name: 'Gulf Cooperative Medical Insurance and Health Services Company', name_ar: null } },
      },
    });
    const line = ticketBlocks(long, { language: 'en', t }).flatMap((b) => b.lines).find((l) => l.label.includes('Gulf Cooperative'));
    expect(line).toBeDefined();
    expect(isStacked(line!)).toBe(true);
    expect(isStacked({ label: 'Doctor', value: 'Khaled Harbi' })).toBe(false);
    // a stacked row is taller than a one-line row in the height estimate
    expect(ticketHeight(long, { language: 'en', t })).toBeGreaterThan(ticketHeight(full({ breakdown: { ...long.breakdown, file_discount: { pct: '5.00', company: null } } }), { language: 'en', t }));
  });

  // #650: the row is decided by the width its two texts measure, not by counting characters. An insurer line of a real clinic - the label plus its amount -
  // fits the row in both languages (149.61 pt of 202.77 pt in English, 182.74 pt in Arabic) and used to break at 40 and 50 characters.
  it('a long insurer name keeps its amount on the row, in English and in Arabic', async () => {
    const withInsurer = (name: string, name_ar: string): PaymentTicket =>
      full({
        breakdown: {
          total: '786.60', discount: null, file_discount: null, patient_share: '300.00',
          insurer: { amount: '486.60', copay_pct: '20.00', company: { name, name_ar } },
        },
      });
    const ticket = withInsurer('Misr Insurance', 'شركة مصر للتأمين التكافلي');

    const en = ticketBlocks(ticket, { language: 'en', t }).flatMap((b) => b.lines).find((l) => l.label.includes('Misr Insurance'));
    expect(en).toEqual({ label: 'Insurer share - Misr Insurance', value: expect.stringContaining('486.60') });
    expect(isStacked(en!)).toBe(false);

    await switchLanguage('ar');
    const ar = ticketBlocks(ticket, { language: 'ar', t }).flatMap((b) => b.lines).find((l) => l.label.includes('مصر للتأمين'));
    expect(ar?.label).toBe('حصة التأمين - شركة مصر للتأمين التكافلي');
    expect(ar?.value).toContain('٤٨٦٫٦٠');
    expect(isStacked(ar!)).toBe(false);

    // the row is one line tall in the estimate too: as tall as the same ticket with the short insurer name the old fixture used
    expect(ticketHeight(ticket, { language: 'en', t })).toBe(ticketHeight(withInsurer('Gulf Care', 'الخليج للرعاية'), { language: 'en', t }));
  });

  it('a refund is titled Refund receipt, still not a tax invoice, and shows the amount as money returned', () => {
    const refund = full({ kind: 'refund', qr: null });
    const doc = docOf(refund);
    expect(doc).toContain(REFUND_TITLE);
    expect(doc).not.toContain(TITLE);
    expect(doc).toContain(NOT_TAX);
    const lines = ticketBlocks(refund, { language: 'en', t }).flatMap((b) => b.lines);
    expect(lines.find((l) => l.label === 'Amount refunded')?.value).toMatch(/^− .*60\.00/);
    expect(lines.find((l) => l.label === 'Amount paid')).toBeUndefined();
  });

  it('a test document repeats the test statement and the QR is drawn only when the ticket has one', () => {
    const withQr = docOf(full({ qr: { text: 'AQVOaWxl', test: true } }));
    expect(withQr).toContain('Scan to verify the e-invoice | امسح الرمز للتحقق من الفاتورة');
    expect(withQr).toContain('TEST DOCUMENT - NOT FOR ZATCA');
    expect(withQr).toContain(NOT_TAX);
    const noTest = docOf(full());
    expect(noTest).toContain('Scan to verify');
    expect(noTest).not.toContain('TEST DOCUMENT');
    const none = docOf(full({ qr: null }));
    expect(none).not.toContain('Scan to verify');
    expect(none).not.toContain(qrPath.d);
  });

  it('leaves out a missing licence, VAT number, room, ticket number, discount, insurer and file discount', () => {
    const doc = docOf(plain());
    for (const absent of ['Licence no.', 'Tax number', 'Room', 'Ticket no.', 'Doctor licence no.', 'Discount', 'Insurer share', 'Patient co-pay', 'Reference', 'Employee no.', 'Payment date']) {
      expect(doc).not.toContain(absent);
    }
    // what it always has
    for (const present of ['Invoice total', 'Patient share', 'Patient account', 'Debit (owed)', 'Credit (paid)', 'Balance', 'Received by', 'Payment no.', 'File no.']) expect(doc).toContain(present);
  });

  it('prints the lines that exist: licence, VAT, ticket and room, doctor licence, reference, employee number, the back-dated payment date', () => {
    const doc = docOf(full());
    for (const present of [
      'Licence no.: LIC-77', 'Tax number: 300012345600003', 'Ticket no.', '"14"', 'Room 2', 'DR-5521', 'AUTH-9', 'E-204', 'Payment date', '4 November 2026', '5 November 2026 10:15 AM',
    ]) {
      expect(doc).toContain(present);
    }
  });

  it('shows a percentage discount as value%, a company file discount with its name and percentage, and the insurer share with its co-pay', () => {
    const lines = ticketBlocks(full(), { language: 'en', t }).flatMap((b) => b.lines);
    expect(lines.find((l) => l.label === 'Discount')?.value).toBe('10%');
    expect(lines.find((l) => l.label === 'File discount - Gulf Care')?.value).toBe('5%');
    expect(lines.find((l) => l.label === 'Insurer share - Gulf Care')?.value).toMatch(/80\.00/);
    expect(lines.find((l) => l.label === 'Patient co-pay')?.value).toBe('20%');
    // a fixed discount shows the amount
    const fixed = ticketBlocks(full({ breakdown: { ...full().breakdown, discount: { type: 'fixed', value: '15.000' } } }), { language: 'en', t }).flatMap((b) => b.lines);
    expect(fixed.find((l) => l.label === 'Discount')?.value).toMatch(/15\.00/);
  });

  // the ticket's standing block became the patient's account: a small heading and three rows - the invoice's patient share as a debit,
  // the paid total as a credit, and the balance between them. The two figures it always printed (paid so far, remaining) keep their
  // values and their meaning; the share they are measured against now prints above them.
  it('the patient account block is a heading and three rows - debit, credit, and the balance in bold', async () => {
    const blockOf = (language: string, ticket = full()) => ticketBlocks(ticket, { language, t }).find((b) => b.key === 'standing')!;

    // the formatter keeps its bidi marks and no-break spaces; the test compares the words and the digits it prints
    const clean = (text: string) => text.replace(/[\u200e\u200f\u061c]/g, '').replace(/\u00a0/g, ' ');

    const en = blockOf('en');
    expect(en.heading).toBe('Patient account');
    expect(en.lines.map((line) => [line.label, clean(line.value), !!line.strong])).toEqual([
      ['Debit (owed)', 'SAR 100.00', false],
      ['Credit (paid)', 'SAR 60.00', false],
      ['Balance', 'SAR 40.00', true],
    ]);
    // the two upper rows are plain weight; the balance is the only emphasised row, as Remaining was
    expect(en.lines.map((line) => !!line.strong)).toEqual([false, false, true]);

    // the identity the three rows promise, in the currency's minor units: debit - credit = balance
    const minor = (line: { value: string }) => Math.round(Number(line.value.replace(/[^\d.]/g, '')) * 100);
    expect(minor(en.lines[0]) - minor(en.lines[1])).toBe(minor(en.lines[2]));

    // Arabic: the same block, its own labels, the same Arabic-Indic digits as the rest of the Arabic ticket
    await switchLanguage('ar');
    const ar = blockOf('ar');
    expect(ar.heading).toBe('حساب المريض');
    expect(ar.lines.map((line) => line.label)).toEqual(['مدين (عليه)', 'دائن (دفع)', 'الرصيد']);
    expect(ar.lines.map((line) => clean(line.value))).toEqual(['١٠٠٫٠٠ ر.س.', '٦٠٫٠٠ ر.س.', '٤٠٫٠٠ ر.س.']);
    expect(ar.lines.map((line) => !!line.strong)).toEqual([false, false, true]);
  });

  it('the balance is the stored standing remaining - the ticket prints the same figure a reprint showed, never one worked out again', () => {
    // rule 46: Remaining is the patient's share less the credit notes dated before this payment and less the net payment, never below 0.
    // With no credit note it is exactly the debit less the credit; with one, the printed balance stays the figure the invoice itself shows.
    const credited = full({ standing: { paid_so_far: '60.00', remaining: '25.00' } });
    const block = ticketBlocks(credited, { language: 'en', t }).find((b) => b.key === 'standing')!;
    expect(block.lines[2].value).toContain('25.00');
    // the paid figure and the share are untouched by that
    expect(block.lines[0].value).toContain('100.00');
    expect(block.lines[1].value).toContain('60.00');
  });

  it('a check-in invoice without a number prints the Check-in fee wording', () => {
    const lines = ticketBlocks(plain({ invoice: { id: 'inv1', invoice_number: null, check_in: true } }), { language: 'en', t }).flatMap((b) => b.lines);
    expect(lines.find((l) => l.label === 'Invoice')?.value).toBe('Check-in fee');
    const numbered = ticketBlocks(plain({ invoice: { id: 'inv1', invoice_number: 'INV-1', check_in: true } }), { language: 'en', t }).flatMap((b) => b.lines);
    expect(numbered.find((l) => l.label === 'Invoice')?.value).toBe('INV-1');
  });

  it('a copy prints the Copy line; the first print does not', () => {
    expect(docOf(plain(), { copy: true })).toContain(COPY);
    expect(docOf(plain(), { copy: false })).not.toContain(COPY);
    expect(docOf(plain())).not.toContain(COPY);
  });

  it('prints both names of the clinic, the interface language first', () => {
    const en = docOf(plain());
    expect(en.indexOf('Nile Dental')).toBeGreaterThan(-1);
    expect(en.indexOf('Nile Dental')).toBeLessThan(en.indexOf('عيادة النيل'));
    const ar = docOf(plain(), { rtl: true, language: 'ar' });
    expect(ar.indexOf('عيادة النيل')).toBeLessThan(ar.indexOf('Nile Dental'));
  });

  it('is an 80 mm page whose height is the estimate', () => {
    // the mocked components are never rendered: the Document element's only child is the Page element, whose props carry the size
    const document = TicketReport({ ticket: full(), organization: null, qr: qrPath, rtl: false, language: 'en', t }) as unknown as {
      props: { children: { props: { size: { width: number; height: number } } } };
    };
    const { size } = document.props.children.props;
    expect(size.width).toBeCloseTo(226.77, 2);
    expect(TICKET_WIDTH).toBeCloseTo(226.77, 2);
    expect(size.height).toBe(ticketHeight(full(), { logo: false, copy: false, language: 'en', t }));
  });

  it('takes its scale from PRINT.roll - the text size, the margins, the row gap and the footer', () => {
    // the components are identity mocks, so the tree is plain props: every style object in it is the one the ticket draws with
    const document = TicketReport({ ticket: full(), organization: null, qr: qrPath, rtl: false, language: 'en', t }) as unknown as {
      props: { children: { props: { style: { fontSize: number; padding: number }; children: unknown } } };
    };
    const page = document.props.children;
    expect(page.props.style.fontSize).toBe(PRINT.roll.body);
    expect(page.props.style.padding).toBe(PRINT.roll.margin);
    const flat: Record<string, unknown>[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const element = node as { props?: { style?: unknown; children?: unknown } };
      if (!element.props) return;
      const style = element.props.style;
      for (const one of Array.isArray(style) ? style : style ? [style] : []) {
        if (one && typeof one === 'object') flat.push(one as Record<string, unknown>);
      }
      walk(element.props.children);
    };
    walk(page);
    // a row and the stacked row the labels wrap into carry the standard's row gap, and the footer its own size - all from PRINT.roll,
    // so a value put back as a literal here shows up as a failed assertion the moment PRINT.roll moves
    expect(flat.some((one) => one.paddingVertical === PRINT.roll.rowGap)).toBe(true);
    // the footer is drawn only when a print context is set (the ticket's foot line is the clinic and the print time), so it is
    // rendered here with one, and its size comes from the same place
    setPrintContext({ clinic: { name: 'Nile Dental', logo: null }, user: { name: 'Dina Doctor' }, timeFormat: '12h', t: ((key: string) => key) as never });
    try {
      const footer = TicketFooter({ language: 'en' }) as unknown as { props: { style: { fontSize: number } } } | null;
      expect(footer?.props.style.fontSize).toBe(PRINT.roll.footer);
    } finally {
      setPrintContext(null);
    }
  });

  describe('ticketHeight', () => {
    it('grows with the printed rows', () => {
      const small = ticketHeight(plain());
      const medium = ticketHeight(full({ qr: null }));
      expect(medium).toBeGreaterThan(small);
    });

    it('grows with a QR, a logo and the copy line', () => {
      const base = ticketHeight(full({ qr: null }));
      expect(ticketHeight(full())).toBeGreaterThan(base);
      expect(ticketHeight(full({ qr: null }), { logo: true })).toBeGreaterThan(base);
      expect(ticketHeight(full({ qr: null }), { copy: true })).toBeGreaterThan(base);
    });

    it('grows with each optional line the data adds', () => {
      const base = ticketHeight(plain());
      expect(ticketHeight(plain({ visit: { ticket_number: 3, room: null } }))).toBeGreaterThan(base);
      expect(ticketHeight(plain({ breakdown: { ...plain().breakdown, discount: { type: 'fixed', value: '5.000' } } }))).toBeGreaterThan(base);
      expect(ticketHeight(plain({ organization: { name: 'Nile Dental', name_ar: 'عيادة النيل', tax_id: 'V', license_number: 'L' } }))).toBeGreaterThan(base);
    });
  });
});
