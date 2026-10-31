# Feature Specification: Export quality — every PDF, Excel, CSV and file the system produces is complete, correct and right in Arabic and English

**Feature Branch**: `062-export-quality`

**Created**: 2026-10-31

**Status**: Draft (spec only). **Queued after the finish plan** (`docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md`
phases 0–6). Lane 2. The money documents touch billing display only — no rule changes. Merge when done and green (owner rule
2026-10-31).

**Input**: Owner, 2026-10-31: "i want stande alone spec for any feature of export the file to pdf or excle any source out but is file
i check it some time but i found some bugs and missing data make this spec for todo of u to make after this all, also from the
thinge u need for check the rtl and ltr".

**Source**: a read-only inventory of master `67a00336` (34 exports, Appendix A). The planner re-checked three of its findings in code:
- `QrExportModal.tsx:24` uses a fixed QR version 4.
- `ExportMenu` sends no `parts`.
- `DentalChartSection` never passes `chartImage`.

## Scope and decisions (taken by the planner after research, per the owner's instruction)

- **In scope:**
  - every file or print the system produces in `client/`, `admin/` and `server/` (Appendix A);
  - the exports the product promises but does not have (FR-030 – FR-032);
  - an automated Arabic/English (RTL/LTR) check of every export (US6).
- **One document, one digit system.** In Arabic, every quantity, amount, date and time in a document uses the same digits as the
  screens (the existing `formatMoney` / date formatters, `ar-SA`). Identifiers keep Western digits in a left-to-right isolate:
  invoice and prescription numbers, file numbers, phone numbers, national IDs, codes, tooth codes in FDI/Universal, QR text.
  Today money is Arabic-Indic while dates and quantities are Western/ISO.
- **Dates and times.** Long localised dates, never raw ISO, on every printed document. Times follow the reader's 12/24-hour
  setting (`time_format`).
