---

description: "Task list for feature 063 — clinic e-invoicing (ZATCA Phase 1 + Phase 2)"
---

# Tasks: Clinic e-invoicing (ZATCA Phase 1 + Phase 2)

**Input**: Design documents from `/specs/063-clinic-einvoicing/` — plan.md, spec.md (with Clarifications), research.md, data-model.md, contracts/api.md, contracts/gateway.md, quickstart.md

**Tests**: REQUIRED (constitution IX; Lane 3 money rules are written red-first — each test task comes before its implementation task and must be seen failing on master's logic). One Jest process per file; client Vitest; gate per quickstart.md. Tests run only in the owner's test window (Tue–Sat nights / 18:00–08:45 Cairo, Sun–Thu daytime closed).

**Organization**: by user story; each story is releasable on its own behind the off-by-default switch. `[P]` = different files, no dependency on an unfinished task.

## Format: `[ID] [P?] [Story] Description with file path`

Paths: `server/…`, `client/…`, `docs/…` from the repo root.

## Phase 1: Setup

- [X] T001 Amend `docs/mvp-specification-v1.md` to **v1.63** BEFORE any code: §12 new rules (e-invoice documents, one chain per unit, issued invoice never cancelled, Phase 1 / Phase 2 modes), §20 permission pair `einvoicing:read` (Owner, Admin, Accountant) / `einvoicing:manage` (Owner), §19 data model for the four tables and the two columns, §25 part 3 note that the clinic reuses `shared/einvoicing`; header entry citing D2, D3, D18 and the planner decisions of 2026-11-03
- [X] T002 [P] Add the e-invoicing block to `phases.md` (items unticked, ⚠ notes for owner-gated items: insurer share, certificate behaviour, real simulation walk) and a row in `docs/status-report.md`
- [X] T003 [P] Add dependencies in `server/package.json`: `jsrsasign`, `xml-crypto`, `@xmldom/xmldom` (+ types), pin the latest releases (`jsrsasign` ≥ 11.1.x, `xml-crypto` 6.x, `@xmldom/xmldom` latest), run `npm audit` for the three; add the safe-use rule (own documents only; never verify an outside signature; never parse untrusted XML) to the module header and to the architecture test T019; record the justification link to plan.md Complexity Tracking in the commit message
- [X] T004 [P] Extend `server/src/shared/redact.ts` key list (`private_key`, `csid`, `compliance_secret`, `production_secret`, `otp`, `csr`) and add the cases to `server/tests/observability/redact.test.ts`

## Phase 2: Foundational (blocks every story)

- [X] T005 [P] Test first: `server/tests/migrations/clinic-einvoicing.test.ts` — the four tables exist with forced RLS and an `rls_bypass` policy, constraints (one document per invoice+buyer, exactly one of invoice/credit-note id, unique `(unit_id, icv)`), the immutability trigger on signed columns, the permission data step (Owner manage + read, Admin/Accountant read), idempotent re-run, rollback
- [X] T006 Prisma schema `server/prisma/schema.prisma`: enums `EInvoiceEnvironment`, `EInvoiceUnitStatus`, `EInvoiceDocKind`, `EInvoiceBuyerKind`, `EInvoiceDocType`, `EInvoiceDocStatus`, `InsurerShareMode`, `InvoiceEInvoiceMode`; models `EInvoiceSettings`, `EInvoiceUnit`, `EInvoiceDocument`, `EInvoiceAttempt`; `einvoice_mode` on `Invoice` and `CreditNote` (data-model.md)
- [X] T007 Migration `server/prisma/migrations/<timestamp>_clinic_einvoicing/migration.sql` after the latest folder: tables, indexes, `tenant_isolation` + `rls_bypass` policies (shape per `tests/architecture/rls-bypass-migrations.test.ts`), CHECKs, immutability trigger, permission rows + per-organisation grants data step, `-- rollback-safe` note; rollback `server/prisma/rollback/<timestamp>_clinic_einvoicing.sql` (only before the first document)
- [X] T008 [P] Register resource and module: `server/src/config/permissions.ts` (`einvoicing` read/manage and default grants), `server/src/config/modules.ts` (resource → `core.billing`); update `server/tests/rbac/matrix.test.ts` expectations and `server/tests/architecture/auth-matrix.test.ts` route list when routes land
- [X] T009 [P] Classify tables in `server/src/shared/tenant-tables.ts` (planner decision T057: documents and attempts follow the lifecycle with `TENANT_RETENTION_DAYS`, included in the tenant export as the signed XML files plus an index CSV; key and secret columns `NOT_EXPORTED`) and extend `server/tests/architecture/tenant-tables.test.ts` expectations
- [X] T010 [P] Test first: `server/tests/einvoicing/gateway-sandbox.test.ts` — the sandbox `ZatcaGateway` per contracts/gateway.md (OTP accepted/rejected/expired, compliance steps tracked, production CSID only after all checks, report/clear failure modes, duplicate answer)
- [X] T011 Extend `server/src/shared/einvoicing/provider.ts` with the `ZatcaGateway` port and types, and `server/src/shared/einvoicing/sandbox.ts` with the sandbox gateway (keeping `sandboxEInvoicing` and `setSandboxFailure` unchanged); export from `index.ts`
- [X] T012 [P] Test first: `server/tests/einvoicing/csr.test.ts` — key + CSR on secp256k1 with ZATCA's subject fields (research R10 item 1), key never exposed
- [X] T013 Implement `server/src/shared/einvoicing/csr.ts` (jsrsasign) returning `{ privateKeyPem, csrPem }`; sealing happens in the module, not here
- [X] T014 [P] Test first: `server/tests/einvoicing/ubl.test.ts` — vectors for a simplified invoice, a simplified credit note (reference + reason, BR-KSA-17), a citizen line (category Z + `VATEX-SA-HEA` + buyer name + national ID NAT, BR-KSA-25/-49), a standard invoice; totals equal the clinic amounts to the halala; Arabic text preserved; transaction code `0200000` / `0100000`
- [X] T015 Implement `server/src/shared/einvoicing/ubl.ts` — builds the UBL 2.1 XML from an `EInvoiceDocument` plus clinic party / line data (no I/O); amounts and rounding per research R10 item 2
- [X] T016 [P] Test first: `server/tests/einvoicing/xades.test.ts` — hash transform (remove UBLExtensions, QR reference, Signature; C14N; SHA-256; base64), previous-hash chain, ECDSA signature verifies, XAdES-BES block shape, certificate chain included, vector comparison with the SDK sample hash (research R4; if inclusive C14N 1.0 differs, add the C14N 1.1 pass here) — **SDK sample vector still pending: done with the simulation walk (needs the SDK download); internal consistency, attribute-order independence and self-verification are tested
- [X] T017 Implement `server/src/shared/einvoicing/xades.ts` (xml-crypto + @xmldom/xmldom) — `hashOf(xml)`, `sign(xml, key, certificate)`, `qrOf(...)` using the existing `encodeTlv` (tags 1–9, 700-char check; Phase 1 tags 1–5)
- [X] T018 [P] Create the module skeleton `server/src/modules/clinic-einvoice/clinic-einvoice.{routes,controller,service,repository,validator,constants}.ts` and mount in `server/src/app.ts` under `/api/v1/einvoicing` behind the tenant chain; repository functions all take the organisation; add the module to `tests/architecture` Prisma-only-in-repository allow-list as needed
- [X] T019 [P] Test first: `server/tests/architecture/clinic-einvoice.test.ts` — billing/invoice modules never import `clinic-einvoice`; Prisma only in the repository; no DTO carries `private_key_box`, `*_secret_box`, `csr_pem`; `zatca-gateway.ts` imported only by `shared/einvoicing` and the module; the platform modules do not import the clinic module
- [X] T020 Seam file `server/src/shared/einvoice-hooks.ts`: `registerEInvoiceHooks({ beforeIssue, onIssued, onCreditIssued })`, `runBeforeIssue(tx, ctx)`, `runOnIssued(tx, ctx)` — no-ops when nothing registered (CLI, platform, tests of other modules)

**Checkpoint**: schema, permissions, port, builders and seam exist; nothing visible to users yet.

## Phase 3: User Story 1 — The owner connects the clinic to ZATCA (P1)

**Goal**: Owner completes onboarding in the sandbox; failures retry per step. **Independent test**: quickstart steps 1–3.

- [X] T021 [P] [US1] Test first: `server/tests/einvoicing/onboarding.test.ts` — tax details validation (15-digit VAT number, Arabic name, address) before any gateway call; OTP → compliance CSID; checks run; production CSID; failed OTP / expired OTP / pending checks give retryable steps; key stored sealed and absent from every response; non-Owner refused, Accountant reads status only
- [X] T022 [P] [US1] Test first: `server/tests/einvoicing/permissions.test.ts` and `server/tests/einvoicing/isolation.test.ts` — matrix per role for every route (contracts/api.md), two-organisation isolation, suspended clinic read-only, support session read-only
- [X] T023 [US1] Repository `clinic-einvoice.repository.ts`: settings upsert, unit create / update (sealed boxes via `shared/secret-box` with the AAD of data-model.md), status reads, counts
- [X] T024 [US1] Onboarding step machine `clinic-einvoice.onboarding.ts`: `start`, `complianceCsid`, `complianceChecks` (test documents generated by `ubl.ts`/`xades.ts`, never stored as invoices; list follows the gateway's pending list), `productionCsid`, `renew`, `revoke`; environment → gateway selection (sandbox vs zatca; production refuses sandbox unless `ALLOW_SANDBOX_EINVOICING`)
- [X] T025 [US1] Implement `server/src/shared/einvoicing/zatca-gateway.ts` (HTTP gateway per contracts/gateway.md through `timedCall('zatca', …)`, timeouts, error mapping unreachable→throw / 4xx→rejected); unit-tested against recorded fixtures in `server/tests/einvoicing/zatca-gateway.test.ts`
- [X] T026 [US1] Service + controller + validator + routes for `/status`, `/settings`, `/onboarding/*`, `/certificate/renew|revoke`, `/switch` (switch on needs an onboarded unexpired unit); `rateLimit` on `/onboarding/*` and `/certificate/*` (they call an external service with an OTP); audit registry entries in `server/src/modules/audit/audit.registry.ts`; messages in `server/src/config/locales/{en,ar}/translation.json`
- [X] T027 [P] [US1] Client API `client/src/api/einvoicing.ts` and page `client/src/pages/AdminEInvoicing.tsx` (lazy route `/admin/einvoicing` behind `einvoicing:read`, nav entry in `client/src/layout/navigation.ts`), components `client/src/components/einvoicing/{OnboardingSteps,TaxDetailsForm,StatusPanel}.tsx`; locales `en`/`ar` under `einvoicing.*`; help topic `einvoicing`
- [ ] T028 [P] [US1] Client tests `client/src/test/pages/AdminEInvoicing.test.tsx` and `client/src/test/components/einvoicing/OnboardingSteps.test.tsx` — step states, retry of a failed step, Owner vs Accountant view, Arabic

**Checkpoint**: a clinic can be onboarded in the sandbox; nothing is issued differently yet.

## Phase 4: User Story 2 — Every invoice gets a compliant document and QR (P1)

**Goal**: documents and QR at issue, one gapless chain, credit notes, cancel refused. **Independent test**: quickstart steps 4–7.

- [ ] T029 [P] [US2] Test first: `server/tests/einvoicing/chain-concurrency.test.ts` — 1,000 concurrent issues across two desks: ICVs consecutive, each PIH equals the previous hash, no fork, no duplicate; a failing issue leaves no gap (whole transaction rolled back); lock order invoice → unit with the unit lock taken in the LAST block of the transaction; two issues for DIFFERENT patients never wait on each other longer than the document build (assert)
- [X] T030 [P] [US2] Test first: `server/tests/einvoicing/issue-flow.test.ts` — document time equals the invoice's issue instant and no request field can set it (FR-025); issue-and-print work stays within 10 % of the same issue with the switch off (SC-005, coarse bound); cash invoice → one simplified document `pending`; citizen invoice → Z + HEA + national ID, patient pays no VAT as today; non-citizen at the clinic rate; missing national ID refused (`einvoicing.buyer_id_missing`); amount mismatch refused; credit note references the invoice and takes the next place; switch off / no unit → behaves exactly as before (SC-006, golden comparison of the invoice answer); issued invoice cannot be cancelled (D2/D18), draft cancel still works and reserves nothing
- [X] T031 [US2] `clinic-einvoice.gate.ts` (`CertificateGate.decide`) and the FR-029 line check (exempt-for-another-reason lines → `einvoicing.exempt_line_unsupported`, naming the services, surfaced as an Owner/Accountant item) — one module each so the owner's answer changes one file
- [X] T032 [US2] `clinic-einvoice.strategy.ts` with the `InsurerShareStrategy` interface and the `patient_only` implementation (one simplified document for the whole invoice) — built before T033 uses it
- [X] T033 [US2] `clinic-einvoice.documents.ts`: in the LAST block of the caller's transaction, after every other write, take the unit row `FOR UPDATE`, build the document(s) via the strategy, take `icv`/`pih`, build + hash + sign XML, QR, insert, advance `last_icv`/`last_hash`, stamp `einvoice_mode` (data-model rules) on the invoice / credit note; the issue instant is passed in by the invoice service so the printed time equals the XML time; server clock only
- [X] T034 [US2] Register the hooks from the module at boot (`server/src/server.ts`) and call the seam in `server/src/modules/invoice/invoice.service.ts` `issueInvoice` (inside the existing transaction, after the VAT drift check and numbering) and `server/src/modules/invoice/invoice.credit.ts` `createCreditNote`; no import of the module from invoice
- [X] T035 [US2] Invoice detail and list answers: add `einvoice` block and `einvoice_status` filter in `invoice.service.ts` / `invoice.repository.ts` / validators; `GET /documents`, `GET /documents/:id` in the module
- [ ] T036 [P] [US2] Client print: `client/src/reports/InvoiceReport.tsx` and `client/src/reports/CreditNoteReport.tsx` draw the QR (vector, `reports/qr.ts`) — Phase 2 for `phase2`, Phase 1 for `phase1`, a *Test document* mark for sandbox, Arabic text; `client/src/components/einvoicing/EInvoiceChip.tsx` on `Invoice.tsx` and `BillingTab`
- [ ] T037 [P] [US2] Client tests: `client/src/test/reports/InvoiceReport.einvoice.test.tsx`, `client/src/test/components/einvoicing/EInvoiceChip.test.tsx`, `client/src/test/pages/Invoice.einvoice.test.tsx` (chip, QR present, no cancel on issued, credit-note pointer)

## Phase 5: User Story 3 — Reporting within 24 hours without stopping the desk (P1)

**Goal**: background reporting, retries, notices, rejection handling. **Independent test**: quickstart step 8.

- [X] T038 [P] [US3] Test first: `server/tests/einvoicing/report-worker.test.ts` — pending → reported; unavailable → stays pending with growing pauses and never dropped; reject → `rejected` with reason and Owner notice; duplicate answer = reported; notices at 20 h and 24 h once per episode; reports go in ICV order; a down gateway never fails an issue or a payment (FR-020); non-active organisation skipped
- [X] T039 [US3] `clinic-einvoice.report.ts` (`runReportTick(now)`): select due documents per organisation under the Redis lock, report/clear, write `einvoice_attempts`, update status, schedule `next_attempt_at` (5 min, 15 min, 1 h, then hourly), set notice marks, send notices (bell + mail, reader's language, Redis claim) to Owner and Admins
- [X] T040 [US3] `clinic-einvoice.queue.ts`: scheduler `einvoice:tick` every 5 minutes and worker via `instrumentWorker`; register in `server/src/server.ts`; update `server/tests/architecture/queue-registry.test.ts`; CLI `server/src/cli/einvoice-tick.ts [--at <ISO>]` like the other tick CLIs
- [X] T041 [US3] `POST /documents/:id/retry` and the rejection path; `POST /invoices/:id/credit-and-reissue` in `invoice.routes.ts` / `invoice.service.ts` (full credit note + new draft with the same lines, audited)
- [ ] T042 [P] [US3] Client: rejection and pending banners on the invoice, *Credit and reissue* action, notices in the bell (locales), tests `client/src/test/components/einvoicing/RejectionBanner.test.tsx`

## Phase 6: User Story 4 — The owner sees where the clinic stands (P2)

- [ ] T056 [P] [US4] Test first: `server/tests/einvoicing/no-secret-leak.test.ts` — no private key, secret, OTP or CSR in any API answer, log line, audit entry, or tenant export of a clinic that completed onboarding (SC-007, FR-004, FR-024)
- [ ] T043 [P] [US4] Test first: `server/tests/einvoicing/status.test.ts` — counts match the list, oldest pending age, last number, certificate days left, 30-day notice flag, XML download audited and limited to Owner/Accountant, no secret anywhere
- [X] T044 [US4] `/documents/:id/xml` (via `fileResponse`) and status aggregates in the service/repository; certificate-expiry notice (30 and 7 days) on the billing screens
- [ ] T045 [P] [US4] Client `DocumentsTable.tsx`, `CertificateNotice.tsx`, a *Needs attention* list on the status panel (invoices blocked by an exempt line, FR-029 — naming the service — and missing buyer IDs, for Owner and Accountant), the invoice-list status filter in `client/src/pages/Invoices.tsx`; tests `client/src/test/components/einvoicing/{DocumentsTable,CertificateNotice}.test.tsx`

## Phase 7: User Story 6 — Switching on and off, and the time before onboarding (P2)

- [ ] T046 [P] [US6] Test first: `server/tests/einvoicing/switch.test.ts` — a credit note on a `phase1` or `none` invoice is `phase1`; invoices before onboarding stay `none`/`phase1` per the data-model rule, carry no ZATCA status, never reported (Q2); switch off → new invoices Phase 1 with the warning flag; switch on again continues the chain with the right PIH; emergency switch (Q4 recommended) audited and Owner-only; blocked issue without a valid certificate and no emergency
- [ ] T047 [US6] Implement `PUT /switch` and `PUT /emergency` behaviours and the Phase 1 issue path (basic QR, `einvoice_mode = phase1`, non-compliance warning in the invoice answer for Owner)
- [ ] T048 [P] [US6] Client: *Issued before e-invoicing* label, non-compliance warning, emergency switch UI; tests

## Phase 8: User Story 5 — Insurance bills (P2, gated by Open decision A)

- [ ] T049 [P] [US5] Test first: `server/tests/einvoicing/insurer-split.test.ts` — `split` makes one standard document for the insurer share and one simplified for the patient share, each with its own chain place and credit-note rules; insurer VAT number required; the setting switches modes without touching other code; **written but kept `skip`ped until the owner decides**
- [ ] T050 [US5] `split` strategy; standard-invoice clearance right after commit (5 s budget) and the print block until cleared (FR-021); `insurance_companies` needs a VAT-number field (small migration, additive) and the UI to enter it
- [ ] T051 [P] [US5] Client: insurer copy shows *Awaiting clearance* and cannot print until cleared; tests

## Phase 9: Polish and gate

- [ ] T052 [P] Locale parity and keys: `en`/`ar` for server and client (locale tests), Arabic print review of QR and the test-document mark
- [X] T053 [P] Docs: `CLAUDE.md` module block, `docs/operations/einvoicing.md` runbook (onboarding, renewal, 24-hour backlog, late-report form, emergency switch), `docs/status-report.md`, `docs/todo-later.md` (owner items: A, Q4, real simulation walk, VAT-number entry), spec v1.63 header
- [X] T057 Tax-document retention (planner decision 2026-11-03): add `einvoice_documents` (signed XML files + index CSV) to the tenant export; the deletion confirmation tells the Owner that the clinic, as the taxpayer, must keep the archive for the statutory period (cite the VAT Implementing Regulations retention article, number verified); on deletion follow the existing lifecycle (`TENANT_RETENTION_DAYS`); no separate platform store; key and secret columns stay `NOT_EXPORTED`; tests in the lifecycle and export suites; add counsel item L-4 (must the platform keep copies for the clinic?) to `docs/todo-later.md`
- [ ] T058 [P] [US2] Test first: `server/tests/einvoicing/onboarding-isolation.test.ts` — compliance-check documents are signed with the compliance certificate, use their own counter, and leave `einvoice_units.last_icv` / `last_hash` and the document table untouched
- [ ] T059 [P] [US2] Test first: `server/tests/einvoicing/desk-blockers.test.ts` — Today card, check-in and payment-dialog answers carry `einvoice_blockers` (citizen exemption without national ID, services that cannot be e-invoiced) only in an onboarded clinic; a refused issue's error names the blocker and the ways forward; *Admit unpaid* still works; a clinic without the feature gets no new fields
- [ ] T060 [US2] Server: `einvoice_blockers` on the Today card fields, the check-in answer and the invoice/payment preview in `invoice.hooks.ts` / `appointment` card read through the `shared/einvoice-hooks.ts` seam (registered by the module; billing never imports it); refusals (`einvoicing.buyer_id_missing`, `exempt_line_unsupported`, `certificate_not_valid`, `amount_mismatch`) carry `details: { fix: [...] }`
- [ ] T061 [P] [US2] Client: Today card chip and message, `WalkInCheckInDialog` / `PaymentDialog` notice with a link to the patient, and the refused-issue toast pointing to *Admit unpaid* / *Fix patient*; locales `en`/`ar`; tests `client/src/test/components/einvoicing/DeskBlockers.test.tsx`
- [ ] T062 [P] [US2] Print gap audit and test: compare `client/src/reports/InvoiceReport.tsx` and `CreditNoteReport.tsx` with FR-033 (Annex 2 visible fields). Known gaps today: title reads *Invoice* not *Simplified Tax Invoice / فاتورة ضريبية مبسطة* (credit note *Credit Note / إشعار دائن*); no seller VAT number or address block; no buyer national ID or buyer name on citizen lines; no *inclusive of VAT* statement per line; no taxable amount per rate or exemption; no *Amount includes VAT* statement; no *Tax treatment* narration for zero-rated lines; credit note lacks the original invoice number and the reason; the print must always include Arabic (bilingual) for e-invoicing clinics — write the failing test per field first
- [ ] T063 [US2] *(partly built 2026-11-03: bilingual title, seller block with name / address / VAT number, issue date-time, includes-VAT statement, Phase 2 QR, test-document mark, credit note title; still open: buyer block for citizens, per-line VAT statement, taxable amount per rate, Phase 1 QR, snapshot test)* Implement the gaps from T062 in `InvoiceReport.tsx`, `CreditNoteReport.tsx` and `ReportDocument` (bilingual title, seller block from the e-invoicing settings, buyer block, line statements, totals per rate, narration), Phase 1 and Phase 2 variants, and the Arabic-always rule for e-invoicing clinics; clinics that have not entered e-invoicing settings keep today's print byte for byte (snapshot test)
- [ ] T054 Gate per quickstart.md: server typecheck, one Jest file per process over `tests/einvoicing`, `tests/migrations`, `tests/architecture`, `tests/rbac`, `tests/billing`, `tests/invoice*`; client typecheck, 4 Vitest shards, lint, `build:check`; red-first record on master's logic for T029/T030/T038/T046; report to the planner (Lane 3)
- [ ] T055 Record the real simulation walk (quickstart §3) when the planner or owner has done it; close research R10 items in `research.md`

## Dependencies and order

- Setup (T001–T004) → Foundational (T005–T020) → stories. T001 (spec amendment) precedes all code.
- US1 needs T006–T013, T018–T026; US2 needs US1's repository and T014–T017, T020, T029–T035; US3 needs US2's documents; US4 needs US2/US3; US6 needs US2; US5 needs US2 and the owner's decision.
- Within a story: test task → implementation → client.
- Parallel: T002–T004, T008–T010, T012, T014, T016, T019 are independent files.

## Implementation strategy

1. **MVP**: Phases 1–5 (onboarding, documents + chain + print, reporting) — a clinic can be compliant for cash and non-insurance patients, switch off by default.
2. Then US4 and US6 (visibility, switch / emergency), each independently releasable.
3. US5 only after the owner answers Open decision A; the seam means the answer changes `clinic-einvoice.strategy.ts` and the default setting.
4. Real ZATCA contact only in the simulation walk (T055), never in automated tests.
