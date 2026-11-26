# Verification

- Red: the actual API interceptor returned `undefined` from the document wrappers and the Visits header had no statement button. The focused rerun passed after correcting both paths.
- The Render development invoice reported by the owner had refunded status, a full patient credit note, a recorded refund, and a zero patient balance. The read-only lookup returned no identifying data. The statement shows the original invoice, refund state, credit note and zero outstanding balance. Cancelled invoices remain excluded.
- Rendered A5 PDFs from the report code in Arabic and English. The three-medication samples fit one page with every drug and instruction. A fourteen-medication sample flowed across two pages with all medication lines intact. Reviewed the two one-page renders for readability and layout.
- Client focused gate passed 177 tests across 16 files. The four Vitest shards passed 889, 1,020, 1,156 and 842 tests respectively, with one existing skip. The text-suggestions test that saw an unready dialog passed when rerun separately, and the refreshed-invoice regression also passed. After correcting one statement translation key, the final locale and encounter statement rerun passed all 42 tests.
- The isolated server gate passed 47 tests, comprising 21 visit-document tests, 13 patient-statement tests, five payment-ticket tests, and eight waiting-room and activity tests.
- The final client typecheck and lint passed. `npm run build:check` passed at 243.0 KB against the 267 KB budget, including the initial-content check. Planner review confirmed the approved scope and the later-invoice refresh regression before integration.
- Sick-leave issuance remains pending the country and counsel decision in MVP §29 VD4/VD8.
