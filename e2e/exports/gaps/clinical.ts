import type { Gap } from '../known-gaps';

/**
 * Gaps of the clinical documents (chart, perio, stability, visit summary, skin summary, photo consent).
 *
 * Empty, and it stays empty while the group passes: the checks that were once left out of this file on purpose -
 * skin-summary [ar] letterhead and columns, photo-consent [ar] fields, letterhead and digits, which failed because pdf.js
 * could not read the glyphs the Cairo subsets drew - pass on the 2026-12-23 run (#473). That was a reader limit that has
 * since gone, not a promise the product kept; if one of them fails again it belongs here with its reason, not in a comment.
 */
const LETTERHEAD = 'the page shell prints no letterhead: the report never passes `organization` to ReportDocument, so the clinic is not named on page 1 (FR-001 letterhead and own date)';
const TITLES_LEFT = 'in Arabic the title, the notation line and every section heading are set against the left margin while the patient line sits at the right (ReportDocument has no right alignment for its Text blocks)';
const WESTERN = 'Arabic document with Western digits (counts, values, percentages; tooth codes are identifiers and stay Western by FR-003): one digit system per document (FR-003)';

export const gaps: Gap[] = [
  // #511: every Arabic document whose text layer transposes the words it promises. Named one by one rather than
  // wildcarded, because four Arabic documents (the cash and collections slips) round-trip cleanly and a wildcard
  // would have marked them expected-to-fail and then failed on "expected to fail but passed".
  { id: 'chart-report', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'perio-report', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'photo-consent', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'plan-fixed', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'plan-per-session', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'skin-summary', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'stability-report', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'visit-summary', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  {
    id: 'photo-consent',
    lang: 'ar',
    check: 'margins',
    tranche: 'unassigned (#483)',
    reason:
      'the Arabic photo consent has one paragraph whose last line ends 1.9 pt past the 30 pt right margin (rightmost line 567.2 pt on a 595.3 pt page). Measured twice, independently: pdf.js gives x+w = 567.2 and the poppler `pdftotext -bbox` gives xMax = 567.15, so it is the page and not the reader. A line-breaking overflow, not a print risk - 28 pt of margin remain - but it is outside the margin the print standard names, and #483 is the check that now says so',
  },
  // ---- chart-report

  // ---- perio-report

  // ---- stability-report

  // ---- visit-summary

  // ---- skin-summary

  // ---- photo-consent

  // ---- Arabic text engine (tranche 3b, Amendment A8): glyphs with no text mapping, dropped letters and dropped spaces

  // ---- numbers of the clinical documents (FR-003): counts, sizes, vitals and ages are printed as the data holds them (Western) next to the Arabic-Indic date of the footer; each field opts in to local digits in tranche 4, tooth codes and other identifiers stay Western
];
