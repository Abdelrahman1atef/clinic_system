# The print standard — every PDF the clinic prints

One standard, one set of numbers, for all 34 documents. A document picks a paper size and a few blocks; it does not
invent a margin, a font size, a gap or a rule of its own.

The numbers live in code as `PRINT` (`client/src/reports/printStandard.ts`), so this page and the print cannot drift apart.

## 1. What exists today

Three shells, not one. Two of them are the same design built twice; the third is a different medium.

| Shell | File | Documents | Shared code |
| --- | --- | --- | --- |
| **Report shell** | `reports/ReportDocument.tsx` | invoice, e-invoice, credit note, receipt, statement, cash summary, collections slip, cash-count slip, platform invoice, business report (revenue, patients), chart report, perio report, skin summary, stability report, visit summary, treatment plan, photo consent | one page, one header, one footer, `ReportSection`, `ReportTable` |
| **Visit-document shell** | `reports/visitDocumentParts.tsx` | medical report, review notice, detailed report, prescription (A5) | one page, letterhead, title block, `InfoBox`, `Paragraphs`, `DataTable`, signature boxes |
| **80 mm roll** | `reports/TicketReport.tsx` | collection ticket, no-charge ticket | its own page and its own footer — a roll has no page size |

Everything else is shared: `fonts.ts` (Cairo), `RtlText.tsx` (the direction mechanism), `PageFooter.tsx` (one footer),
`digits.ts` (Arabic-Indic digits), `arabicText.ts` (the Arabic text fixes), `pdf.ts` (one build at a time).

So this is **one design, applied badly in one place**, not several designs: the report shell drew a label and its value
against opposite page edges (`justifyContent: 'space-between'` across the full width), while the visit-document shell
already used a bounded label column. The ticket is genuinely separate and keeps its own scale.

### What each document is for

| Document | Who reads it | Why it is printed |
| --- | --- | --- |
| Invoice / e-invoice | the patient, an insurer, the tax authority | what was billed, what was paid, what is owed; an e-invoice also carries the QR and the VAT breakdown |
| Credit note | the patient, the tax authority | what was cancelled and why |
| Receipt | the patient | one payment and the balance after it |
| Statement | the patient, the clinic | every invoice, payment and credit note in a period |
| Cash summary | the clinic's owner | the day's money by method and by user |
| Collections slip / cash-count slip | the cashier and the person receiving the money | what changed hands, with two signatures |
| Collection ticket | the patient | one payment on an 80 mm roll |
| Platform invoice | the clinic (as a customer) | what the clinic pays the platform |
| Business report | the owner | revenue or patients over a period |
| Chart / perio / skin / stability / visit summary | the clinician, the patient's file | clinical findings |
| Treatment plan | the patient | what is planned, in how many visits, at what price |
| Photo consent | the patient, the clinic's record | what the patient agreed to |
| Medical report / review notice | an employer, an insurer | the clinical wording, in both languages |
| Detailed report | an insurer | the whole visit |
| Prescription | a pharmacist | the drugs, the doses, the prescriber |

## 2. The standard

### Paper and margins

| Paper | Size | Margins | Used by |
| --- | --- | --- | --- |
| A4 | 210 × 297 mm (595 × 842 pt) | 30 pt (10.6 mm) on all sides, 52 pt at the foot | everything except the two below |
| A5 | 148 × 210 mm (420 × 595 pt) | 24 pt | prescription, when the clinic prints A5 |
| Roll | 80 mm (227 pt wide), height follows the content | 8 pt | collection ticket, no-charge ticket |

The foot keeps `22 pt` clear under the last block for the footer. A document never prints inside the margin and never
spills into the footer's strip.

### Type scale (Cairo, points)

| Role | Size | Leading | Weight |
| --- | --- | --- | --- |
| Document title | 15 | 1.25 | 700 |
| Section heading | 10.5 | 1.25 | 700 |
| Clinic name (letterhead) | 12.5 | 1.25 | 700 |
| Body, label, value | 9.5 | see below | 400 label / 500 value |
| Table cell | 9 | see below | 400 |
| Table header | 8.5 | 1.4 | 600 |
| Secondary (patient line, tax number, notes, footer) | 8.5 | 1.4 | 400 |
| Wide table (8 columns or more) | 8 | 1.4 | 400 |

The **80 mm roll** is the one document with a scale of its own: `PRINT.roll` names `body 8.5`, `footer 7`, `margin 8` and a
`rowGap` of 1.5 pt, the same row padding an A4 row uses. It is smaller because a 227 pt-wide roll is read close up; the
point of naming it here is that the ticket draws from the same file as everything else, so the two scales cannot drift
apart without the change showing up in one place.