- **CSV vs Excel.**
  - **Human-facing tables** offer **Excel (.xlsx)** next to CSV. Typed cells mean no formula-guard artefacts; the sheet is
    right-to-left for Arabic and headers are in the reader's language.
  - **CSV** stays UTF-8 with BOM and CRLF, with the formula guard. Numbers and negative amounts are written as numbers, never as
    guarded strings. Phone numbers keep the guard's leading `'` (the guard is a security control; the Excel file is the clean
    alternative).
- **Printing.** No `window.print()` of the app page. Every "Print" prints the same PDF the user can save. A `@media print`
  stylesheet hides the app shell, as a fallback for any browser print.
- **Every PDF** carries a footer: page "x of y", clinic name, "printed on" date and time, and the printing user. It also carries
  the clinic letterhead and the document's own date (visit, exam, issue, "as of").
- **Overlaps with the finish plan.** These are built there and only verified here: FIN-05 (discounts on the invoice PDF,
  package A2); CLN-06 (teeth on the visit report and a labelled CSV tooth column, C2); C3-11 (CSV `;` guard, B3); F-004 (cohort
  export content, C3); CLN-11 (per-patient full record, phase 5); C4-20 (pseudonymised label, phase 5); the ZATCA QR on clinic
  invoices (phase 4 e-invoicing).

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Money documents are complete and match the screen (Priority: P1)

A receptionist prints an invoice, a receipt, a credit note, a patient statement, the daily cash summary or the collections
hand-over slip, in Arabic or English. Every figure on paper matches the screen. Nothing the screen shows is missing on paper.

**Why this priority**: patients and accountants rely on these papers, and some are tax documents.

**Independent Test**: for each document, build it from fixture data in both languages and compare the extracted text with the
screen's values (US6 harness).

**Acceptance Scenarios**:

1. **Given** an invoice with a line discount and an invoice discount, **When** it is printed, **Then** the PDF shows the line
   discounts, the invoice discount, the subtotal, the VAT (after allocation) and the total. These are exactly the screen's
   figures; any tooth on a line is shown in the clinic's notation.
2. **Given** a payment received yesterday and a later payment today, **When** yesterday's receipt is reprinted, **Then** the
   "balance after" is the balance right after that payment, not today's balance. The cashier's name is printed.
3. **Given** a credit note, **When** printed, **Then** it shows its own issue date and number, and the invoice it corrects.
4. **Given** a patient statement, **When** printed, **Then** it shows an "as of" date and states that it lists open invoices.
5. **Given** a receiver with an Arabic name, **When** the cash summary is printed in Arabic, **Then** the Arabic name is used.
6. **Given** a platform tax invoice in a currency other than SAR, **When** listed and printed, **Then** the currency is the
   invoice's own, and the English address uses the English comma.

---

### User Story 2 — Clinical documents carry the clinical content (Priority: P1)

A doctor prints the dental chart, the perio exam, the stability report, the visit summary, a prescription or the skin
summary. The paper holds the actual clinical record, dated and signed off with the clinic letterhead.

**Why this priority**: today the chart and perio PDFs lack the picture and the readings, and the visit summary uses English
diagnosis names in Arabic. That is missing clinical data on paper.

**Independent Test**: build each report from a fixture patient and assert the content (US6).

**Acceptance Scenarios**:

1. **Given** a chart with conditions and existing work, **When** the chart report is printed, **Then** it includes:
   - the chart picture (the existing `svgImage` pipeline);
   - a per-tooth table of conditions, existing and planned work, in the clinic's notation;
   - the findings;
   - the date and the letterhead.
2. **Given** a perio exam, **When** the perio report is printed, **Then** it includes:
   - the graph picture;
   - the readings table (PD, recession/GM, CAL, bleeding, plaque, mobility and furcation per tooth, with units);
   - the summary, the staging lines and the exam date;
   - the comparison with the previous exam when one exists.
3. **Given** a visit with Arabic diagnoses, **When** the visit summary is printed in Arabic, **Then** diagnoses use `name_ar`.
   Each line also shows its teeth, prices are formatted money, and the visit date and the doctor are shown.
4. **Given** the stability report, **When** generated, **Then** it can be printed, saved or saved to documents like the others,
   with its date.
5. **Given** a prescription printed in Arabic, **When** rendered, **Then** the ℞ mark renders (Cairo, or a fallback "Rx") and
   the report event is recorded before printing.
6. **Given** any of these reports, **When** "Print" is pressed, **Then** the PDF is printed (`printPdf`), never the app page.

---

### User Story 3 — Data exports contain all the data asked for (Priority: P2)

An Owner exports a patient's clinical record (JSON, CSV, FHIR, Excel), a cohort, report tables, a segment's patients, refused
import rows, or the whole clinic. Each file contains what its name promises, in a form Excel and other tools open correctly.

**Independent Test**: export from fixture data and parse each file (JSON schema, CSV parser, xlsx reader, FHIR validator).

**Acceptance Scenarios**:

1. **Given** the perio page, **When** the clinical export runs, **Then** the file contains the perio data (`parts=perio`); from
   the chart page it contains the chart. The file name carries the patient's file number, the part and the date.
2. **Given** a cohort export with kind *perio*, **When** run, **Then** the rows contain the perio data (F-004, built in C3;
   verified here).
3. **Given** an Excel export, **When** opened, **Then**:
   - headers are translated;
   - list values such as surfaces are joined text, not arrays;
   - every column of every row is present (not only the first row's keys);
   - the sheet is right-to-left in Arabic.
4. **Given** a CSV with negative amounts, **When** opened in Excel, **Then** the amounts are numbers, without a leading `'`.
5. **Given** the by-service report, **When** exported to CSV, **Then** it has the same subtotal row as the PDF.
6. **Given** the patients report, **When** printed, **Then** the "imported patients" table is included, as on screen and in the
   CSV.
7. **Given** a clinical export served as CSV, **When** downloaded, **Then** it is served as `text/csv; charset=utf-8`.

---

### User Story 4 — The QR export works for a real exam (Priority: P2)

A clinician shows a perio exam as a QR code for another system to scan.

**Acceptance Scenarios**:

1. **Given** an exam of 32 teeth, **When** the QR is generated, **Then** the QR version is chosen automatically. If the data
   exceeds one QR, it is split into numbered QR codes ("1 of 3"), and the scanner side's format is documented.
2. **Given** the QR test, **When** run, **Then** it uses a full 32-tooth payload (today's test uses 16 digits and cannot catch the
   overflow).

---

### User Story 5 — Downloads never fail silently and always have a clear name (Priority: P3)

**Acceptance Scenarios**:

1. **Given** any export button, **When** the request fails, **Then** a toast shows the error with its reference. Covered by the
   prescription print, the skin summary, the photo consent and the refused-rows download.
