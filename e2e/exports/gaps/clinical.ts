import type { Gap } from '../known-gaps';

/**
 * Gaps of the clinical documents (chart, perio, stability, visit summary, skin summary, photo consent), found by the first run of the clinical group (2026-11-06).
 * Not listed on purpose: skin-summary [ar] letterhead + columns and photo-consent [ar] fields + letterhead + digits. Those fail because pdf.js cannot read the glyphs the Cairo
 * subsets of these PDFs draw (see the report of the clinical group: harness false positives for the first four, a glyph defect of the product behind the last), so they stay red
 * until the harness reads Arabic reliably.
 */
const LETTERHEAD = 'the page shell prints no letterhead: the report never passes `organization` to ReportDocument, so the clinic is not named on page 1 (FR-001 letterhead and own date)';
const TITLES_LEFT = 'in Arabic the title, the notation line and every section heading are set against the left margin while the patient line sits at the right (ReportDocument has no right alignment for its Text blocks)';
const WESTERN = 'Arabic document with Western digits (counts, values, percentages; tooth codes are identifiers and stay Western by FR-003): one digit system per document (FR-003)';

export const gaps: Gap[] = [
  // ---- chart-report
  { id: 'chart-report', lang: 'en', check: 'letterhead', tranche: 4, reason: LETTERHEAD },
  { id: 'chart-report', lang: 'ar', check: 'letterhead', tranche: 4, reason: LETTERHEAD },
  { id: 'chart-report', lang: 'en', check: 'columns', tranche: 4, reason: 'the chart report prints counts of teeth per condition and per kind of work, not a per-tooth table of conditions, existing and planned work (FR-020)' },
  { id: 'chart-report', lang: 'ar', check: 'columns', tranche: 4, reason: 'the chart report prints counts of teeth per condition and per kind of work, not a per-tooth table of conditions, existing and planned work (FR-020)' },

  // ---- perio-report
  { id: 'perio-report', lang: 'en', check: 'letterhead', tranche: 4, reason: LETTERHEAD },
  { id: 'perio-report', lang: 'ar', check: 'letterhead', tranche: 4, reason: LETTERHEAD },
  {
    id: 'perio-report', lang: 'en', check: 'fields', tranche: 4,
    reason: 'no exam date on the report; the mean probing depth and attachment loss carry no unit (3.2, not 3.2 mm); the next recall date is raw ISO (FR-021, FR-004)',
  },
  {
    id: 'perio-report', lang: 'ar', check: 'fields', tranche: 4,
    reason: 'no exam date; the recall date is raw ISO (FR-021, FR-004). pdf.js also misreads some Arabic words of the file (ه, ح, لا), which adds noise to the list but does not change the verdict',
  },
  { id: 'perio-report', lang: 'en', check: 'columns', tranche: 4, reason: 'the readings are one count of sites per tooth ("2 | 6"), not a table of probing depths and attachment levels with units (FR-021)' },
  { id: 'perio-report', lang: 'ar', check: 'columns', tranche: 4, reason: 'the readings are one count of sites per tooth ("2 | 6"), not a table of probing depths and attachment levels with units (FR-021)' },
  { id: 'perio-report', lang: 'en', check: 'dates', tranche: 4, reason: 'the next recall date prints as raw ISO "2027-02-05" (recallLines passes assessment.next_recall_date as stored)' },
  { id: 'perio-report', lang: 'ar', check: 'dates', tranche: 4, reason: 'the next recall date prints as raw ISO "2027-02-05" (recallLines passes assessment.next_recall_date as stored)' },

  // ---- stability-report
  { id: 'stability-report', lang: 'en', check: 'letterhead', tranche: 4, reason: LETTERHEAD },
  { id: 'stability-report', lang: 'ar', check: 'letterhead', tranche: 4, reason: LETTERHEAD },
  { id: 'stability-report', lang: 'en', check: 'fields', tranche: 4, reason: 'no exam date (the stability report prints no date at all: FR-023, FR-001 own date)' },
  {
    id: 'stability-report', lang: 'ar', check: 'fields', tranche: 4,
    reason: 'no exam date (FR-023, FR-001 own date); pdf.js also misreads the title and some staging words of the file, which adds noise but does not change the verdict',
  },

  // ---- visit-summary
  { id: 'visit-summary', lang: 'en', check: 'letterhead', tranche: 4, reason: LETTERHEAD },
  { id: 'visit-summary', lang: 'ar', check: 'letterhead', tranche: 4, reason: LETTERHEAD },
  {
    id: 'visit-summary', lang: 'en', check: 'fields', tranche: 4,
    reason: 'no visit date and no doctor on the report; the follow-up date is not a long date; the prices print as the stored string "250.00" without the currency (FR-022)',
  },
  {
    id: 'visit-summary', lang: 'ar', check: 'fields', tranche: 4,
    reason: 'the Arabic report prints the diagnoses by `name` (English: "Deep caries") instead of `name_ar`; no visit date, no doctor, prices without currency (FR-022); the Arabic complaint is also run together ("ألمفي" - the space before "في" is not drawn)',
  },
  { id: 'visit-summary', lang: 'ar', check: 'direction', tranche: 4, reason: TITLES_LEFT + '; the complaint paragraph is left-aligned too' },
  { id: 'visit-summary', lang: 'en', check: 'dates', tranche: 4, reason: 'the follow-up date prints as raw ISO "2026-11-19" (followUp.follow_up_date as stored)' },
  { id: 'visit-summary', lang: 'ar', check: 'dates', tranche: 4, reason: 'the follow-up date prints as raw ISO "2026-11-19" (followUp.follow_up_date as stored)' },

  // ---- skin-summary
  { id: 'skin-summary', lang: 'en', check: 'fields', tranche: 4, reason: 'the biopsy line prints "2026-11-01" (raw ISO) instead of the long date "1 November 2026" (FR-004)' },
  {
    id: 'skin-summary', lang: 'ar', check: 'fields', tranche: 4,
    reason: 'the biopsy date is raw ISO instead of "١ نوفمبر ٢٠٢٦" (FR-004); pdf.js also misreads several Arabic words of the file (ال, ح, لا), which adds noise but does not change the verdict',
  },
  { id: 'skin-summary', lang: 'en', check: 'dates', tranche: 4, reason: 'observation, biopsy and result dates print as raw ISO ("2026-11-05", "2026-11-01")' },
  { id: 'skin-summary', lang: 'ar', check: 'dates', tranche: 4, reason: 'observation, biopsy and result dates print as raw ISO ("2026-11-05", "2026-11-01")' },

  // ---- photo-consent
  {
    id: 'photo-consent', lang: 'en', check: 'direction', tranche: 4,
    reason: 'the three hint lines ("Used by the clinic for my care only.") are lines with an empty label in a space-between row, so a short text is pushed against the right margin in English (and the left one in Arabic)',
  },
  { id: 'photo-consent', lang: 'ar', check: 'direction', tranche: 4, reason: TITLES_LEFT + '; the hint lines sit against the left margin' },

  // ---- Arabic text engine (tranche 3b, Amendment A8): glyphs with no text mapping, dropped letters and dropped spaces
  { id: 'stability-report', lang: 'ar', check: 'spaces', tranche: '3b', reason: 'the space before "في" is dropped on the page (react-pdf RTL run with Cairo): the Arabic text engine, Amendment A8' },
  { id: 'visit-summary', lang: 'ar', check: 'spaces', tranche: '3b', reason: 'the space before "في" is dropped on the page (react-pdf RTL run with Cairo): the Arabic text engine, Amendment A8' },
  { id: 'skin-summary', lang: 'ar', check: 'spaces', tranche: '3b', reason: 'the space before "في" is dropped on the page (react-pdf RTL run with Cairo): the Arabic text engine, Amendment A8' },
  { id: 'photo-consent', lang: 'ar', check: 'spaces', tranche: '3b', reason: 'the space before "في" is dropped on the page (react-pdf RTL run with Cairo): the Arabic text engine, Amendment A8' },

  // ---- numbers of the clinical documents (FR-003): counts, sizes, vitals and ages are printed as the data holds them (Western) next to the Arabic-Indic date of the footer; each field opts in to local digits in tranche 4, tooth codes and other identifiers stay Western
  { id: 'chart-report', lang: 'ar', check: 'digits', tranche: 4, reason: 'counts, measurements and ages print Western digits next to the Arabic-Indic date of the footer (FR-003); tooth codes and identifiers stay Western' },
  { id: 'perio-report', lang: 'ar', check: 'digits', tranche: 4, reason: 'counts, measurements and ages print Western digits next to the Arabic-Indic date of the footer (FR-003); tooth codes and identifiers stay Western' },
  { id: 'stability-report', lang: 'ar', check: 'digits', tranche: 4, reason: 'counts, measurements and ages print Western digits next to the Arabic-Indic date of the footer (FR-003); tooth codes and identifiers stay Western' },
  { id: 'visit-summary', lang: 'ar', check: 'digits', tranche: 4, reason: 'counts, measurements and ages print Western digits next to the Arabic-Indic date of the footer (FR-003); tooth codes and identifiers stay Western' },
  { id: 'skin-summary', lang: 'ar', check: 'digits', tranche: 4, reason: 'counts, measurements and ages print Western digits next to the Arabic-Indic date of the footer (FR-003); tooth codes and identifiers stay Western' },
];