**The roll's height estimate is derived, never tuned.** `rollHeight` in `TicketReport.tsx` counts a printed row as
`PRINT.roll.body x 1.875 + 2 x PRINT.roll.rowGap`: 1.875 is Cairo's natural line box, which is what a line is when no
`lineHeight` is set, and the row's padding comes from the same place the row draws it from. A row used to be counted at
17.5 pt while it drew at 18.9, so every row was 1.4 pt short and only `SLACK` stood between a long ticket and its page
edge - a defect nothing could see on a short ticket. If a height in that function ever needs a new number, it is derived
from the standard or measured on a rendered ticket and named here; a literal put back is the drift returning.

**The roll has no slack factor and no flat extra.** `SLACK` 1.02 and `EXTRA` 12 were what kept the foot clear while the row
height was 1.4 pt short, so once the row is derived they were allowance for a drift that no longer exists and they are
gone: the page height is the estimate. What clearance a ticket has is the conservatism of the constants that remain
(`NAME_ROW`, `SEPARATOR`, `HEADING`, `QR_BLOCK`, `MIN_HEIGHT`), each measured on a rendered ticket: on the fullest ticket
the block set can produce - every optional row, the longest names, both languages - that is 34 pt of paper under the foot,
enough that a line the wrapping estimate misses by one still leaves the foot clear. Measured after the trim: fullest
ticket 855 pt in English and 839 pt in Arabic, both with 34 pt clear; the fixture ticket 747 pt with 34 pt clear.

**A condition on `ROW`: it is not a row height.** The letterhead lines, the title rows and the foot allowance are counted with
`ROW` as well as the printed rows, so deriving the printed row from what is drawn and applying the same number to the other
three over-counts them. That is deliberate to leave: the over-count is part of the 34 pt a ticket has, and taking it out would
mean measuring three more things to buy back paper nobody has asked for. It stops being deliberate the moment something adds
letterhead lines, title rows or a sixth block - at that point those counts are measured on a rendered ticket the way the row
was, in that same change, and this paragraph is rewritten to say what they are. Until then, a ticket whose sheet runs longer
than its ink is the over-count working, not a fault.

**Leading.** react-pdf multiplies `lineHeight` by the font size when the style sets a `fontSize`, and by the font's own
line box when the size is inherited. Cairo's line box is 1.875 em, which is why every document printed a line almost
twice its size and a three-line invoice filled 72 % of a sheet. The two forms are named in `PRINT.leading`:
`body: 0.75` and `table: 0.72` for a style that inherits its size, `heading: 1.25` and `small: 1.4` for a style that sets
one. A style that sets a size and uses `0.75` collapses its line and prints text on top of itself — this is the one
mistake to avoid.

Never put `lineHeight` on the `Page` style: react-pdf then draws nothing at all for the absolutely positioned, `fixed`
page footer.

### Spacing scale

`2 · 4 · 6 · 8 · 14 · 18 pt` — nothing else.

| Gap | Value |
| --- | --- |
| Between two rows of a block | 1.5 pt above and below the row |
| Section heading to its first row | 4 pt |
| Between two sections | 14 pt |
| Under the letterhead block | 18 pt |
| Under the document title | 2 pt |
| Table header to the first row | 0 (a 0.75 pt rule separates them) |
| Between two table rows | 1 pt above and below, with a 0.4 pt hairline |

### The header

1. **Letterhead** — the clinic's name (the Arabic one in an Arabic document) at the reading start, the tax number under
   it in the secondary size, the logo 34 × 34 pt to its side. Billing documents only; a clinical document names the clinic
   in the visit-document title block instead.
2. **Document title** — the type name and the number on one line, at the reading start: `فاتورة INV-2026-00042`.
3. **Patient line** — name, an em dash, the file number, in the secondary size. Then the notation or the document's own
   meta lines.
4. A 0.5 pt rule closes the header, 6 pt under the last line.

### The footer

One centred line, 8.5 pt, 14 pt above the paper's foot edge, inside the margins: clinic · printed on (long date and the
reader's time) · printed by · page x of y. Digits follow the document's language. The 80 mm ticket has a one-line footer
without a page count.

### A key-value block (the rows of a section)

This is the rule that fixes the gutter.

* A block is **narrow** (`40 %` of the content width) when its labels are ≤ 18 characters and its values ≤ 30. It sits at
  the reading start: right in Arabic, left in English. Inside it the label sits at the block's start, the value in a
  `52 %` column at the block's end, so a column of figures lines up on one edge.
