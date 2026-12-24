# The print standard rollout — batches

`docs/design/pdf-print-standard.md` says what every document should look like and lists what each one violates. This
page says **how the violations get fixed**: one branch and one pull request per batch, grouped by report area, smallest
risk first. Each batch changes layout only — never a word, a figure or the order of a document.

The rules from the standard hold in every batch: no document tunes a number by hand (if it needs a value the standard
does not carry, that is a gap in the standard and it is fixed there first); nothing is relaxed to make a change fit; a
snapshot changes only where the document genuinely looks different and the pull request names which ones and why, with
no blanket `--update-snapshots`; and every page is the size its document asks for.

## Already in flight (not in the batches below)

| Change | Files | State |
| --- | --- | --- |
| keep-together: a table's totals row travels with the row above it, the invoice's totals section travels with its QR block | `ReportDocument.tsx`, `InvoiceReport.tsx`, the standard | patch cut, waiting on its pull request |
| RTL key-value value alignment: in Arabic the value is right-aligned in its column, so it sits beside its label | `ReportDocument.tsx`, the standard | patch cut, waiting on its pull request (#577) |
| perio report: summary, staging and recall as one keep-together block | `PerioReport.tsx` | fixed in #458 |

## The batches

### Batch A — the checks land first (no layout change)

* **Documents:** none change. The harness gains the repeated-header check (#463) and the period-line needle.
* **What changes:** `e2e/exports/lib/checks.ts` and the specs only. A continued table must carry its column headers on
  page 2, asserted from the coordinates the file already carries.
* **Why first:** it is the only change in the rollout that cannot move a page, and every batch after it needs it to prove
  the header survived a break.
* **Reviewer looks at:** the four long tables it is expected to fail today (`statement`, `collections-slip`,
  `detailed-report`, `perio-report`), and that a document with a single-page table passes.

### Batch B — the key-value block has one shape in both languages

* **Documents:** every document that prints a key-value block — the whole report shell, and the prescription on A5.
* **What changes:** the wide/narrow classification of a block is decided once for the document, not recomputed per
  language from that language's string lengths. Measured on the current build, the prescription's prescriber block is a
  full-width block with a 32 % label column in English (label at x 24.0, value at x 142.9 on a 371.5 pt content width)
  and a 48 % / 52 % block in Arabic (value at x 24.0, label ending at x 395.5), because the English value is 31
  characters and the Arabic one 24 and the rule's threshold is 30. The two languages do not print the same document.
* **Reviewer looks at:** renders of the prescription, the business report and the statement in both languages, and a
  count in the pull request of how many of the 64 harness files move and how many do not.

### Batch C — the visit-document shell takes the standard's scale

* **Documents:** medical report, review notice, detailed report, prescription.
* **What changes:** body 9.5 at the standard's leading instead of 10 at 1.5, one rule under the letterhead instead of
  two, the section gap at 14 pt — all from `PRINT`, nothing new.
* **Risk:** the highest of the rollout: four documents, every line moves, and the detailed report and the prescription
  are multi-page.
* **Reviewer looks at:** page counts before and after for all four in both languages, and the prescription's A5 page 1
  and 2 in full.

### Batch D — the prescription's A5 page

* **Documents:** prescription (A5).
* **What changes:** the details block becomes one bounded block, the prescriber and signature boxes align to the page
  grid, the QR keeps its own column. The signed-page keep-together is untouched (see the standard's accepted
  consequence: 182 pt free above the foot, a 294 pt block).
* **Reviewer looks at:** the one-medicine prescription in both languages (must stay one page) and the long one (must not
  gain a page).

### Batch E — the statement

* **Documents:** statement (4 pages today).
* **What changes:** the money columns get their own width (`flex 1.4`), the sub-lines 7.5 pt, the cell padding 1 pt for
  a 9-column table, then the column header repeats on page 2 (Batch A's check proves it).
* **Reviewer looks at:** every page of the statement in both languages, the sub-lines under their own columns, and the
  page count.

### Batch F — the two slips

* **Documents:** collections slip, cash-count slip.
* **What changes:** the signature blanks become part of their row's value column instead of a string at the page's far
  edge; the hand-over slip that ran to two pages for one signature block comes back to one.
* **Reviewer looks at:** the signature rows in both languages, and the page count.

### Batch G — the platform invoice and the business reports

* **Documents:** platform invoice, business report (revenue), business report (patients), chart report.
* **What changes:** what Batch 1's keep-together does not already cover: the business report's table column header that
  crosses into its neighbour, and the same section and totals treatment the invoice reference has.
* **Reviewer looks at:** page 2 of each (nothing orphaned), and the header row of every table.

### Batch H — the ticket

* **Documents:** collection ticket, no-charge ticket.
* **What changes:** `PRINT`'s names for its own scale (8.5 body, 7 footer) and the 1.5 pt row gap. No geometry change:
  the roll is the one document that already follows its own standard.
* **Reviewer looks at:** that nothing moves on the roll, which is the point of the batch.

## Order and dependencies

`A → B → C → D → E → F → G → H`. A is the check; B is shared by every document, so it lands before the per-document
batches or each of them would be measured against a shape that then moves. E depends on A for its repeated header. G
depends on the keep-together patch that is already cut.

## What every pull request carries

1. The documents it covers and what changed in each, in one paragraph a reviewer can check against the renders.
2. Before and after renders, both languages, for the pages that moved — not only page 1.
3. Page counts and page sizes before and after, per document and language.
4. The snapshots it updates, named one by one, each with the reason the document looks different.
5. Any place the standard did not carry the value the document needed, with the standard's change in the same PR.
