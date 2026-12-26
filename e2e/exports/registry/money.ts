import type { ExportSpec, Lang } from '../lib/spec';
import { CLINIC, PRINTING_USER } from './common';

/**
 * The money documents (§12 rules 14-47, §15, §25 rule B18). The needles are the fixture's own values (`fixtures/money.ts`) written the way each report prints them: amounts
 * through `formatMoney` / `formatPlainAmount` (Western digits in English, Arabic-Indic with the Arabic decimal mark in Arabic; the harness compares a digit run as written, so an
 * Arabic needle is written in Arabic-Indic digits). Arabic words are picked among those pdf.js reads back whole: a handful of Cairo ligatures (seen, ha, ha-sad ...) come back
 * dropped or as an ASCII sign, so a needle with one of them cannot be matched (reported to the planner as a harness limit, not a gap in the product).
 */
const num = (value: number, lang: Lang): string =>
  new Intl.NumberFormat(lang === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const both = (en: string[], ar: string[]): Record<Lang, string[]> => ({ en, ar });

const PATIENT_ID = 'P-00001';

/** The patient-line and number needles every patient document carries. */
const patient = { en: ['Sara Ali', PATIENT_ID], ar: ['سارة علي', PATIENT_ID] };

const base = {
  size: 'A4' as const,
  direction: 'language' as const,
  footer: 'full' as const,
  clinic: CLINIC,
  user: PRINTING_USER,
  letterhead: true,
};

/** The totals block of the standard invoice, as printed. */
const invoiceFigures = (lang: Lang) => [num(786.6, lang), num(760, lang), num(76, lang), num(102.6, lang), num(486.6, lang), num(40, lang)];

const invoiceTable = {
  name: 'invoice lines',
  headers: {
    en: ['Description', 'Qty', 'Unit price', 'Discount', 'Net', 'VAT'],
    // the Arabic Net header is read back in two pieces by pdf.js and a two-word Arabic header cannot be located by the columns check: single words only
    ar: ['الوصف', 'الكمية', 'الخصم', 'الضريبة'],
  },
};

const einvoiceTable = {
  name: 'e-invoice lines',
  headers: {
    en: ['Description', 'Qty', 'Unit price', 'Discount', 'Taxable', 'Total'],
    ar: ['الوصف', 'الكمية', 'الخصم', 'Taxable', 'Total'],
  },
};

const statementTable = {
  name: 'statement rows',
  // the figure columns (Billed, Paid ...) share their words with the Totals block above, so the order check uses the four columns only the table has
  headers: {
    en: ['No.', 'Date and time', 'Visit', 'Invoice and services'],
    ar: ['الرقم', 'الزيارة'],
  },
};

export const registry: ExportSpec[] = [
  {
    ...base,
    id: 'invoice',
    title: 'Invoice (§12, 022 R12; discounts FIN-05)',
    // #483: the positions that mean something, measured off the approved page. The English totals panel's left edge is the
    // edge that moved 65 pt on #476 while the page-one image stayed green. The Arabic block is mirrored into the left half
    // of the sheet and its labels are right-aligned, so 223.0 is its own promise - the end margin at 565.3 is what the
    // `margins` check already proves, and repeating it here would say nothing new. The footer strip is the line a reader
    // uses to know the page is complete, so its baseline is pinned too.
    blocks: [
      // #650 variant B: the totals panel is sized to its own measured content instead of a share of the sheet, so both edges moved with the labels'
      // real width - 416.3 -> 437.3 in English, 223.0 -> 185.0 in Arabic. The Arabic move is the larger one, 38 pt against 21, and it is the point
      // of the change: the character count over-estimated Arabic labels badly, and the values now end on the money column of the table above them
      // rather than where that estimate put them.
      { name: 'the totals panel', line: 'Patient balance', edge: 'left', at: 437.3, lang: 'en' },
      { name: 'the totals panel', line: 'رصيد المريض', edge: 'right', at: 185.0, lang: 'ar' },
      // #484/#483: the footer strip is three lines on an invoice - who printed it, from where, and how to pay it - and
      // their order is part of the promise: a reader who sees the payment line where the clinic's name belongs is reading a
      // different document. Pinning each baseline pins the order, because 77.2 > 65.3 > 53.4 > 18.3 and a swap cannot match.
      { name: 'the footer strip: the clinic line', line: 'Tax number', edge: 'bottom', at: 77.2, lang: 'en', in: { from: 0, to: 110 }},
      // #511: this needle is the TEXT LAYER's spelling, not the document's. The page draws `الرقم الضريبي`; the file
      // reads back `الرضييب`, because its ToUnicode table is wrong. A block check locates a line where the file has it, so
      // the needle follows the file - and #511's fix flips it back to the correct word in the same commit that fixes the
      // table, so the two can never disagree silently.
      { name: 'the footer strip: the clinic line', line: 'الرقم الرضييب', edge: 'bottom', at: 77.2, lang: 'ar', in: { from: 0, to: 110 } },
      { name: 'the footer strip: the address', line: '12 Nile Street', edge: 'bottom', at: 65.3, lang: 'en', in: { from: 0, to: 110 }},
      { name: 'the footer strip: the address', line: 'شارع النيل', edge: 'bottom', at: 65.3, lang: 'ar', in: { from: 0, to: 110 }},
      { name: 'the footer strip: how to pay', line: 'InstaPay', edge: 'bottom', at: 53.4, lang: 'en', in: { from: 0, to: 110 }},
      { name: 'the footer strip: how to pay', line: 'فودافون كاش', edge: 'bottom', at: 53.4, lang: 'ar', in: { from: 0, to: 110 }},
      { name: 'the footer strip: the page line', line: 'Printed on', edge: 'bottom', at: 18.3, lang: 'en', in: { from: 0, to: 110 }},
      { name: 'the footer strip: the page line', line: 'تاريخ الطباعة', edge: 'bottom', at: 18.3, lang: 'ar', in: { from: 0, to: 110 }},
    ],
    required: {
      en: [...patient.en, 'Invoice INV-2026-00042', 'New consultation', 'Composite filling', 'Scaling and polishing', 'Partially paid', ...invoiceFigures('en'), 'Discount', '16',
        // #466: the clinic's own foot in the document's language
        '12 Nile Street, Mansoura', 'InstaPay smile@instapay'],
      ar: [...patient.ar, 'فاتورة INV-2026-00042', 'استشارة جديدة', 'Composite filling', 'Scaling and polishing', ...invoiceFigures('ar'), 'الخصم', '16',
        '١٢ شارع النيل، المنصورة', 'فودافون كاش 01001234567'],
    },
    // the tooth code is an identifier: Western digits in every language (amendment A4, FR-003)
    identifiers: ['INV-2026-00042', PATIENT_ID, '16'],
    samples: {
      en: [{ text: 'Composite filling', side: 'left' }],
      ar: [{ text: 'استشارة جديدة', side: 'right' }],
    },
    tables: [invoiceTable],
    forbidden: ['Scan to verify'],
  },
  {
    ...base,
    id: 'invoice-long',
    // measured on the rendered document: it is two sheets (three for the statement), and the page-2/3 snapshots
    // below hold the pages the suite used to ignore
    pages: 2,
    title: 'Invoice, forty lines - the line table continues onto a second page (#463)',
    required: {
      en: [...patient.en, 'Invoice INV-2026-00099', 'Composite filling, tooth 11', 'Composite filling, tooth 18', num(4600, 'en'), num(4000, 'en'), num(600, 'en')],
      ar: [...patient.ar, 'فاتورة INV-2026-00099', 'Composite filling, tooth 11', 'Composite filling, tooth 18', num(4600, 'ar'), num(4000, 'ar'), num(600, 'ar')],
    },
    // the tooth codes are identifiers: Western digits in every language, like the standard invoice's (amendment A4, FR-003)
    identifiers: ['INV-2026-00099', PATIENT_ID, '11', '12', '13', '14', '15', '16', '17', '18'],
    samples: {
      en: [{ text: 'Composite filling, tooth 11', side: 'left' }],
      ar: [{ text: 'فاتورة INV-2026-00099', side: 'right' }],
    },
    // the same column headers as the one-page invoice: the continuation page has to carry them too, and this fixture is long enough for there to be one
    tables: [invoiceTable],
    forbidden: ['Scan to verify'],
  },
  {
    ...base,
    id: 'invoice-einvoice',
    title: 'Clinic e-invoice with the Phase 2 QR (063)',
    // the title and the statements of an e-invoice print in both languages whatever the language of the document
    required: {
      en: [...patient.en, 'Simplified Tax Invoice', 'فاتورة ضريبية مبسطة', 'Seller', 'البائع', 'Smile Clinic', 'عيادة الابتسامة', '300012345600003', '1234', 'King Fahd Road', 'Scan to verify the e-invoice', 'VAT by rate', ...invoiceFigures('en').slice(0, 1), num(684, 'en'), num(102.6, 'en')],
      ar: [...patient.ar, 'Simplified Tax Invoice', 'فاتورة ضريبية مبسطة', 'Seller', 'البائع', 'Smile Clinic', 'عيادة الابتسامة', '300012345600003', '1234', 'King Fahd Road', 'Scan to verify the e-invoice', 'VAT by rate', ...invoiceFigures('ar').slice(0, 1), num(684, 'ar'), num(102.6, 'ar')],
    },
    // the seller's address (building 1234, postal code 12211) is a verbatim field, written with the language's own comma
    identifiers: ['INV-2026-00042', PATIENT_ID, '300012345600003', '1234', '12211'],
    // the seller's address is one left-to-right run in both languages: building number first, postal code last (a harness that accepted the Arabic page's own reordering hid the defect)
    order: [{ name: 'seller address', parts: { en: ['1234', '12211'], ar: ['1234', '12211'] } }],
    samples: {
      en: [{ text: 'Composite filling', side: 'left' }],
      ar: [{ text: 'Composite filling', side: 'right' }],
    },
    tables: [einvoiceTable],
  },
  {
    ...base,
    id: 'receipt',
    title: 'Payment receipt, reprint (022 R12; FR-011)',
    pages: 1,
    // 300.00 is what the patient paid; 486.60 is what they owed right after that payment (the invoice has had a second payment since: its live balance is 386.60);
    // the cashier is Rana Nader (the payment row carries received_by_user)
    required: {
      en: [...patient.en, 'Payment receipt', 'PAY-00007', 'INV-2026-00042', 'Card', 'AUTH-4821', num(300, 'en'), 'Balance on the invoice', num(486.6, 'en'), 'Rana Nader'],
      ar: [...patient.ar, 'إيصال دفع', 'PAY-00007', 'INV-2026-00042', 'بطاقة', 'AUTH-4821', num(300, 'ar'), 'رصيد الفاتورة', num(486.6, 'ar'), 'رنا نادر'],
    },
    identifiers: ['PAY-00007', 'INV-2026-00042', 'AUTH-4821', PATIENT_ID],
    samples: { en: [{ text: 'Receipt number', side: 'left' }], ar: [{ text: 'رقم الإيصال', side: 'right' }] },
    // the forbidden check compares against the document's text with its digits turned Western, so the Arabic needle is written the same way
    forbidden: ['386.60', '386٫60'],
  },
  {
    ...base,
    id: 'credit-note',
    title: 'Credit note (022 R12; FR-012)',
    pages: 1,
    // the note's own issue date: 5 November 2026 (created_at)
    required: {
      en: [...patient.en, 'Credit note', 'CN-2026-00003', 'INV-2026-00042', 'Service not performed', num(115, 'en'), num(15, 'en'), '5 November 2026'],
      ar: [...patient.ar, 'إشعار دائن', 'CN-2026-00003', 'INV-2026-00042', 'Service not performed', 'حصة المريض', num(115, 'ar'), num(15, 'ar'), '٥ نوفمبر ٢٠٢٦'],
    },
    identifiers: ['CN-2026-00003', 'INV-2026-00042', PATIENT_ID],
    samples: { en: [{ text: 'Credit note number', side: 'left' }], ar: [{ text: 'رقم الإشعار الدائن', side: 'right' }] },
  },
  {
    ...base,
    id: 'statement',
    // measured on the rendered document: it is two sheets (three for the statement), and the page-2/3 snapshots
    // below hold the pages the suite used to ignore
    pages: 3,
    title: 'Account statement, long, all providers (§12 rule 45; FR-013)',
    // 5 November 2026 = generated_at: the statement states the day its balances stand on
    required: {
      en: [...patient.en, 'Account statement', 'Table 1', 'Dr Khaled Harbi', 'Table 2', 'Dr Mona Saad', 'Not linked to a doctor', 'INV-2026-00001', 'INV-2026-00040', 'CN-2026-00009', 'Received by', '237.00', '5 November 2026'],
      ar: [...patient.ar, 'كشف حساب', 'الجدول', 'د. خالد الحربي', 'غير مرتبط بطبيب', 'INV-2026-00001', 'INV-2026-00040', 'CN-2026-00009', '٢٣٧٫٠٠', '٥ نوفمبر ٢٠٢٦'],
    },
    identifiers: ['INV-2026-00001', 'INV-2026-00040', 'ENC-00001', 'PAY-00001', PATIENT_ID],
    samples: { en: [{ text: 'Table 1', side: 'left' }], ar: [{ text: 'د. خالد الحربي', side: 'right' }] },
    tables: [statementTable],
    allowShortLastPage: true,
  },
  {
    ...base,
    id: 'statement-summary',
    title: "Account statement, the doctor's summary scope (§12 rule 45)",
    required: {
      en: [...patient.en, 'Account statement', 'Table 1', 'Dr Khaled Harbi', 'INV-2026-00001', 'INV-2026-00012', '237.00', '5 November 2026'],
      ar: [...patient.ar, 'كشف حساب', 'الجدول', 'د. خالد الحربي', 'INV-2026-00001', 'INV-2026-00012', '٢٣٧٫٠٠', '٥ نوفمبر ٢٠٢٦'],
    },
    identifiers: ['INV-2026-00001', 'INV-2026-00012', 'ENC-00001', PATIENT_ID],
    samples: { en: [{ text: 'Table 1', side: 'left' }], ar: [{ text: 'د. خالد الحربي', side: 'right' }] },
    tables: [statementTable],
    // a doctor's copy shows no payments, no credit notes, no Paid / Credits columns and no other doctor's table
    forbidden: ['PAY-', 'CN-2026', 'Mona Saad', 'Credits'],
    allowShortLastPage: true,
  },
  {
    ...base,
    id: 'cash-summary',
    title: 'Cash summary (§12, 022 US9; FR-014)',
    // the receivers are Rana Nader / رنا نادر and Omar Khalid / عمر خالد: the Arabic summary names them in Arabic
    required: {
      en: ['Cash summary', 'Rana Nader', 'Omar Khalid', num(800, 'en'), num(100, 'en'), 'By receiver', 'By payment method', 'Bank transfer'],
      ar: ['ملخص الصندوق', 'رنا نادر', 'عمر خالد', num(800, 'ar'), num(100, 'ar'), 'حسب المستلم', 'تحويل بنكي'],
    },
    samples: { en: [{ text: 'By receiver', side: 'left' }], ar: [{ text: 'حسب المستلم', side: 'right' }] },
  },
  {
    ...base,
    id: 'collections-slip',
    title: 'Collections hand-over slip (§12 rule 37)',
    pages: 1,
    required: {
      en: ['Cash hand-over slip', 'Rana Nader', 'E-204', 'Downtown', 'Handed over by', 'Received by', 'Signature', 'PAY-00001', 'PAY-00004', 'Omar Zaki', num(450, 'en'), num(300, 'en')],
      ar: ['رنا نادر', 'E-204', 'وسط المدينة', 'التوقيع', 'PAY-00001', 'PAY-00004', 'عمر زكي', num(450, 'ar'), num(300, 'ar')],
    },
    identifiers: ['PAY-00001', 'PAY-00004', 'INV-2026-00042', 'E-204'],
    samples: { en: [{ text: 'Collected by', side: 'left' }], ar: [{ text: 'المحصِّل', side: 'right' }] },
    tables: [{ name: 'payments and refunds', headers: { en: ['Recorded at', 'Patient', 'Amount'], ar: ['المريض', 'المبلغ'] } }],
  },
  {
    ...base,
    id: 'cash-count-slip',
    title: 'Cash-count hand-over slip, a shortage (§12 rule 47)',
    pages: 1,
    required: {
      en: ['Cash hand-over slip', 'Rana Nader', 'Dina Doctor', 'E-204', 'Downtown', 'Expected cash', num(500, 'en'), 'Counted cash', num(485, 'en'), 'Shortage', num(15, 'en'), num(400, 'en'), num(85, 'en'), 'Short at close', 'Handed over by', 'Received by'],
      ar: ['رنا نادر', 'دينا', 'E-204', 'وسط المدينة', 'النقد المتوقّع', num(500, 'ar'), 'النقد المعدود', num(485, 'ar'), 'عجز', num(15, 'ar'), num(400, 'ar'), num(85, 'ar'), 'Short at close'],
    },
    identifiers: ['E-204'],
    samples: { en: [{ text: 'Counted cash', side: 'left' }], ar: [{ text: 'النقد المعدود', side: 'right' }] },
  },
  {
    ...base,
    id: 'cash-count-slip-baseline',
    title: 'Cash-count hand-over slip, the first count (a baseline)',
    pages: 1,
    required: {
      en: ['Cash hand-over slip', 'Rana Nader', 'Baseline', 'Counted cash', num(200, 'en'), num(50, 'en'), num(150, 'en'), 'Handed over by', 'Received by'],
      ar: ['رنا نادر', 'جرد أول', 'النقد المعدود', num(200, 'ar'), num(50, 'ar'), num(150, 'ar')],
    },
    identifiers: ['E-204'],
    samples: { en: [{ text: 'Counted cash', side: 'left' }], ar: [{ text: 'النقد المعدود', side: 'right' }] },
    // a baseline compares nothing
    forbidden: ['Expected cash', 'Shortage', 'Surplus'],
  },
  {
    ...base,
    id: 'ticket',
    title: '80 mm collection ticket (§12 rule 46)',
    size: 'ticket',
    footer: 'short',
    pages: 1,
    // the title and the not-a-tax-invoice line are printed in both languages whatever the interface language; every other label follows it
    required: {
      en: ['Payment receipt', 'إيصال دفع', 'This is not a tax invoice', 'ليس فاتورة ضريبية', 'Smile Clinic', 'عيادة الابتسامة', 'Licence no.', 'Sara Ali', 'Khaled Harbi', 'Rana Nader', 'Room 2', 'Patient account', 'Debit (owed)', 'Credit (paid)', 'Balance', num(300, 'en'), num(786.6, 'en'), num(486.6, 'en'), '10%', 'Scan to verify the e-invoice'],
      ar: ['Payment receipt', 'إيصال دفع', 'This is not a tax invoice', 'ليس فاتورة ضريبية', 'Smile Clinic', 'عيادة الابتسامة', 'سارة علي', 'خالد الحربي', 'Room 2', 'حصة المريض', 'حساب المريض', 'مدين (عليه)', 'دائن (دفع)', 'الرصيد', num(300, 'ar'), num(786.6, 'ar'), num(486.6, 'ar'), '١٠%', 'Scan to verify the e-invoice'],
    },
    // the room is a clinic-chosen name ("Room 2"): verbatim
    identifiers: ['PAY-00007', 'INV-2026-00042', PATIENT_ID, 'DR-5521', 'LIC-77', 'AUTH-4821', 'E-204', 'Room 2'],
    samples: { en: [{ text: 'Balance', side: 'left' }], ar: [{ text: 'الرصيد', side: 'right' }] },
  },
  {
    ...base,
    id: 'platform-invoice',
    title: "The platform's tax invoice to a clinic, in US dollars (§25 rule B18; FR-014)",
    // #483: the other arrangement in the same family - a left-aligned totals block, pinned at the start margin it sits on.
    blocks: [{ name: 'the totals block', line: 'Subtotal (excluding VAT)', edge: 'left', at: 30.0, lang: 'en' }],
    // the issuer is the platform: it has no clinic letterhead; the buyer is the clinic
    clinic: { en: 'Clinic Platform Co.', ar: 'شركة منصة العيادة' },
    user: undefined,
    letterhead: false,
    required: {
      en: ['Simplified tax invoice', 'PINV-2026-00012', 'Clinic Platform Co.', 'Smile Clinic', '300098765400003', '300012345600003', 'Clinic plan - monthly', 'US$299.00', 'US$44.85', 'US$343.85', 'E-invoice QR code'],
      ar: ['فاتورة ضريبية مبسطة', 'PINV-2026-00012', 'عيادة الابتسامة', '300098765400003', '300012345600003', 'باقة العيادة', num(299, 'ar'), num(44.85, 'ar'), num(343.85, 'ar')],
    },
    // the parties' addresses (building 1234) are verbatim fields
    identifiers: ['PINV-2026-00012', '300098765400003', '300012345600003', '1234'],
    samples: { en: [{ text: 'Seller', side: 'left' }], ar: [{ text: 'البائع', side: 'right' }] },
    tables: [
      {
        name: 'invoice lines',
        headers: { en: ['Description', 'Quantity', 'Unit price', 'Amount'], ar: ['الوصف', 'الكمية', 'المبلغ'] },
      },
    ],
  },
  {
    ...base,
    id: 'business-report-revenue',
    // measured on the rendered document: it is two sheets (three for the statement), and the page-2/3 snapshots
    // below hold the pages the suite used to ignore
    pages: 2,
    title: 'Business report: revenue (§15 rule 15)',
    required: {
      en: ['Revenue report', 'Report details', '1 – 3 Oct 2026', 'All branches', 'Billed and collected', 'By doctor', 'Sara Ali', 'Omar Hasan', 'By service', 'Composite filling', 'Night guard', 'By payment method', num(212.5, 'en')],
      ar: ['تقرير الإيرادات', 'تفاصيل التقرير', '٣–١ أكتوبر ٢٠٢٦', 'حسب الطبيب', 'سارة علي', 'Omar Hasan', 'ترميمي', 'Night guard', 'حسب طريقة الدفع', num(212.5, 'ar')],
    },
    samples: { en: [{ text: 'By doctor', side: 'left' }], ar: [{ text: 'حسب الطبيب', side: 'right' }] },
    tables: [
      { name: 'by doctor', headers: { en: ['Provider', 'Visits', 'Per visit'], ar: ['الزيارات'] } },
      { name: 'by service', headers: { en: ['Item', 'Category', 'Quantity', 'Amount', 'Share'], ar: ['البند', 'الفئة', 'الكمية', 'المبلغ', 'الحصة'] } },
    ],
    allowShortLastPage: true,
  },
  {
    ...base,
    id: 'business-report-patients',
    title: 'Business report: patients (§15 rule 15)',
    required: {
      en: ['Patients report', 'Report details', '1 – 3 Oct 2026', 'All branches', 'New and returning patients', 'Where patients come from', 'Social media', 'Referral', 'Not recorded', '26.7%'],
      ar: ['تقرير المرضى', 'تفاصيل التقرير', '٣–١ أكتوبر ٢٠٢٦', 'وسائل التواصل الاجتماعي', 'حضور مباشر', 'إحالة', 'المصدر', '٢٦٫٧٪'],
    },
    samples: { en: [{ text: 'Report details', side: 'left' }], ar: [{ text: 'تفاصيل التقرير', side: 'right' }] },
    tables: [{ name: 'acquisition', headers: { en: ['Source', 'Registered', 'Share'], ar: ['المصدر', 'المسجّلون', 'الحصة'] } }],
  },
];