2. **Given** any download, **When** it starts, **Then** it goes through the one shared `saveBlob` helper. That helper revokes the
   object URL after the download has begun, never on the same tick and never on a detached link. Admin's four copies and
   `svgImage.downloadBlob` are replaced.
3. **Given** a download, **When** saved, **Then** the file name is meaningful and safe in both languages. For example
   `invoice-INV-2026-00042.pdf` or `chart-<file number>-2026-10-31.pdf`; never a UUID or a fixed `clinical-export.*`. The
   server's `filename*` is exposed through CORS (`exposedHeaders: Content-Disposition`).
4. **Given** an export that writes nothing to the report events today, **When** produced, **Then** it is recorded like the
   others: the photo consent form, the GLB model, and the prescription (recorded before printing).

---

### User Story 6 — Every export is checked in Arabic and English automatically (Priority: P2)

The team, and the owner on a walk, can see that every document reads correctly right-to-left in Arabic and left-to-right in
English, with correct shaping, order and digits.

**Independent Test**: one command runs the whole matrix and produces a report with page images.

**Acceptance Scenarios**:

1. **Given** the export matrix (Appendix A × {ar, en}), **When** the harness runs, **Then** for every PDF it:
   - renders the PDF in a real browser (Playwright; pdf.js to canvas);
   - extracts the text and asserts the required fields;
   - compares page 1 with an approved snapshot per language;
   - asserts the page direction and the column order.
   This replaces the jsdom-skipped `arabic-shaping.test.tsx` with a real-browser check of joined Arabic letters (Cairo
   ligatures).
2. **Given** an Arabic PDF, **When** checked, **Then**:
   - identifiers (invoice number, phone, file number, codes) appear in the right order inside LTR isolates (U+2066 … U+2069 in
     react-pdf text, since `<bdi>` is not available there);
   - money, dates and quantities use one digit system;
   - no word is cut or reversed.
3. **Given** `ReportDocument`, **When** checked, **Then** RTL is applied once. Either react-pdf `direction:'rtl'` or the manual
   `row-reverse`, not both (verify, then remove the duplicate).
4. **Given** every Excel file, **When** opened with an xlsx reader, **Then** the sheet's right-to-left flag matches the language
   and the headers are translated. **Given** every CSV, **Then** it starts with the UTF-8 BOM and parses back to the same values.
5. **Given** the harness report, **When** a document changes, **Then** the snapshot diff shows it, and a reviewer approves the new
   snapshot.

---

### Edge Cases

- Very long tables span several pages. The header row repeats on each page, and the footer's page numbers are correct.
- Missing data shows the clinic's "—" convention, never "undefined" or an empty cell that looks like zero.
- Three-decimal currencies print three decimals everywhere (045).
- An Arabic patient name with Latin characters, or an English document with an Arabic name: mixed text is isolated and does not
  reorder neighbouring numbers.
- A clinic without a logo or letterhead details prints a clean header, without placeholders.
- A cancelled prescription or a draft never prints as valid (watermark, existing rule).
- Dark theme never affects PDFs or prints (print is always light, 030).

## Requirements *(mandatory)*

### Functional Requirements

**Every PDF**
- **FR-001** A footer on every page: "page x of y", the clinic name, "printed on" date/time in the reader's language and time
  format, and the printing user.
- **FR-002** The letterhead (`buildOrganizationHeader`) and the document's own date on every PDF. That includes the chart,
  perio, stability and visit reports, which lack both today.
- **FR-003** One digit system per document. Identifiers sit in LTR isolates with Western digits (Scope).
- **FR-004** Long localised dates; times per `time_format`.
- **FR-005** Print = the same PDF (`printPdf`). Remove `window.print()` from the chart, perio and visit flows. Add a `@media print`
  stylesheet as a fallback.
- **FR-006** RTL applied once in `ReportDocument` (verify react-pdf `direction`; keep one mechanism).

**Money documents**
- **FR-010** The invoice PDF shows line and invoice discounts and VAT after allocation, with each line's teeth in the clinic
  notation (FIN-05 is built in A2 and verified here).
- **FR-011** The receipt reprint shows the balance right after that payment, plus the cashier.
- **FR-012** The credit note shows its issue date and the corrected invoice.
- **FR-013** The statement shows an "as of" date and its scope.
- **FR-014** The cash summary uses `name_ar` in Arabic. The platform invoice table uses the invoice currency, and the English
  address uses the English comma.

