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

const SPACE_DROPPED = 'the space before "في" is dropped on the page (react-pdf RTL run with Cairo): the Arabic text engine, Amendment A8';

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
  ...both('ticket', 'dates', `the collected date and time: ${RAW_DATES}`),
  { id: 'ticket', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western ticket number, collected stamp and percentage next to Arabic-Indic amounts (FR-003)' },

  // ---- platform invoice
  ...both('platform-invoice', 'layout', 'the QR block (a heading then a 120 pt drawing) does not fit under the totals: the heading stays on page 1 and the QR goes alone to a page 2'),
  { id: 'platform-invoice', lang: 'ar', check: 'direction', tranche: 3, reason: AR_HEADING },
  { id: 'platform-invoice', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western quantity, VAT numbers, registration and address numbers next to Arabic-Indic amounts and dates (FR-003)' },

  // ---- business reports
  { id: 'business-report-revenue', lang: 'ar', check: 'direction', tranche: 3, reason: AR_HEADING },
  ...both('business-report-patients', 'layout', 'the Total row of the acquisition table is alone on a second page: its rows end page 1'),
  { id: 'business-report-patients', lang: 'ar', check: 'direction', tranche: 3, reason: AR_HEADING },

  // ---- Arabic text engine (tranche 3b, Amendment A8): letters the PDF draws but gives no text (or the wrong text), so the page cannot be copied, searched or read back
  { id: 'cash-count-slip', lang: 'ar', check: 'spaces', tranche: '3b', reason: SPACE_DROPPED },
  { id: 'cash-count-slip-baseline', lang: 'ar', check: 'spaces', tranche: '3b', reason: SPACE_DROPPED },
];