* A block is **full width** when any label is longer than 18 characters or any value longer than 30 (an address, a
  reason, a consent sentence, a dose). Then the label takes a `32 %` column and the value fills the rest beside it. A
  value never wraps into a two-word column.
* A **totals** block (`variant="totals"`) sits at the reading *end* — under the figure columns of the table above it —
  with a 0.75 pt rule over it and its last row in bold.
* A row whose label is empty is a paragraph and always keeps the full width.
* A **blank** in a row - a signature line, a name line, a hand-over line - is a rule the width of the value column, not a
  run of characters. `ReportLine` carries `rule: true` and no text, and `ReportSection` draws the rule at the column's own
  width: in a narrow block the `52 %` value column, in a full-width block the rest of the row. A string of underscores is
  as long as its character count, which has nothing to do with the column it sits in, so it stops short of the column's
  end in one language and overruns it in the other, and the same slip then draws two different form fields. A rule row
  takes no text, so it does not decide the block's shape.

In Arabic the block's container stays left-to-right and the rows are `row-reverse`: react-pdf ignores `space-between`
under `direction: rtl` and draws a label and its value as one run with the value at the far edge of the sheet.

* A block has **one shape in both languages**. The wide/narrow test above counts characters, and characters belong to the
  language, so a bilingual document can print the same block wide in one language and narrow in the other. Measured on
  the current build (A5 prescription, content width 371.5 pt), the prescriber block is wide in English - a `32 %` label
  column, label at x 24.0, value at x 142.9 - and narrow in Arabic - a `48 %` label column, value at x 24.0 with its
  label ending at x 395.5 - because its English value is 31 characters and its Arabic value 24, and the threshold is 30.
  The document decides the shape, not the language: where the two languages would classify a block differently, the
  longer one wins and the section is given that shape explicitly. A reader comparing the two languages is comparing one
  document, and it has to be the same document.

**A gap this standard carries knowingly.** A fixed share of the content width is not right for a block whose labels are short
and whose values are long: measured on the visit documents, the widest label is 63 pt while the label column at 32 % of A4 is
171 pt, so two thirds of it is dead space - a smaller version of the complaint this work exists to answer. The column should
be sized to the longest label in its block plus a gutter, with a cap so a long label cannot eat the value column. That is its
own change after the rollout, not a part of it: 32 % is what the documents use until then.

### Tables

* The first column is the row's label and takes twice the width of a figure column (`flex: 2`), or `flex: 3` when it holds
  a description.
* A **figure column** (every non-empty cell is a number, an amount or a dash) is right-aligned in both languages: the
  digits of a number run left to right, so their units place is their right edge, and an Arabic amount carries its
  currency token to the left of the digits. A **text column** starts at the reading edge.
* Column headers keep the reading-start alignment (they do not follow the figure column's right alignment).
* A money column must be wide enough for its own longest value at the table's size; a column narrower than its text
  pushes the amount into the neighbour's rule. `InvoiceReport` sizes its columns at `1.5–1.7` flex per figure column for
  this reason.
* In Arabic the column order is reversed (the first column is on the right); the header row is reversed once, never twice.
* 8 columns or more print at 8 pt. Cell padding is 2 pt horizontally, 1 pt vertically.

### The totals block

A totals block is the label-and-value panel that closes a document's figures. It is sized to its own content, not to a share
of the sheet: the label column is the measured width of the longest label plus one small gap, so each value sits directly
beside its label, and the value column is the measured width of the longest value at the weight it prints in. Both are
measured with the font that prints them (`textWidth`), not counted in characters - a count is a different width in Arabic
and in English for the same number of glyphs, and a share wide enough for a long Arabic label puts the number half a page
away from it.

The block carries **no rule between its rows**, and **one rule above the final total**, which is the only row in bold. A
rule at the top of the block instead draws the eye to the first row rather than to the total. The value column ends on the
block's reading margin, which is the margin the table above ends on, so the amounts stay on the money column instead of
drifting toward the middle of the sheet.

### The foot of the last page

Every document ends with an **anchor block**, pinned to the foot of its last page:

* The page is a column: the content flows from the top, a spacer takes whatever room is left, and the anchor sits under
  it. A short document is therefore never stretched - the white space between the content and the anchor is the slack,
  and the anchor closes the page instead of leaving it open. Below the anchor there is only the footer.
* The anchor holds real content of the document, never filler: the seller's legal identity (the name it prints under and
  its tax registration), the e-invoice QR, a signature line where the document type warrants one.