**Clinical documents**
- **FR-020** The chart report has the chart picture, a per-tooth table, findings, the date and the letterhead.
- **FR-021** The perio report has the graph picture, a full readings table with units, plaque %, the exam date and the
  comparison with the previous exam.
- **FR-022** The visit summary has `name_ar` diagnoses, teeth per line, formatted prices, the visit date and the doctor
  (CLN-06 is built in C2 and verified here).
- **FR-023** The stability report gets the shared ReportMenu (print / save / save to documents) and its date.
- **FR-024** Prescription: the ℞ glyph is verified or falls back to "Rx"; the report event is recorded before printing; print
  errors are caught.
- **FR-025** Skin summary: lesion details are loaded in one request (no per-lesion requests); errors are caught.

**Data exports**
- **FR-040** The clinical export sends `parts` from the page it is opened on. The CSV is served as `text/csv; charset=utf-8`.
  File names carry the file number, the part and the date.
- **FR-041** XLSX builder:
  - translated headers;
  - the union of all row keys;
  - arrays joined;
  - typed numbers and dates;
  - right-to-left sheets for Arabic;
  - offered next to CSV for the report tables, segment patients, refused rows and the platform CSVs.
- **FR-042** CSV: numbers and negative amounts are written as numbers (`csvNumber`), never guarded strings. This covers the
  segment export, revenue, the tenant-export decimals and the report CSVs. The guard stays for text.
- **FR-043** The by-service CSV subtotal row; the patients PDF "imported" table.
- **FR-044** The QR export uses automatic versioning and splits into numbered codes when needed.
- **FR-045** Platform CSVs (clinics, leads, audit, revenue): headers in the operator's language; times in ISO 8601 with offset.

**Downloads and audit**
- **FR-050** One `saveBlob` (delayed revoke) used everywhere; the admin copies and `svgImage.downloadBlob` are removed.
- **FR-051** Every export button catches errors and shows a toast with its reference.
- **FR-052** Every export records its report event (photo consent, GLB, prescription before print).
- **FR-053** CORS exposes `Content-Disposition`; file names are meaningful in both languages.

**Missing exports the product promises**
- **FR-030** A treatment plan PDF: phases, items, teeth, fees, the agreed price with net / VAT / gross (057) and signature lines.
  It is reachable from the plan page in one click. The landing page already promises "one printable plan".
- **FR-031** A clinic audit log export (CSV/XLSX) for holders of `audit_logs:read`, audited. Today only the platform has one.
- **FR-032** The per-patient full record (PDPL access) is built in phase 5 (CLN-11). This feature adds it to the export matrix
  and the harness.

**Arabic/English verification**
- **FR-060** A Playwright export harness (`e2e/exports/`) that, for each export in Appendix A and each language:
  - generates the file from a fixed fixture clinic;
  - extracts text (pdf.js) and asserts the required fields;
  - renders page 1 to PNG and compares it with the approved snapshot;
  - checks the direction, column order, digits and isolates.
  XLSX/CSV files are parsed and checked for direction, headers, BOM and round-trip values.
- **FR-061** The real-browser Arabic shaping check replaces the jsdom-skipped test.
- **FR-062** The harness writes a report (HTML with page images per export × language). The owner can look at it on a walk instead
  of printing everything by hand.

### Key Entities

- **Export**: name, app, format, entry point, data source, language rule, required fields, file-name pattern (Appendix A).
- **Export snapshot**: export × language × page-1 image, approved by a reviewer.

## Success Criteria *(mandatory)*

- **SC-001** All 34 inventoried exports, plus FR-030/031/032, pass the harness in Arabic and English with zero missing required
  fields.
- **SC-002** Zero `window.print()` of the app shell; zero synchronous object-URL revokes; zero export buttons without error
  handling (architecture tests guard all three).
- **SC-003** Every PDF has a footer with page numbers, the letterhead and its own date.
- **SC-004** Every money figure on the invoice, receipt, credit note and statement PDFs equals the screen's figure for the same
  fixture (automated compare).
- **SC-005** The QR export succeeds for a full 32-tooth exam.
- **SC-006** The owner's walk uses the harness report, and no new data-missing bug is found in it.

## Assumptions

- `@react-pdf/renderer` stays the PDF engine. The harness renders its output with pdf.js in Chromium.
- The fixture clinic comes from `demo-clinic --showcase` (033), extended where a document needs data.
- Snapshot images live in the repository under `e2e/exports/__snapshots__/`, kept small (page 1, 1x).

