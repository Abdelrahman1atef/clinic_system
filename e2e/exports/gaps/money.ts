import type { Gap } from '../known-gaps';


/** Gaps of the money documents. */
export const gaps: Gap[] = [
  // #511: every Arabic document whose text layer transposes the words it promises. Named one by one rather than
  // wildcarded, because four Arabic documents (the cash and collections slips) round-trip cleanly and a wildcard
  // would have marked them expected-to-fail and then failed on "expected to fail but passed".
  { id: 'business-report-patients', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'business-report-revenue', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'credit-note', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'invoice', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'invoice-einvoice', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'invoice-long', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'platform-invoice', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'receipt', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'statement', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'statement-summary', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  { id: 'ticket', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },
  // ---- invoice

  // ---- clinic e-invoice

  // ---- receipt (reprint)

  // ---- credit note

  // #463: the statement's table runs past one page and the continuation pages carry no column headers. Closed by the
  // statement batch of the rollout (docs/design/pdf-rollout-plan.md, Batch E), which repeats the header on page 2.
  { id: 'statement', lang: 'en', check: 'continued', tranche: 'rollout Batch E (statement)', reason: "page 2 and page 3 of the statement continue Table 1 from the top of the sheet (y 800.5) with no column header above the rows; the only header cells on those pages are the next provider's table at y 381.3. #463's own finding, now asserted by the `continued` check" },
  { id: 'statement', lang: 'ar', check: 'continued', tranche: 'rollout Batch E (statement)', reason: "page 2 and page 3 of the statement continue Table 1 from the top of the sheet (y 800.5) with no column header above the rows; the only header cells on those pages are the next provider's table at y 381.3. #463's own finding, now asserted by the `continued` check" },
  // ---- statements

  // ---- cash summary

  // ---- slips

  // ---- ticket

  // ---- platform invoice

  // ---- business reports

  // ---- Arabic text engine (tranche 3b, Amendment A8): letters the PDF draws but gives no text (or the wrong text), so the page cannot be copied, searched or read back
];
