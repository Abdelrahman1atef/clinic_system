import type { Gap } from '../known-gaps';

/** Gaps of the shared-primitives fixture: none expected. */
export const gaps: Gap[] = [
  // #511: every Arabic document whose text layer transposes the words it promises. Named one by one rather than
  // wildcarded, because four Arabic documents (the cash and collections slips) round-trip cleanly and a wildcard
  // would have marked them expected-to-fail and then failed on "expected to fail but passed".
  { id: 'shared-primitives', lang: 'ar', check: 'roundtrip', tranche: 'unassigned (#511)', reason: "the Arabic text layer reads back with letters the page does not draw: this document's promised words come back transposed from pdf.js and from poppler alike, which is what makes it the file and not the reader. The cause is the Cairo ToUnicode table in `client/src/reports/` - one table, 28 documents - fixed under #511. This line goes in that PR, and the block needle that reads the text-layer spelling flips back to the correct word in the same commit" },];