## Appendix A — export inventory (master 67a00336)

| # | Export | Format | Main gaps found |
|---|---|---|---|
| 1 | Invoice | PDF A4 | no discount line, no teeth, no clinic ZATCA QR (phase 4), ISO dates, mixed digits |
| 2 | Payment receipt | PDF | reprint shows the current balance; no cashier |
| 3 | Credit note | PDF | no issue date |
| 4 | Patient statement | PDF | no "as of" date |
| 5 | Daily cash summary | PDF (print only) | ignores `name_ar`; no save / no report event |
| 6 | Collections hand-over slip | PDF | ISO dates |
| 7 | Business report | PDF | patients tab leaves out "imported"; raw no-show date/time; no page numbers |
| 8 | Dental chart report | PDF | no chart picture; counts not per tooth; no findings, date or letterhead; Print = page print |
| 9 | Perio exam report | PDF | no graph, no comparison; "readings" are site counts; no units, plaque or date; Print = page print; UUID file name |
| 10 | Stability report | PDF | download only; no date |
| 11 | Visit summary | PDF | English diagnoses; raw price; no teeth, date or doctor; Print = page print |
| 12 | Prescription | PDF A5/A4 | report event after print; ℞ glyph unverified; no error handling |
| 13 | Skin lesion summary | PDF | one request per lesion; no error handling |
| 14 | Photo consent form | PDF | no report event; no error handling |
| 15 | Platform tax invoice | PDF | table currency hard-coded SAR; Arabic comma in English |
| 16 | Save to documents | PDF upload | — |
| 17 | Browser print of the page | print | prints the whole app shell; no print CSS |
| 18 | Chart image | PNG/SVG | URL revoked at once; UUID file name |
| 19 | Perio graph image | PNG/SVG | as 18 |
| 20 | Perio 3D model | GLB | no report event; URL revoked at once |
| 21 | Perio QR | QR on screen | fixed version 4 → overflow on real exams |
| 22 | Patient clinical export | JSON/CSV/FHIR/XLSX | no `parts` → perio never exported; octet-stream CSV; fixed file name; unlabelled tooth; arrays in XLSX |
| 23 | Cohort export | JSON/CSV/XLSX | `kind` ignored (F-004) |
| 24 | Report table CSVs (13) | CSV | phone `'`; by-service no subtotal |
| 25 | Segment patients CSV | CSV | phone and negative balance get `'` |
| 26 | Import template | CSV/XLSX | example phones get `'`, not stripped on import |
| 27 | Refused import rows | CSV | no error handling |
| 28 | Document download | file | URL revoked at once |
| 29 | Whole-clinic archive | tar.gz | decimals become strings → negative amounts get `'` |
| 30 | MFA recovery codes | TXT | admin copy revokes at once |
| 31 | Clinics CSV (admin) | CSV | English only, UTC ISO |
| 32 | Leads CSV (admin) | CSV | English only; phone `'` |
| 33 | Platform audit CSV (admin) | CSV | English only |
| 34 | Platform revenue CSV (admin) | CSV | negative `net_new` gets `'` |

Shared blocks to reuse:
- `client/src/reports/ReportDocument.tsx` (`ReportSection`, `ReportTable`, `ReportImage`), `fonts.ts`, `pdf.ts`, `qr.ts`;
- `builders.ts`, `sections.ts`, `businessReportData.ts`;
- `components/billing/reportHeaders.ts` (`printPdf`, `loadOrganizationHeader`), `components/reports/ReportMenu.tsx`;
- `utils/download.ts` (`saveBlob`), `utils/svgImage.ts`, `utils/money.ts`, `components/dental/teeth.ts`
  (`toothLabelOf`, `printLabelMode`);
- `server/src/shared/csv.ts` (`toCsv`, `csvNumber`, guard), `server/src/utils/response.ts` (`fileResponse`).

## Sources (research for the decisions)

- [Excel needs the UTF-8 BOM to read Arabic CSV](https://knowledge.broadcom.com/external/article/268555/dlp-incident-data-export-to-csv-displays.html)
- [CSV with BOM](https://learningbox.online/en/2021/06/18/blog_csv-bom-utf8)
- [W3C bidi isolation (`<bdi>`, LRI/RLI/FSI…PDI) for numbers and phone numbers in RTL text](https://www.w3.org/International/wiki/Html-bidi-isolation)
