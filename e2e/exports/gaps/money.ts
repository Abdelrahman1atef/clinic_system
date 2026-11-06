import type { Gap } from '../known-gaps';

const MONEY_IDS = [
  'invoice', 'invoice-einvoice', 'receipt', 'credit-note', 'statement', 'statement-summary', 'cash-summary', 'collections-slip', 'cash-count-slip', 'cash-count-slip-baseline', 'ticket',
  'platform-invoice', 'business-report-revenue', 'business-report-patients',
];

/** Both languages of one check of one export. */
const both = (id: string, check: string, reason: string, tranche = 3): Gap[] => [
  { id, lang: 'en', check, tranche, reason },
  { id, lang: 'ar', check, tranche, reason },
];

const RAW_DATES = 'a date is printed as raw ISO text (2026-11-05) instead of a long localised date (FR-004)';
const AR_HEADING = 'an Arabic section heading is set against the left margin: ReportSection titles have no right alignment under direction rtl (FR-006)';

/** Gaps of the money documents. */
export const gaps: Gap[] = [
  // Amendment A4 FR-001: no PDF has a footer yet. Listed per export (not `*`) so the group's own run, which does not load the other groups' lists, is green on its own.
  ...MONEY_IDS.map((id): Gap => ({ id, check: 'footer', tranche: 3, reason: id === 'ticket' ? 'the 80 mm ticket has no short footer line (clinic name, printed-on): FR-001' : 'no PDF has a footer: page x of y, the clinic, the printed-on date and the printing user (FR-001)' })),

  // ---- invoice
  ...both('invoice', 'fields', 'the line of a tooth-specific service (Composite filling, tooth 16) prints no tooth: InvoiceReport has no tooth column (FR-010a)'),
  ...both('invoice', 'dates', `invoice date and due date: ${RAW_DATES}`),
  { id: 'invoice', lang: 'ar', check: 'direction', tranche: 3, reason: 'the Arabic description cell is left-aligned inside its cell: the line text ends 169 pt from the right margin, not at the column edge (FR-006)' },
  { id: 'invoice', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western quantities (1, 2) next to Arabic-Indic amounts (FR-003)' },

  // ---- clinic e-invoice
  ...both('invoice-einvoice', 'layout', 'a three-line invoice with the e-invoice blocks runs onto a second page: Patient balance and the VAT note land on page 2 with the QR, apart from the totals'),
  ...both('invoice-einvoice', 'dates', `invoice date and due date: ${RAW_DATES}`),
  { id: 'invoice-einvoice', lang: 'ar', check: 'direction', tranche: 3, reason: 'the Arabic lines table is left-aligned inside its description cell (line text 120 pt from the right margin) (FR-006)' },
  { id: 'invoice-einvoice', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western quantities, rates and the address next to Arabic-Indic amounts and issue time (FR-003)' },

  // ---- receipt (reprint)
  ...both('receipt', 'fields', 'the reprint prints the invoice live balance (386.60) instead of the balance right after that payment (486.60), and no cashier (received_by) (FR-011)'),
  ...both('receipt', 'forbidden', 'the reprint shows the live balance of the invoice (386.60), which is not what was owed after this payment (FR-011)'),
  ...both('receipt', 'dates', `payment date: ${RAW_DATES}`),

  // ---- credit note
  { id: 'credit-note', lang: 'en', check: 'fields', tranche: 3, reason: 'a plain credit note prints no issue date of its own (FR-012)' },
  { id: 'credit-note', lang: 'ar', check: 'fields', tranche: 3, reason: 'a plain credit note prints no issue date of its own (FR-012); and the hah of حصة المريض (Patient share) is missing from the page: it reads صة المريض' },
  { id: 'credit-note', lang: 'ar', check: 'digits', tranche: 3, reason: 'the VAT label carries a Western rate (15.00) next to Arabic-Indic amounts (FR-003)' },

  // ---- statements
  ...both('statement', 'fields', 'the statement prints no "as of" date and no line naming its scope (FR-013)'),
  ...both('statement', 'dates', `row dates and payment dates: ${RAW_DATES}`),
  { id: 'statement', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western row numbers (1.1), table numbers and times next to Arabic-Indic amounts (FR-003)' },
  ...both('statement-summary', 'fields', 'the statement prints no "as of" date and no line naming its scope (FR-013)'),
  ...both('statement-summary', 'dates', `row dates: ${RAW_DATES}`),
  { id: 'statement-summary', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western row numbers (1.1), table numbers and times next to Arabic-Indic amounts (FR-003)' },

  // ---- cash summary
  ...both('cash-summary', 'dates', `the day: ${RAW_DATES}`),
  { id: 'cash-summary', lang: 'ar', check: 'fields', tranche: 3, reason: 'by-receiver rows print the English name (Rana Nader), never name_ar: cashSummaryLines reads receiver.name (FR-014)' },
  { id: 'cash-summary', lang: 'ar', check: 'direction', tranche: 3, reason: AR_HEADING },

  // ---- slips
  ...both('collections-slip', 'layout', 'the slip runs onto a second page that holds only the Received by block: the signature blocks are split'),
  ...both('collections-slip', 'dates', `the day and the printed-at stamp: ${RAW_DATES}`),
  { id: 'collections-slip', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western printed-at stamp, counts and invoice count next to Arabic-Indic amounts (FR-003)' },
  ...both('cash-count-slip', 'dates', `counted-at and printed-at: ${RAW_DATES}`),
  { id: 'cash-count-slip', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western counted-at / printed-at stamps next to Arabic-Indic amounts (FR-003)' },
  ...both('cash-count-slip-baseline', 'dates', `counted-at and printed-at: ${RAW_DATES}`),
  { id: 'cash-count-slip-baseline', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western counted-at / printed-at stamps next to Arabic-Indic amounts (FR-003)' },

  // ---- ticket
  { id: 'ticket', lang: 'ar', check: 'fields', tranche: 3, reason: 'the hah of حصة المريض (Patient share) is missing from the page: it reads صة المريض' },
  ...both('ticket', 'dates', `the collected date and time: ${RAW_DATES}`),
  { id: 'ticket', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western ticket number, collected stamp and percentage next to Arabic-Indic amounts (FR-003)' },

  // ---- platform invoice
  ...both('platform-invoice', 'layout', 'the QR block (a heading then a 120 pt drawing) does not fit under the totals: the heading stays on page 1 and the QR goes alone to a page 2'),
  { id: 'platform-invoice', lang: 'ar', check: 'direction', tranche: 3, reason: AR_HEADING },
  { id: 'platform-invoice', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western quantity, VAT numbers, registration and address numbers next to Arabic-Indic amounts and dates (FR-003)' },

  // ---- text mapping (check `shaping`, found when the harness started reading control characters): the PDF draws these glyphs but gives them no text, so the text cannot be
  // copied, searched or read by a screen reader. English: the ASCII comma of the Cairo Regular and Medium subsets. Arabic: a ligature glyph (seen, heh, sad, reh ...).
  { id: 'invoice-einvoice', lang: 'en', check: 'shaping', tranche: 3, reason: 'the comma between address parts and in the issue date has no text mapping (U+001E) in the Cairo subset' },
  { id: 'statement', lang: 'en', check: 'shaping', tranche: 3, reason: 'the thousands comma of "SAR 14,340.00" (Totals block, medium weight) has no text mapping (U+0007)' },
  { id: 'statement-summary', lang: 'en', check: 'shaping', tranche: 3, reason: 'the thousands comma of "SAR 4,086.00" (Totals block, medium weight) has no text mapping (U+0006)' },
  { id: 'cash-summary', lang: 'ar', check: 'shaping', tranche: 3, reason: 'the seen glyph of المستلم / المسترد has no text mapping (U+0017)' },
  { id: 'collections-slip', lang: 'ar', check: 'shaping', tranche: 3, reason: 'the heh of the title إيصال تسليم العهدة has no text mapping (U+000E)' },
  { id: 'cash-count-slip', lang: 'ar', check: 'shaping', tranche: 3, reason: 'the heh of العهدة, سلّمه and استلمه has no text mapping (U+000E, U+0011)' },
  { id: 'cash-count-slip-baseline', lang: 'ar', check: 'shaping', tranche: 3, reason: 'the heh of العهدة, سلّمه and استلمه has no text mapping (U+000E, U+0011)' },
  { id: 'ticket', lang: 'ar', check: 'shaping', tranche: 3, reason: 'the final sad of ترخيص (licence) has no text mapping (U+0001)' },
  { id: 'platform-invoice', lang: 'ar', check: 'shaping', tranche: 3, reason: 'the seen of السجل التجاري has no text mapping (U+001C)' },

  // ---- business reports
  { id: 'business-report-revenue', lang: 'en', check: 'shaping', tranche: 3, reason: 'the comma of "8 Oct 2026, 10:42" and of "SAR 1,150.00" has no text mapping (U+0015)' },
  { id: 'business-report-revenue', lang: 'ar', check: 'shaping', tranche: 3, reason: 'the final reh of أكتوبر / الفروع and the hah of المحصّل have no text mapping (U+0005, U+0014)' },
  { id: 'business-report-revenue', lang: 'ar', check: 'direction', tranche: 3, reason: AR_HEADING },
  { id: 'business-report-patients', lang: 'en', check: 'shaping', tranche: 3, reason: 'the comma of "8 Oct 2026, 10:42" has no text mapping (U+0015)' },
  { id: 'business-report-patients', lang: 'ar', check: 'fields', tranche: 3, reason: 'the source labels lose their first letters on the page: حضور مباشر (Walk-in) reads ضور مباشر and إحالة (Referral) reads حالة' },
  { id: 'business-report-patients', lang: 'ar', check: 'shaping', tranche: 3, reason: 'the final reh of أكتوبر / الفروع and the alef maqsura of المرضى have no text mapping (U+0005, U+0019)' },
  { id: 'business-report-patients', lang: 'ar', check: 'spaces', tranche: 3, reason: 'the space before فيه is dropped: "زاروا فيه" is drawn and read as "زاروافيه"' },
  ...both('business-report-patients', 'layout', 'the Total row of the acquisition table is alone on a second page: its rows end page 1'),
  { id: 'business-report-patients', lang: 'ar', check: 'direction', tranche: 3, reason: AR_HEADING },
];