* On a multi-page document the anchor appears once, at the end; the running footer carries page x of y on every page.
* Marketing, repeated legal paragraphs and terms the product does not hold are never printed to fill the space. If a
  field does not exist on the document, it stays out.

What exists today, per document, is the whole of what may go in the anchor: `ReportOrganizationHeader` carries the name,
the Arabic name, the tax number and the logo - and nothing else. There is no address, no phone, no bank account and no
payment instruction anywhere in the print data, and an invoice carries no signature. The invoice's anchor therefore
prints the clinic's name and tax registration, and on an e-invoice the QR; a receipt, a hand-over slip and the visit
documents keep their signature blocks where they already are, at the end of their own content.

### Long and short documents

* A short document keeps its sheet: the blocks end where the content ends and the anchor closes the foot of the page.
  Rows are never stretched to fill a page, and a document never adds a filler block.
* A long table breaks between rows (`wrap={false}` on every row), never inside a row, and never leaves a last page with
  four lines or fewer: a section that would land alone moves to the next page as a whole.
* A continued table repeats its column header (`ReportTable`'s `repeatHead`, drawn as a `fixed` row the way the statement's
  and the invoice's line tables do it). The fragment on the next page is then a table with its columns named, not a column
  of figures with nothing over them. It is proved in **both** languages: the two languages paginate differently, and the
  Arabic revenue report handed the last two rows of its by-service table to page 2 while English kept the same rows on
  page 1, so a document that is right in one language is not evidence about the other. In place for the statement (#463)
  and the business reports; `collections-slip`, `detailed-report` and `perio-report` are still to do (checklist 6).

### The paper size is fixed

Every page is the size its document asks for: A4, or A5 for the prescription. A page's height never depends on how much
content a document happens to carry, so a short document prints on a full sheet with the foot where the foot belongs.
Nothing in the report layer computes a page height.

What the layer does compute is where the foot goes:

* The foot of a document that fills its paper sits at the foot of its **last** page only, never repeated on page 1. The
  room left on that page is measured from a first build (`client/src/reports/pdf.ts`, `client/src/reports/paperFit.ts`)
  and the document is built again with a spacer of exactly that height. If the page count changes, the unpinned build is
  the one returned.
* A one-page document has no continuation page to close: its foot sits directly under its last block.

Anything that reads page dimensions can rely on the paper: `e2e/exports/lib/checks.ts` requires the exact A4 or A5 page,
on every page, for every document. That check is not to be widened for a layout choice.

### A signed prescription carries its signature with its last medicine

Accepted, not a defect. `PrescriptionReport` keeps the last medicine, the notes, the prescriber, and the signature, stamp
and QR row in one `wrap={false}` block, so a page can end with white space above its foot rather than print a signature
block on a page with no medicine on it. Measured on the long prescription (A5, content ends at 549 pt): page 1 ends at
y 367 with 182 pt free, and the kept-together block is 294 pt, so it moves whole. The white space is the price of the
rule; the fix, if anyone ever wants one, belongs in that document and never in `PRINT`.

### A table's totals row travels with the row above it

The totals row of a table is one block with the data row above it, and the invoice's totals section is one block with its
QR. A page break between them put a totals row at the top of page 2 with nothing above it - seen on the Arabic business
report's acquisition table - so the break now falls before the pair instead of between them. The price is white space at
the foot of the previous page, which is the same trade the foot rule already makes.
### Arabic rules that the standard depends on

1. Direction is a property of the page and of each paragraph, never of a row's `justifyContent`.
2. A value with no Arabic letter (a date, an amount, a code, a time) keeps its own left-to-right order inside an Arabic
   line; a value with Arabic letters follows the page.
3. One digit system per document: Arabic-Indic in Arabic, Western in English. Identifiers (invoice number, file number,
   tooth code) stay Western in both.
4. A date prints long and localised, never as ISO text.
5. Currency: the amount and its currency token are one string, right-aligned; a negative amount keeps its minus beside
   the digits.
6. Arabic letter forms are the font's job (`fonts.ts`), not the layout's.

## 3. What the documents violate today

Measured on the export harness's own builds (2026-12-22), Arabic and English.

| Document | Violations |
| --- | --- |
| invoice | totals block spanned the page (label at one edge, value at the other); 7 money columns at 10 pt overflowed into their neighbours; no rule over the totals; the last row was not emphasised |
| e-invoice | same totals defect; 8 columns at 10 pt; the seller block wrapped into a two-word column |
| credit note | same totals defect; the number row merged with its label |
| receipt | the amount and the balance sat at opposite page edges |
| statement | 9 columns at 8 pt with no padding, headers colliding, the money columns too narrow for their own values, the payment sub-lines running under the wrong columns; 4 pages |
| cash summary / collections slip / cash-count slip | the signature blanks (`______`) sat at the page's far edge from their labels; a hand-over slip ran to 2 pages for one signature block |
| platform invoice | the QR block alone on page 2 |
| business report | the totals row of the acquisition table alone on page 2; a table column header pushed across its neighbour |
| ticket | a different scale from the rest (8.5 pt body, 7 pt footer) but internally consistent — it is the one document that already followed its own standard |
| medical report / review notice / detailed report | a 38 % label column where this standard says 32 %, 10 pt body with 1.5 leading, two rules under the letterhead, no shared section spacing |
| prescription | A5, and the details block spread across the column |
| every document with a key-value block | the block's shape is still classified per language by default, because the test counts characters; a document that prints in both languages has to decide the shape for the document and pass it (`blockIsWide`), and the prescription is the only one that does. Every other document with a key-value block is a candidate until its two languages are compared, and the comparison is what closes this row |
| treatment plan / photo consent / chart / perio / skin / stability / visit summary | the same section and totals defects through the shared shell |

## 4. The invoice as the reference

Applied to `InvoiceReport` (see the diff): bounded details block at the reading start, a line table with real column
widths and right-aligned figures, a totals block with a rule at the reading end and the balance in bold. Nothing in the
wording, the figures or the order of the document changed.

## 5. Rollout checklist

Each item is a separate change; none of them changes a word, a figure or a document's order. The batches they ship in,
their order, and what each pull request has to carry are in `docs/design/pdf-rollout-plan.md`.

1. **Visit-document shell** (`visitDocumentParts.tsx`): take the type scale and the spacing from `PRINT` (body 9.5,
   paragraphs 1.4 leading, section gap 14). The letterhead keeps **two** rules and they are not a defect: one closes the
   letterhead, one closes the centred title band. Remove the upper one and the title hangs off the address block; remove
   the lower one and the title merges into the patient block. The "one rule" in the header section above was written for a
   document without a centred title band; a document that has one carries both. *medical report, review notice, detailed
   report, prescription.*
2. **Prescription (A5)**: the details block becomes one bounded block; the prescriber and signature boxes align to the
   same grid as the page; the QR keeps its own column.
3. **Statement**: give the money columns their own width (`flex 1.4`), the sub-lines 7.5 pt, and drop the cell padding to
   1 pt for a 9-column table. Then repeat the column header on page 2.
4. **Collections slip and cash-count slip**: a signature blank is a rule the width of its value column, drawn by
   `ReportSection` (`rule: true` on a `ReportLine`), not a string of underscores. The blanks were already inside their row's
   value column after the block work (#581, #583) - what was left was a line that stopped short of the column it belongs to,
   at a length nothing in the standard could name. *collections slip, cash-count slip.*
5. **Platform invoice and business reports**: the QR and the totals row keep their block together (`wrap={false}` around
   the block) so a page break cannot orphan them.
6. **Every document with a long table** (`statement`, `collections-slip`, `detailed-report`, `perio-report`): repeat the
   column header on continuation.
7. **Perio report**: fixed in #458 — the summary, the staging and the recall are one keep-together block, so the
   appointment no longer lands alone on page 2.
8. **Ticket**: the roll's scale is named in `PRINT.roll` (`margin 8`, `body 8.5`, `footer 7`, `rowGap 1.5`) and the ticket
   reads its margin, its text size, its footer size and its row padding from there instead of carrying its own copy. The values
   are the ticket's own - a 227 pt roll is read close up and the A4 scale crowds it - but they now come from the same file as
   every other document's, and a row gap of 1.5 pt matches an A4 row's.

## 6. How to check a change

The export harness builds every document in both languages with the real components and checks it:

```
cd e2e
npx playwright test -c exports/exports.config.ts          # all 34 documents x 2 languages
npx playwright test -c exports/exports.config.ts --update-snapshots   # approve the page images that changed
```

Then read the page images. A layout change that no one has looked at is not done.

**A tab in extracted text is not in the file.** Checked on 2026-12-23 against every document the harness builds (72 files):
`pdftotext` returns no tab character in any of them, with or without `-layout`, and the file's own text layer holds none.
On the business report's period line the harness's own reader rebuilds `Period 1 – 3 Oct 2026` with U+0020 around
U+2013, the spec's needle is the same string with the same characters, and the `fields` check passes; the three words sit
at x 188.3, 207.0 and 222.9 on one baseline. So a tab seen in extracted text belongs to the extraction that produced it,
and the first thing to do is re-extract with the harness's own reader before a needle is touched.
