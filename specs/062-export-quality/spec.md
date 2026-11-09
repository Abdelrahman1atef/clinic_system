# Feature Specification: Export quality — every PDF, Excel, CSV and file the system produces is complete, correct and right in Arabic and English

**Amended 2026-11-06 (MVP v1.63.16): read Amendment A at the end first - it re-verifies every row against master `00ab5b07`, adds the exports built since, and replaces the harness sketch. Where it differs from the text below, the amendment wins.**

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

---

## Amendment A (2026-11-06, MVP spec note v1.63.16) - re-verified against master `00ab5b07`, with everything built since

*Read this first. Where it differs from the text above, the amendment wins.* Method: four read-only checks of the code (money documents, clinical documents, data exports, downloads and harness feasibility), each row of Appendix A opened in its component, builder and entry point. Evidence is `file:line` on master `00ab5b07`.

### A1. What is already done (verify only, never rebuild)

| Item | State on master | Where |
|---|---|---|
| Invoice discounts, VAT per line (FIN-05) | built | `reports/InvoiceReport.tsx:38-39, 84-85` (24f308c2) |
| Clinic e-invoice QR, VAT-by-rate block, seller/buyer blocks, test-document mark (063) | built | `reports/EInvoiceQr.tsx`, `einvoiceLines.ts`, `InvoiceReport.tsx:105`, `CreditNoteReport.tsx` |
| Platform invoice currency | built (the invoice's own) | `PlatformInvoiceReport.tsx:34` |
| Teeth on visit findings and procedures (CLN-06) | built | `pages/Encounter.tsx:829, 836` |
| Planned work per tooth on the chart report | built | `components/dental/DentalChartSection.tsx:75-81` |
| CSV tooth columns `tooth_fdi` / `tooth_universal` | built | `clinical-exchange.service.ts:123-126` |
| Cohort export honours `kind` (F-004) | built | `clinical-exchange.service.ts:254-335` |
| Pseudonymised label, date shift, per-file token (C4-20) | built | `clinical-exchange/anonymise.ts`, `ExportMenu.tsx:73` |
| CSV `;` guard (C3-11), BOM, CRLF, `csvNumber` in report CSVs | built | `server/src/shared/csv.ts`, `report.csv.ts:44` |
| Per-patient full record (CLN-11) | built as a `.tar.gz` (JSON per table, files, manifest, bilingual README) | `data-request.record.ts`, `DataRequests.tsx:325` |
| Tenant archive: plain decimals, signed e-invoice XML | built | `tenant-export.repository.ts:53-63`, `tenant-export.builder.ts` |
| `fileResponse` sends `filename` and `filename*` | built | `server/src/utils/response.ts:149-185` |
| Stability report errors toasted, report event recorded | built (still download-only) | `pages/PerioExam.tsx:460-471` |
| Visit documents: errors toasted, events recorded, no raw keys (test `noRawKeys.test.tsx`) | built | `components/visit-documents/*` |

### A2. Facts in the text above that are no longer true

1. Appendix A row 1: no discount line and no ZATCA QR are fixed; **teeth on invoice lines, ISO dates and mixed digits remain**.
2. Row 3: a plain credit note still has **no issue date**; the e-invoice print already shows it (in KSA time, `dd/mm/yyyy, hh:mm:ss`).
3. Row 4: the statement has a period line and the truncation note, but no "as of" date and no stated scope.
4. Row 11: teeth are fixed; diagnoses still use `name` not `name_ar`, the price is raw, and there is no visit date or doctor.
5. Row 10: the stability report is still download-only with no date, but it now toasts errors and records its event.
6. Rows 15, 22 (tooth), 23, 29 and FR-032 / C4-20: built, see A1. The archive's negative decimals are still text: **still true** for FR-042.
7. FR-005: the money flows already print through `printPdf`; `window.print()` of the app remains only at `DentalChartSection.tsx:449`, `pages/PerioExam.tsx:435` and `pages/Encounter.tsx:855`. `print:hidden` exists once (`NextStepsPanel.tsx:46`), no global print stylesheet.
8. FR-050: `saveBlob` now revokes on the next task (`setTimeout 0`), which is not a real delay; `svgImage.downloadBlob`, `documents.downloadDocument`, `Perio3DView` and six admin sites (four page copies, `RecoveryCodes`, plus `AdditionalCostItem.tsx:69`, which never revokes) still revoke at once.
9. The QR export, report events (photo consent, GLB), CORS `exposedHeaders`, the clinic audit-log export (FR-031), the treatment-plan PDF (FR-030) and the footer (FR-001) are **all still open**.

### A3. Exports added since the spec was written (join Appendix A as rows 35-44)

| # | Export | Format | Entry point | Known gaps |
|---|---|---|---|---|
| 35 | 80 mm collection ticket (rule 46) | PDF 80 mm | payment dialog, payment rows | raw ISO date/time; own `<Document>`, no footer (a ticket has its own short footer rule, A4) |
| 36 | Cash-count hand-over slip (rule 47) | PDF | cash count dialog and detail | print only, no save, no report event; ISO counted-at |
| 37 | Medical report (§29) | PDF A4 | Documents menu | no footer; numeric `dd/mm/yyyy` not long dates; no plain *Save PDF* |
| 38 | Review notice (§29) | PDF A4 | Documents menu | print only; as 37 |
| 39 | Detailed doctor's report (§29) | PDF A4 | Documents menu | print only; as 37 |
| 40 | Clinic e-invoice signed XML (063) | XML | e-invoicing page | file name `invoice-<icv>.xml` only |
| 41 | Patient record (CLN-11) | tar.gz | data requests | no human-readable form; harness checks manifest and README |
| 42 | Tenant archive additions | tar.gz | clinic data | `einvoice/` XML, per-table CSV and JSON: harness checks the manifest counts |
| 43 | Statement (rule 45) | PDF | billing tab, visit | no "as of" date, raw ISO |
| 44 | Cash summary / collections slip report events | none | cash summary, my collections | no report event (not patient-scoped): new kinds |

### A4. New and changed requirements

- **FR-001 (changed)** The footer ("page x of y", clinic name, printed-on date and time, printing user) is built **once** in a shared page footer used by `ReportDocument`, `VisitDocumentPage`, the statement, and the cash and collections slips. `TicketReport` (80 mm) keeps one short line (clinic name, printed-on) with no page count, since a ticket is one page.
- **FR-004 (changed)** Long localised dates everywhere, including the three visit documents (`dateText` instants as numeric `dd/mm/yyyy` become long dates), the invoice, receipt, statement, slips and ticket.
- **FR-003 (confirmed)** One digit system per document; the visit documents' bodies are the doctor's or the clinic's own text and keep what they hold; the identifiers (document numbers, file numbers, phones, national IDs, tooth codes) keep Western digits in isolates.
- **FR-006 (changed)** RTL is applied by three mechanisms today (`pageRtl` direction, `row-reverse` styles, `ordered()` cell reversal), and the ticket and slips use a fourth workaround because react-pdf ignores space-between under `direction: rtl`. The requirement: **one documented mechanism** in a shared helper, the workaround kept where react-pdf needs it, and the harness proves the visible order for every table.
- **FR-010a** Invoice lines print the tooth in the clinic's notation (`toothLabelOf`).
- **FR-011 (confirmed)** The receipt **reprint** shows the balance right after that payment; the cashier is printed. (`pages/Invoice.tsx:158-170` still passes the live balance.)
- **FR-012 (changed)** A plain credit note prints its own issue date (the e-invoice print already does).
- **FR-013 (changed)** The statement prints an "as of" date and one line naming its scope (all providers / the reader's own, period).
- **FR-014 (confirmed)** `name_ar` in the Arabic cash summary and slips; the platform invoice uses the English comma in English (`PlatformInvoiceReport.tsx:23`).
- **FR-020, FR-021, FR-023, FR-024, FR-025 (confirmed, unchanged)** Chart picture and per-tooth table of conditions, existing and planned work; perio graph, full readings with units and the comparison; stability through the shared menu with its date; the ℞ sign verified or replaced by "Rx", the prescription's event recorded before printing and its print wrapped in error handling (`IssuedCard.tsx:58`); the skin summary in one request.
- **FR-022 (changed)** Visit summary: `name_ar` diagnoses, formatted prices, the visit date and the doctor (teeth are done).
- **FR-030 (kept, scoped)** Treatment-plan PDF: phases, items, teeth, fees, and the agreed price (net / VAT / gross, 057) read from the stored agreement. **Display only: no billing rule, no new calculation.**
- **FR-031 (kept, scoped)** Clinic audit-log export for `audit_logs:read` holders: CSV and XLSX of the same fields the list shows, the list's filters, at most 10 000 rows, audited as an `export` of `audit_log`, no text of any change beyond what the screen shows.
- **FR-032 (changed)** Built (CLN-11). This feature adds it to the matrix and the harness (manifest, table JSON parse, bilingual README); no new format.
- **FR-040, FR-041, FR-042 (kept)** `parts` sent from the page; CSV served as `text/csv; charset=utf-8`; file names carry the file number, the part and the date (the client now ignores the server's name). XLSX: translated headers, union of keys, joined arrays, typed numbers and dates, **right-to-left sheets in Arabic**; `csvNumber` also in the segment, revenue, platform and tenant-archive CSVs. **XLSX is written through one `buildXlsx` over `write-excel-file` 4.1.1 (the upgrade is another session's, landing first); the right-to-left flag is set by post-processing the sheet XML when the package has no option for it, so the requirement does not depend on the package.**
- **FR-044 (kept)** QR automatic versioning and numbered codes ("1 of 3"); the test uses a 32-tooth payload.
- **FR-050 (changed)** One `saveBlob` that revokes after the download has had time to start (not `setTimeout 0`); `svgImage.downloadBlob`, `documents.downloadDocument`, `Perio3DView`, the admin copies and `AdditionalCostItem`'s `window.open` are replaced; an architecture test refuses a new `revokeObjectURL` outside the helper and its image-source cleanups.
- **FR-051 (kept)** Every export button catches errors and toasts with the reference (refused rows `PreviewTable.tsx:48-51`, the prescription, skin summary, photo consent).
- **FR-052 (changed)** Report events for the photo consent (kind exists, never recorded), the GLB (new kind), and the cash summary, collections slip and cash-count slip (new kinds, not patient-scoped like `business_report`, permission as the screen's).
- **FR-053 (kept)** `exposedHeaders: ['Content-Disposition']` in `corsPolicy()`; file names meaningful in both languages.
- **FR-005 (changed)** Remove `window.print()` at the three sites; a `@media print` stylesheet hides the app shell as the fallback; an architecture test refuses `window.print` outside it.

### A5. The harness (FR-060 to FR-062, replaces the sketch above)

**Two layers, one command each.**

**Layer A - node-side, no stack, no docker (fast; runs every export x {ar, en}).** `e2e/exports/` bundles the client's report builders with esbuild (`--packages=external`, `import.meta.env` defined) and builds each PDF from typed fixture JSON under node (react-pdf's own shaper, so the real Arabic ligatures are exercised - the jsdom limit that skips `arabic-shaping.test.tsx` does not apply). `pdfjs-dist` (legacy build, a **new dev dependency of `e2e/` only**) extracts text with positions; page images are rendered with pdf.js to a canvas in Playwright's Chromium. XLSX is unzipped with `jszip` (already installed) and the sheet XML read directly; CSV is parsed back.

**Layer B - UI-driven, on the capture-style stack (`demo-clinic --showcase` plus the data below; needs docker for Postgres and Redis).** A dozen entry points are driven in the real built app: the download event's file name, the `Content-Disposition` the browser can read, the report-event POST body, the error toast on a forced failure, and SC-004 (every money figure on the invoice, receipt, credit note and statement PDFs equals the value the API returned for the same fixture).

**What each PDF is checked for, beyond the page count** (each failure names the export, the language and the check):

1. **Required fields** by value from the fixture (names in both languages, numbers, totals, dates, doctor, licence, document number).
2. **Footer** on every page: "x of y" correct, clinic name, printed-on date and time in the reader's format, the printing user; the 80 mm ticket's short line.
3. **Letterhead and own date** present; no empty placeholder when the clinic has no logo.
4. **Direction and alignment** from item coordinates: the first Arabic line starts at the right margin, the first English line at the left.
5. **Table column order** from the x position of the header cells, reversed in Arabic, and every body cell under its header.
6. **Digits** consistent inside one document: Arabic-Indic or Western per rule FR-003, never mixed within a quantity, an amount or a date; identifiers Western.
7. **Bidi isolates**: every identifier inside Arabic text is wrapped (U+2066..U+2069) and, after extraction, keeps its own order (`INV-2026-00042` reads in that order); mixed Arabic / English names do not reorder a neighbouring number.
8. **Arabic shaping**: the fonts embedded include Cairo, no `.notdef` glyph, joined letters intact (replaces the skipped test); the ℞ sign renders or "Rx" is used.
9. **No raw key and no `undefined` / `null` / `[object Object]` text** (generalises `noRawKeys.test.tsx` to every export).
10. **Dates are long localised, never raw ISO** (a regex on the extracted text outside identifiers).
11. **Page layout**: no page that holds only a block of a few lines when the document is meant to be one page (the visit documents), no orphaned heading at the foot of a page, long tables repeat their header row on each page.
12. **Marks**: sample, CANCELLED, draft and test-document watermarks present exactly when their state says so, and not otherwise; the visit documents never carry a QR or a verification code, and the medical report always carries the fixed not-a-sick-leave line.
13. **Page-1 snapshot** at 1x per export x language against `e2e/exports/__snapshots__/` with a pixel tolerance; a change shows as a diff in the report and a reviewer approves it.

**XLSX**: sheet direction flag matches the language; headers are translated (none an internal key); no cell holds an array or `[object Object]`; amounts and dates are typed cells and round-trip; every column of every row present. **CSV**: BOM, CRLF, header order, equal column count on every row, a formula-looking text is guarded and a number is not, parses back to the same values, served as `text/csv; charset=utf-8`. **Archives** (patient record, tenant archive): the manifest's counts equal the files inside, every JSON parses, the README is bilingual. **Files**: the name carries the file number or document number and a date, is safe in both languages, and is never a UUID.

**Reports.** `e2e/exports/report/index.html` with page images per export x language and the failing checks beside each; a snapshot approval command.

**Starting state.** The harness lands before the fixes with a **known-gap list** (the rows of A2/A4 still open); the build fails on any failure not on the list, and each tranche removes its rows from the list, so a regression cannot hide behind an old gap.

**Fixture data to add** to `demo-clinic --showcase` (or the harness's own seed): a prescription (issued), a cash count (baseline and one with a shortage), a medical report, a review notice's follow-up, a detailed report's attachments (two images, a PDF, a private file), a skin lesion with a photo and a consent, a patient with an Arabic name and a name with Latin characters, a three-decimal-currency clinic variant, a credit note, a statement with a long list (several pages).

### A6. Delivery order (each tranche merges when green; Lane 2 display only, except where noted)

1. **Plumbing**: one `saveBlob`, CORS `exposedHeaders`, file names, report events and their new kinds, `window.print` removal with the print stylesheet, the three architecture guards. Smallest risk, fixes the silent failures first.
2. **Harness layer A with the known-gap list** (before the PDF fixes, so they are measured).
3. **PDF shell**: shared footer, letterhead, long dates, the single RTL mechanism; money documents (A2 items 1-4, FR-010a to FR-014); the visit documents' dates and footer; the 80 mm ticket's short line.
4. **Clinical documents**: chart, perio, stability, visit summary, prescription, skin and consent (FR-020 to FR-025), QR export.
5. **Data exports**: CSV numbers and phones, by-service subtotal, patients "imported" table, `parts` and file names, XLSX through the one builder with RTL, **after the `write-excel-file` 4.1.1 upgrade lands**.
6. **Missing exports**: treatment-plan PDF (FR-030, Lane 3 for the agreement figures: reads stored values only), clinic audit-log export (FR-031).
7. **Harness layer B** and the report; the known-gap list must be empty at the end (SC-001).

### A7. Open points for the planner (nothing decided silently)

1. `pdfjs-dist` as a dev dependency of `e2e/` only.
2. FR-031's row limit (10 000) and that the export carries no change text beyond what the screen shows.
3. The digit rule for the visit documents' bodies (keep what the text holds).
4. FR-030 touches the agreement figures (Lane 3): display of stored values only; say if you want it split off.
5. Whether the report events for the cash summary and the slips (new kinds) are wanted, or the slips stay unaudited as business reports are not.

## Amendment A8 (2026-11-06, found by the harness while building tranche 2): the Arabic text engine (tranche 3b)

**Finding 1 - letters vanish when an earlier document was built in the same session.** react-pdf keeps one parsed Cairo font per registered source. Its glyph-to-text map leaks from one document into the next one built with the same font: the same Arabic ticket gave a different set of letters with no text depending on what had been built before it (36 of 38 first-found glyph losses disappeared once every document started from freshly loaded font data). In most documents the page itself is drawn correctly and only the text layer is wrong, but in 3 of the 52 first pages compared (the English prescription, the Arabic chart report and the Arabic stability report) the letter is missing from the printed page too (the first letter of a word: "وصفة طبية" printed as "صفة طبية", "تسوس" as "سوس"), which changes what the reader sees. The text lost or wrong ("خالد" reads "خال", "تسوس" reads "وس", a column header "البند" reads "البن-"), so the PDF cannot be copied or searched, a screen reader reads it wrongly, and a check that looks for the word does not find it. The app builds many reports in one browser session with one cached font, so a user can meet this in real use.

- **FR-070** Every PDF the app builds starts from freshly loaded font data (a `resetReportFonts()` beside `registerReportFonts()` in `client/src/reports/fonts.ts`, called by `renderPdfBlob`, which every `build...Blob` and the print path go through), and builds run one at a time (a double click or a bulk print queues behind the first, so one build never clears a font another is reading), so the text of a document never depends on what was printed before it.
- **FR-071** The harness proves it: after the fix `e2e/exports/sequence.spec.ts` builds the prescription, ticket, statement, cash summary, revenue report, invoice and medical report in both languages overlapping and in the reverse order through the production path (no harness reset) and each must read back exactly like its first build; without the reset 7 of the 14 fail.

**Finding 2 - the space before "في" is dropped in right-to-left text** ("تسوس في" is drawn and read as "تسوسفي"; seen in the visit documents, the cash-count slips, the stability, visit-summary, skin and consent PDFs). It happens with every Cairo weight in a minimal render; a double space or a right-to-left mark keeps the space, a no-break space does not. **FR-072**: one fix in the shared RTL text component (not per report), with the `spaces` check passing for all Arabic documents; candidates to test first: the double-space or mark workaround applied where the text is built, then a react-pdf or font upgrade if one fixes it at the source.

Tranche 3b comes right after tranche 3 and closes every `3b` line of the known-gap list.

## Amendment A9 - bundle chunking (found while checking tranche 1's size change)

Tranche 1 did not change which modules the first download reaches (326 modules before and after; the PDF library and report builders stayed lazy). The first download grew by about 12 KB gzip only because the bundler split the same modules into about 70 files, whenever the lazy graph changed. `client/vite.config.ts` now sets one `initial` code-splitting group for everything the entry imports statically (233.7 KB in three files, 7 KB below master before tranche 1); lazy routes stay lazy. `npm run build:check` at the merged head is run once the shared `node_modules` has `write-excel-file` 4.

## Amendment A10 (tranche 3 as built, 2026-11-06)

- **Footer (FR-001).** One `PageFooter` (`client/src/reports/PageFooter.tsx`) in `ReportDocument` and `VisitDocumentPage`: the clinic, the printing moment (long date, the reader's time format), the printing user, then "page x of y"; the 80 mm ticket has `TicketFooter` (clinic and printing moment, no page count). It reads who is printing from `reports/printContext.ts`, set once by `layout/PrintContextSync` (signed-in user, session organisation, time format, translator) - not passed through the 40 callers; builds are queued (A8), so a build reads what was set when it was asked for. Without a context the footer is left out. The platform invoice names the platform (`footerClinic`). The printing user's name now appears on every patient and money document: confirm that is wanted (it is in FR-001).
- **Long dates (FR-004).** `formatLongDay` / `formatLongInstant` / `formatLongAny` (`utils/date.ts`) replace numeric dates in the invoice, receipt, credit note, statement (rows, payments, credit notes, period), slips (day, period, rows, counted-at, printed-at as an instant), ticket, cash summary, platform invoice, prescription and the three visit documents. The e-invoice's issue time stays in the signed document's format (ZATCA).
- **FR-010a, FR-011, FR-012, FR-013, FR-014.** Invoice print: a tooth column in the user's notation (shown only when a line has a tooth; the tooth code is an identifier, Western digits). Receipt reprint: the balance right after that payment (`components/billing/receiptBalance.ts`: the live balance with every later payment put back and every later refund taken off; credit notes are not put back, a note issued after the payment still lowers the figure) and the cashier. Credit note: its own issue date. Statement: an *as of* date and one scope line (all providers / your own work only). Cash summary by-receiver in Arabic uses `name_ar`; the platform invoice's English address uses the English comma.
- **One right-to-left mechanism (FR-006).** The page style `pageRtl` sets `direction: rtl` and `textAlign: right` once (react-pdf passes text alignment down); rows that put a label and a value side by side use `row-reverse` (react-pdf ignores `space-between` under `rtl`); tables reverse their cell order. Cells that must sit elsewhere say so. The ticket keeps its own centred layout.
- **One digit system (FR-003).** `reports/digits.ts` `localDigits`: in an Arabic document numbers are Arabic-Indic; a token with a Latin letter (INV-2026-00042, P-00001) or a run of nine or more digits (tax number, phone, national ID) keeps Western digits. Applied in the shared sections and tables, the invoice, e-invoice lines, statement, ticket and platform-invoice cells. The prescription and the clinical documents' bodies are tranche 4.
- **Harness.** The footer and letterhead checks look at their own zones (the footer also names the clinic); the digit check does not count the export's declared identifiers; the printing moment is fixed (20 Nov 2026) and apart from the fixtures' dates so a footer date can never satisfy a document-date check. Known gaps left in tranche 3: none; clinical items moved to tranche 4; tranche 3b = the Arabic text engine.

## Amendment A11 (2026-11-08) - the prescription print (merge 2 of the tranche 3 follow-up)

- **Digits - planner decision of 2026-11-08.** A prescription prints Western digits on every line, the footer and the dates included, in both languages: its drug names and doses are Latin and a pharmacist reads them, and FR-003 wants one digit system per document. (053 D6 only fixes the Latin generic names and the directions in the patient's language; it does not speak of digits.) `ReportDocument` takes `latinDigits` for the footer, the prescription formats its dates with the Western numbering system, and the harness spec says `digits: 'latin'` (no Arabic-Indic digit anywhere on the page).
- **Dose line.** Built from separate parts in the document's own order (`doseParts`: dose and unit, frequency, days, quantity, "when needed"), each its own text, so a right-to-left run can never carry the first number to the far end ("15 capsules 1"); the screen still joins the parts with " · " (`doseLine`).
- **Page.** The last medicine, the notes, the prescriber, the signature and stamp boxes and the QR are one block that is never split: a signed page carries what it signs, on the page of the last medicine or the next one, never on a page of its own with no medicine. The QR sits in the boxes row and the prescriber's name and specialty share a line, so the common one-medicine prescription was meant to fit one A5 page. **Result of the render, 2026-11-09 (the harness fixture's one-medicine prescription, both languages, pages 1 and 2): it does not fit one page.** Page 1 holds the letterhead, the details, the patient, the diagnosis and the allergies and ends about a quarter of the page short; the block of the medicine, the prescriber, the signature and stamp boxes and the QR is about half a page tall, does not fit the rest and moves whole to page 2, which is about half used. The sign-off block is never split and no page is left with a prescriber but no medicine, as designed; the `layout` known gaps of the prescription stay until the page is shortened (the details and the patient lines take about 330 pt of the 880 pt A5 page). What the render does show correct, in both languages: the dose line reads in order (`1 capsule · three times a day · 5 days · Quantity: 15 capsules`, right to left in Arabic with Western digits throughout), the heading rows follow the language's direction, and the footer reads "page 1 of 2". Not yet rendered: the maximum-length note and direction, a PRN reason with *Do not substitute* on the last medicine, and five or more medicines on A5 (the sign-off block is unbreakable, so a block taller than a page would be clipped).

**Update, 2026-11-09 (the A5 fit fix, own merge):** the A5 print is tightened (letterhead, title and section spacing, the age and sex lines under *Details*, no empty diagnosis heading, 36 pt signature boxes, a 48 pt QR) and the common one-medicine prescription is one page in both languages (rendered: "page 1 of 1"); the two `layout` known gaps of the prescription are removed. Stress cases rendered in both languages (harness fixtures `prescription-long` and `prescription-many`): the longest note (500 characters) and direction (300), a PRN reason with *Do not substitute* on the last medicine and three diagnoses are two pages, and six medicines are two pages; in both the last medicine, the notes, the prescriber, the boxes and the QR are together on page 2 and nothing is cut.
- **Paragraph direction.** react-pdf does not pass `direction` from the page down to a paragraph; `RtlText` provides it from the document. It is opt-in per document (`ReportDocument paragraphDirection`) and only the prescription uses it here; the other documents follow in their own change after a before/after comparison of every Arabic first page.

## Amendment A12 (tranche 4, part 1: the clinical documents' shell, 2026-11-09; written before any run - the harness result is added when it has run)

- **Letterhead (FR-001).** `ReportDocument` takes `clinicLetterhead`: a document without its own organisation header prints the print context's clinic (name only, English or Arabic) at the top of page 1. Chart, perio, stability, visit summary, skin summary and photo consent set it; the skin summary and the consent form keep their own `organization` (with the tax number) when the page loads it.
- **The document's own lines (FR-020 to FR-023).** `ReportDocument` takes `metaLines`, printed under the patient line: "Exam date: ..." on the perio and stability reports, "Visit date: ..." and "Doctor: ..." on the visit summary (Arabic name in Arabic). The chart report has no exam date: its date is the footer's printed-on.
- **Sources are built once (`reports/builders.ts`).** `chartReportSourceOf`, `perioReportSourceOf`, `stabilityReportSourceOf`, `visitReportSourceOf` replace the copies that lived in the pages and the harness fixtures; the pages and `e2e/exports/fixtures/clinical.ts` call the same functions, so the harness can no longer drift from what the page prints.
- **Chart (FR-020).** A per-tooth table (tooth, open conditions, existing work, planned work) for the teeth that have any, for a viewer who may read the chart. The chart picture needs a canvas and stays outside the harness.
- **Perio and stability (FR-021, FR-023).** Mean probing depth and attachment loss carry "mm"; the recall date is a long date; counts and percentages are the document's digits (`localDigits`, per field). The readings are a table (`perioReadingsTable`): per measured tooth the probing depths and the attachment levels of the three buccal then the three lingual sites, headers in mm, a dash for a site without a value; teeth without a saved site and skipped teeth are not listed.
- **Visit summary (FR-022, FR-004).** Diagnoses by `name_ar` in Arabic, prices in the clinic's currency (`formatMoney`), a long follow-up date.
- **Skin summary (FR-004, FR-003).** Observation and biopsy dates are long dates; row numbers and sizes are the document's digits.
- **Consent form.** A line without a label is a paragraph (`ReportSection`), not a space-between row: its hint lines no longer sit against the far margin.
- **Known-gap lists.** The 25 entries of `gaps/clinical.ts` that this part closes are removed (letterhead on four documents, chart and perio columns, perio and stability dates and units, visit-summary fields and dates, skin dates, digits of chart / perio / stability). The remaining entries stay until the harness has run: the Arabic direction of titles, the visit-summary and skin Arabic digits, and tranche 3b (the dropped space before "في").
- **QR export (FR-044, User Story 4, SC-005).** `QrExportModal` no longer fixes the QR version at 4 (114 digits at most - a full exam is 1,280 digits and failed). The payload (digits only: per tooth two digits for the tooth, two for the mobility, then six sites of three two-digit values) is cut by `components/exchange/qrChunks.ts` into numeric QR codes of up to 400 payload digits, error correction M, the version chosen by the encoder, shown as "Code 1 of 4" with a line telling the reader to scan them all in order. **The format a scanner reads:** each code is `PP TT <digits>` - `PP` this code's number and `TT` the number of codes, two digits each, 01-based (`0104` = the first of four); concatenating the digit parts in the order of `PP` gives the payload; a payload of up to 400 digits is one code (`0101` + the digits); at most 99 codes. This prefix is new: no scanner exists in this repository today, so nothing reads the old headerless payload. `joinQrPayload` is the reference for the scanner side. The modal test uses a full 32-tooth payload (the old one used 16 digits).
- **Documents that do not use `RtlText` (on purpose).** The 80 mm ticket (each text carries its own direction; a row stays left to right so it can spread its label and value), the three visit documents and the detailed report (the page is left to right and each Arabic block carries `direction: rtl` itself, because the documents are bilingual) set their direction per block already. They are not converted to the shared `RtlText`; the check is the rendered page in both languages, and the harness's direction and digit checks, when the harness has run.
- **Decisions of the planner, 2026-11-09 (A6 tranche 5 signed off, the five A7 points).** (1) `pdfjs-dist` is a dev dependency of `e2e/` only. (2) FR-031, the clinic audit-log export: at most 10,000 rows (the same limit as the report CSVs) and no text of a change beyond what the screen shows. (3) The visit documents' bodies keep what the text holds (as FR-003: free text is not converted). (4) FR-030, the treatment-plan PDF: stored agreement values only, built as its own merge, and it goes to the planner as a money change before merging. (5) The cash summary and the slips get no new report-event kinds; they stay unaudited like the other business reports (the cash count itself is already an audited record) - this replaces the new kinds named under FR-052 in A6.
- **Tranche 3b (FR-072).** `reports/arabicText.ts` `keepSpaceBeforeFi`: the space that precedes a stand-alone "في" in Arabic text is written twice. Applied once, by `Text` and `ShapedText` in `RtlText.tsx` (the ticket, the visit documents, the detailed report, the medical report and the review notice use `ShapedText`: react-pdf's own `Text` plus this fix, no direction change) and by the page footer. The seven `3b` known-gap entries are removed. **Checked on the rendered consent form (2026-11-09):** "رأيك في", "موافقتك في", "الموجودة في" read with their space. A first attempt, a right-to-left mark on each side of the space, kept the space in the extracted text (the harness `spaces` check passed) but the page still drew "رأيكفي"; the harness reads text, so the check is a necessary but not a sufficient proof and the render is the proof.
- **Not yet checked.** No test, build or harness run has happened for this part (the test window was closed). The branch is not merged; the gates are the harness matrix, the client suite and `tsc`.

## Amendment A13 (tranche 7, layer B written, 2026-11-09; NOT YET RUN)

`e2e/exports-ui.spec.ts`, project `exports-ui` of `e2e/playwright.config.ts` (after `clinical-journeys`, before `signup`), drives the buttons of the exports in the built app on the e2e stack. Seven tests, read-only on what the earlier journeys left: (1) the invoice PDF - the file is named by the invoice number (never a UUID), the report event names kind, format, patient and invoice, and every money figure on the PDF (subtotal, VAT, paid, balance) equals the value the API returned for the same invoice (SC-004), with the footer's "page x of y"; (2) the receipt PDF - its own name and event, the payment's amount and the server's `balance_after`; (3) a forced failure (the PDF engine's lazy chunk aborted) - an error toast shows and no file is saved; (4) the clinical export - `parts=chart` is sent, the CSV is named by what it holds and the day, with the byte-order mark; (5) the audit-log export - the file name, the header row, and the export is in the log afterwards; (6) a report table's Excel download next to its CSV; (7) the treatment-plan PDF - named by the plan number, with its report event. **It has not been run**: the owner's instruction is that this lane does not start Docker, so it is written to be run by the session that owns the e2e stack (`cd e2e; npx playwright test --project=exports-ui`; the earlier projects run first). Not covered, and stated so: the `Content-Disposition` a cross-origin page may read (the e2e stack is one origin, so the browser can always read it; the server-side exposure is proven by `tests/exchange/export-plumbing.test.ts`), the Arabic pass of these buttons, and the XLSX sheet's right-to-left flag (proven on real workbooks by the client's `xlsxReal.test.ts`).
