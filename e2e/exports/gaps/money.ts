import type { Gap } from '../known-gaps';

/** Both languages of one check of one export. */
const both = (id: string, check: string, reason: string, tranche = 3): Gap[] => [
  { id, lang: 'en', check, tranche, reason },
  { id, lang: 'ar', check, tranche, reason },
];

const AR_HEADING = 'an Arabic section heading is set against the left margin: ReportSection titles have no right alignment under direction rtl (FR-006)';

const SPACE_DROPPED = 'the space before "في" is dropped on the page (react-pdf RTL run with Cairo): the Arabic text engine, Amendment A8';

/** Gaps of the money documents. */
export const gaps: Gap[] = [
  // ---- invoice
  { id: 'invoice', lang: 'ar', check: 'direction', tranche: 3, reason: 'the Arabic description cell is left-aligned inside its cell: the line text ends 169 pt from the right margin, not at the column edge (FR-006)' },
  { id: 'invoice', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western quantities (1, 2) next to Arabic-Indic amounts (FR-003)' },

  // ---- clinic e-invoice
  ...both('invoice-einvoice', 'layout', 'a three-line invoice with the e-invoice blocks runs onto a second page: Patient balance and the VAT note land on page 2 with the QR, apart from the totals'),
  { id: 'invoice-einvoice', lang: 'ar', check: 'direction', tranche: 3, reason: 'the Arabic lines table is left-aligned inside its description cell (line text 120 pt from the right margin) (FR-006)' },
  { id: 'invoice-einvoice', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western quantities, rates and the address next to Arabic-Indic amounts and issue time (FR-003)' },

  // ---- receipt (reprint)

  // ---- credit note
  { id: 'credit-note', lang: 'ar', check: 'digits', tranche: 3, reason: 'the VAT label carries a Western rate (15.00) next to Arabic-Indic amounts (FR-003)' },

  // ---- statements
  { id: 'statement', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western row numbers (1.1), table numbers and times next to Arabic-Indic amounts (FR-003)' },
  { id: 'statement-summary', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western row numbers (1.1), table numbers and times next to Arabic-Indic amounts (FR-003)' },

  // ---- cash summary
  { id: 'cash-summary', lang: 'ar', check: 'direction', tranche: 3, reason: AR_HEADING },

  // ---- slips
  ...both('collections-slip', 'layout', 'the slip runs onto a second page that holds only the Received by block: the signature blocks are split'),
  { id: 'collections-slip', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western printed-at stamp, counts and invoice count next to Arabic-Indic amounts (FR-003)' },
  { id: 'cash-count-slip', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western counted-at / printed-at stamps next to Arabic-Indic amounts (FR-003)' },
  { id: 'cash-count-slip-baseline', lang: 'ar', check: 'digits', tranche: 3, reason: 'Western counted-at / printed-at stamps next to Arabic-Indic amounts (FR-003)' },

  // ---- ticket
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
