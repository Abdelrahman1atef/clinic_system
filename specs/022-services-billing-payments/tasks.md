---
description: "Task list for 022 billing and payments"
---

# Tasks: Billing and Payments

**Input**: `specs/022-services-billing-payments/` — plan.md, spec.md (clarified 2026-10-01), research.md (R1–R14),
data-model.md, contracts/endpoints.md, contracts/ui.md, quickstart.md. MVP **v1.17** (`917406f`).

**Tests**: required (constitution IX); write each story's tests first and see them fail.

**Constraints**: 021 implemented and merged first; one server Jest run at a time; every string in en/ar; kit
components and tokens only; every new route added to `CONTRACT` (auth matrix) and `ROUTES` (§20 replay) in the task
that creates it; money in integer cents through `billing-math.ts`; tests creating patients send `gender`,
`date_of_birth` and (for VAT) `nationality`.

**State on 2026-10-06**: 021 is implemented and merged into `master`, and `master` is merged into this branch (merge
of 2026-10-06), so the "take the finished 021" part of T001 is done. Every task below was re-checked against 021 *as
implemented*. research.md (header and R4, R5, R7–R14) records the code facts and the file:line seams. MVP §9 rule
numbers: the visit category is **§9 rule 23** and *close the case* is rule 24. The billing migration comes after
021's last migration, `20261006083320_clinical_exchange`.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [ ] T001 Baseline: confirm `master` is still merged into `022-services-billing-payments` (merge it again if
  `master` moved); server and client suites, lint and build green; record `services.status` values in the dev
  database (for the data step) in the scratchpad.

## Phase 2: Foundational

- [ ] T002 [P] `server/tests/billing/math.test.ts` + `client/src/test/components/billing/math.test.ts` over
  `server/tests/fixtures/billing-reference.json` (+ client copy): cash, discount, insurance, medication co-pay,
  expired card → cash, citizen exemption on/off, VAT-exempt line, rounding cent to the patient, invoice discount on
  the patient share, a manual line discount applied before the discount coverage, statuses after payment / refund /
  credit / overdue.
- [ ] T003 [P] `server/tests/billing/sequence.test.ts`: `nextSequenceTx` rolls back with its transaction; 20 parallel
  issues give 20 consecutive numbers with no gaps (SC-003); a yearly name (`invoice:YYYY`) restarts at 00001 in a
  new year of the organisation time zone, while `payment` keeps counting.
- [ ] T004 Migration `billing` [data-model]: enums `ServiceStatus` "active, inactive", `LineKind`, `InvoiceStatus`,
  `DiscountType`, `PaymentMethod` (incl. `insurance`), `PaymentStatus`, `PaymentKind`, `VatExemptReason`,
  `InsurerPaymentMethod`; `services` rename `price`
  → `default_price`, `status` text → enum (data step "'active' → active, else inactive"), new columns incl.
  `organization_id` backfilled from the branch and partial UNIQUE `(organization_id, code)`; organisation billing
  columns (`vat_rate DEFAULT 15`, `vat_exempt_citizens DEFAULT true`, fees `DEFAULT 0`, `payment_terms_days DEFAULT
  0 CHECK 0–365`); user fee columns; tables `service_categories`, `invoices` (partial UNIQUE `(encounter_id) WHERE
  status <> 'cancelled'`), `invoice_items`, `payments`, `credit_notes`, `insurer_payments`,
  `insurer_payment_allocations` with the data-model indexes; run `npm run prisma:migrate -- --name billing`.
- [ ] T005 `server/src/shared/billing-math.ts` (cents: `lineShares`, `taxOf`, `invoiceTotals`, `statusOf`,
  `consultationFee`) and the line-by-line mirror `client/src/components/billing/math.ts` [R1].
- [ ] T006 `nextSequenceTx(tx, org, name)` in `server/src/shared/sequence.ts` [R6]; `onEncounterCompleted` +
  `runEncounterCompleted` in `server/src/shared/clinical-hooks.ts` (errors logged and swallowed, handler results
  merged), called from `completeEncounter` (`encounter.service.ts:354`, no transaction) after the status update and
  the appointment transition, its result spread into the response [R4]; a test in
  `server/tests/encounters/` that a throwing handler leaves the visit completed.
- [ ] T007 [P] Locale scaffolding (namespaces of ui.md) in client and server `{en,ar}`; sidebar section `nav.billing`
  in `client/src/layout/navigation.ts` `NAV_SECTIONS`; update existing service reads/tests for `default_price` and the
  status enum (`server/src/modules/service/*` incl. `service.seed.ts`, `client/src/api/services.ts`,
  `ProcedureDialog`, `PlannedProcedureDialog`); `client/src/utils/money.ts` `formatMoney` + test; `currency` in the
  login / restore payload's `user.organization` (server auth module + `client/src/api/auth.ts`) [R14].

## Phase 3: US1 — The clinic keeps its price list (P1)

- [ ] T008 [P] [US1] `server/tests/billing/services.test.ts`: create/update/deactivate, code unique per organisation
  (409), inactive hidden from lists unless `include_inactive`, categories CRUD with unique name, billing settings and
  provider fees (Services Write = Owner/Admin; receptionist 403; non-provider fees 422), audits.
- [ ] T009 [P] [US1] `client/src/test/pages/{AdminServices,AdminBillingSettings}.test.tsx`.
- [ ] T010 [US1] `service` module write routes + `service-category` module + `GET/PUT /billing-settings` (returns
  organisation `currency`, `tax_id` and the branch `country`) + `PUT /users/:id/fees` (`User.is_provider`)
  (validators, services, repositories, auth matrix/§20 replay); `audit.registry.ts` entries for `services` (none
  today), `service-categories`, `billing-settings`, `users/:id/fees`, with the `model` union widened [R2, R3, R13].
- [ ] T011 [US1] `pages/AdminServices.tsx` (services + categories), `pages/AdminBillingSettings.tsx` (settings +
  provider fees), routes, admin navigation; locale `services.*`, `billingSettings.*`.

## Phase 4: US2 + US4 — Invoice a visit, with the coverage split (P1)

- [ ] T012 [P] [US2] `server/tests/billing/invoice-from-visit.test.ts`: automatic draft on completion (provider fee,
  default fee, follow-up fee 0 → no line, completed procedures only, items already invoiced skipped), completion
  never blocked by a billing error, idempotent `POST /encounters/:id/invoice` (concurrent → one invoice), re-completion
  refreshes a draft only, manual draft, line edits only on drafts, issue numbering `INV-YYYY-00001` and due date,
  zero total → paid, cancel with reason, cancel with payments → 409, completion response `invoice_id`, Today card
  field `invoice` present with `invoices:read` and `null` without (assistant); §21 Billing #13 — a provider fee and
  the VAT rate changed after a draft was prepared leave the draft's lines as they were until
  `POST /invoices/:id/refresh`, which picks up the new values, and never change an issued invoice; new invoices of an
  inactive or deceased patient (manual, visit, plan) → 409 `errors.patient_inactive` and the automatic draft is
  skipped.
- [ ] T013 [P] [US4] `server/tests/billing/coverage-split.test.ts`: snapshot on the encounter day, insurance shares
  incl. medication co-pay, discount file type, expired card → cash + warning, citizen exemption and missing
  nationality warning, snapshot unchanged after issue when coverage changes, refresh while draft.
- [ ] T014 [P] [US2] `server/tests/billing/invoice-state-machine.test.ts`: every transition of data-model §State
  machine and every refusal.
- [ ] T015 [P] [US2] `client/src/test/pages/Invoice.test.tsx` (draft editor, shares, warnings, issue, cancel) and
  `Invoices.test.tsx` (filters, list); `NextStepsPanel` *Open invoice*, visit header *Open / Create invoice*,
  `TodayCard` invoice chip and actions tests.
- [ ] T016 [US2] `invoice` module: prepare from encounter (R5) registered on `onEncounterCompleted` (returns
  `{ invoice_id }`), manual draft, items CRUD, refresh, issue (lock + `nextSequenceTx`), cancel;
  `POST /encounters/:id/invoice`; list/detail with doctor summary scope (auth matrix/§20 replay; registry audits for
  `invoices`, `invoice-items`; service-recorded audit for the automatic draft, added to the self-audited types);
  `registerTodayCardField` `invoice` (grant checked inside `load`) [R11].
- [ ] T017 [US4] `coverageOn(patientId, organizationId, day)` in `patient.coverage.service.ts` (+ repository `findOn`,
  half-open `valid_from ≤ day < valid_to`, newest first) with its own test; coverage snapshot and shares through it,
  `coverageStatus` for expiry, `Patient.nationality` and `Branch.country`; warnings `billing.card_expired`,
  `billing.no_nationality`.
- [ ] T018 [US2] Client: `api/invoices.ts`, `pages/Invoices.tsx`, `pages/Invoice.tsx` (lazy routes in `App.tsx`
  behind `RequirePermission`), `NextStepsPanel.tsx` *Open invoice* (from the completion response's `invoice_id`),
  visit `PageHeader` *Open invoice* / *Create invoice* (`pages/Encounter.tsx`), `TodayCard.tsx` invoice chip with
  *Open / Create invoice* on completed cards (field `invoice` from T016); locale `invoice.*`.

## Phase 5: US3 — Payments (P1)

- [ ] T019 [P] [US3] `server/tests/billing/payments.test.ts`: allowed statuses, ≤ patient balance (§21 #1), status
  updates, cancelled invoice refused (§12 rule 8), numbering `PAY-00001`, methods (`insurance` refused — rule 18),
  a payment on an existing invoice of an inactive patient allowed, audit, permissions.
- [ ] T020 [P] [US3] `client/src/test/components/billing/PaymentDialog.test.tsx` (amount pre-filled with the balance,
  method `cash` pre-selected, *Save* in one click, receipt print offered in the same dialog).
- [ ] T021 [US3] `payment` module `POST /invoices/:id/payments`, `GET /payments` (lock, checks, registry audit
  `payments`, auth matrix/§20 replay); report kinds `invoice`, `receipt`, `credit_note`, `statement` added to
  `REPORT_KINDS` / `REPORT_KIND_PERMISSION` (`clinical-exchange.constants.ts`) with a report-event test per kind [R12].
- [ ] T022 [US3] `PaymentDialog` (opened from the invoice, the hub and the `TodayCard` completed cards),
  `pages/Payments.tsx`; `ReportDocument` optional organisation header (name, logo data URL from
  `organizationsApi.fetchLogo`, `tax_id`) with a builder test; `reports/{InvoiceReport,ReceiptReport}.tsx` opened
  through `ReportMenu` (client `ReportKind` union extended); locale `payment.*`.

## Phase 6: US5 — Everyone sees what the patient owes (P1)

- [ ] T023 [P] [US5] `server/tests/billing/balance.test.ts`: `GET /patients/:id/balance` and `/outstanding` figures,
  `invoices:read` required (assistant 403 — was `patients:read`), doctor summary only, summary source `balance` in
  the hub summary; replace the placeholder assertion in `server/tests/patients/timeline-duplicates.test.ts:116`.
- [ ] T024 [P] [US5] Client tests: hub header chip (+ `Popover` insurer pending, click opens the *Billing* tab),
  pre-visit card debt, Overview card, `BillingTab` (*Create invoice*, *Record payment*, doctor summary view without
  payment rows or actions) and the `billing` hub tab gate, booking warning.
- [ ] T025 [US5] `patientBillingRoutes` (`/patients/:id/balance`, `/outstanding`, `invoices:read`) mounted before the
  patient router; remove the placeholder route and service (`patient.routes.ts:37`, `patient.service.ts:263-266`);
  update the auth matrix and §20 replay entries; `registerSummarySource` `balance` [R11].
- [ ] T026 [US5] `BalanceChip` in `PatientHubHeader.tsx` (`:325` slot), new Overview card in `OverviewTab.tsx`, hub tab
  `billing` (`hubTabs.ts` + `PatientHub.tsx`) with `BillingTab` (*Create invoice* → `POST /invoices` and open the
  draft, *Record payment* per open invoice, + `StatementReport`; doctor summary view), `PreVisitPanel` balance read →
  `PatientCard` `balance` prop, `BookAppointmentDialog` `Alert`; replace the client `Balance` type / `balance()` in
  `api/patients.ts`; `PatientSummary.balance`; locale `billing.*`.

**Checkpoint**: P1 complete — quickstart 1–7.

## Phase 7: US6 — Invoice a treatment plan (P2)

- [ ] T027 [P] [US6] `server/tests/billing/plan-invoices.test.ts`: scopes plan/phase/items at accepted prices, plan
  status gate, skipped already-invoiced items, visit invoice skips plan-invoiced items and vice versa,
  `GET /treatment-plans/:id/invoices` billed/paid/remaining (assistant 403), several invoices per plan (§21 #6), a plan
  amended after part of it was invoiced (invoiced items stay on their invoices, the amendment's new items are
  invoiceable).
- [ ] T028 [US6] `POST` and `GET /treatment-plans/:id/invoices` in billing, mounted before the treatment-plan router,
  reading the plan through `treatmentPlanService.getPlan` (auth matrix/§20 replay) [R9].
- [ ] T029 [US6] `PlanInvoiceDialog` opened from an *Invoice plan…* header action on `pages/TreatmentPlan.tsx`
  (`invoices:create`), plan page `StatCard`s from `GET /treatment-plans/:id/invoices` (only with `invoices:read`),
  with a page test.

## Phase 8: US7 — Refunds, cancellations, credit notes (P2)

- [ ] T030 [P] [US7] `server/tests/billing/refunds-credits.test.ts`: refund ≤ remaining (§21 #2), a refund on an
  insured invoice changes only the patient share's paid amount (the insurer balance is untouched), status after refunds,
  `refunded` rule, credit note per share ≤ remaining, `CN-YYYY-00001`, cancelling a procedure of a reopened visit
  whose invoice is issued returns `warnings` with `billing.credit_note_suggested` (§21 #5), discount > line refused
  (§21 #4).
- [ ] T031 [US7] `POST /payments/:id/refund`; `POST/GET /invoices/:id/credit-notes`; billing `beforeProcedureSave`
  handler returning `{ warnings: ['billing.credit_note_suggested'] }` (auth matrix/§20 replay) [R8].
- [ ] T032 [US7] `RefundDialog` (row action on `Payments.tsx` and on each payment in `Invoice.tsx`, `payments:refund`,
  refundable amount pre-filled), `CreditNoteDialog` (*Credit note* on `Invoice.tsx`), `CreditNoteReport` (`ReportMenu`
  on each credit-note row), `ProcedureDialog` prompt when the save response's `warnings` carry the key — *Create
  credit note* with the procedure and invoice pre-chosen only with `can('invoices','update')`, otherwise an `Alert`
  pointing to the accounts desk; component tests for the three dialogs and the prompt; locale `creditNote.*`.

## Phase 9: US8 — Insurance receivables (P2)

- [ ] T033 [P] [US8] `server/tests/billing/insurer.test.ts`: receivables and ageing, allocations Σ ≤ amount and each ≤
  insurer balance, statuses after insurer payment, `IP-00001`, permissions.
- [ ] T034 [US8] `insurer-payment` module + receivables route mounted before the insurance-companies router (registry
  audit `insurer-payments`, auth matrix/§20 replay).
- [ ] T035 [US8] `pages/InsurerReceivables.tsx` (sidebar *Receivables*), `InsurerPaymentDialog` from *Record insurer
  payment* with the selected company's open invoices pre-listed, with a page test; locale `receivables.*`.

## Phase 10: US9 — Overdue and the daily cash summary (P2)

- [ ] T036 [P] [US9] `server/tests/billing/overdue-cash.test.ts`: lazy and job overdue, overdue → paid, cash summary by
  method and receiver with refunds apart.
- [ ] T037 [US9] Overdue marking on read/list (per-organisation local date) + `modules/billing/billing.queue.ts`:
  the first repeatable job (`upsertJobScheduler('billing:overdue', hourly)`, worker calling `markOverdue`), started and
  closed in `server.ts` beside the audit worker, never under Jest; `GET /billing/cash-summary` [R7].
- [ ] T038 [US9] `pages/CashSummary.tsx` (sidebar *Cash summary*; print through `renderPdfBlob`, no report event) with
  a page test; overdue filter in `Invoices.tsx`; locale `cashSummary.*`.

## Phase 11: US10 — A doctor sees their own income (P2)

- [ ] T039 [P] [US10] `server/tests/billing/provider-income.test.ts`: billed by issue date, collected by payment date,
  by day and service, doctor own only (403 others), accountant any.
- [ ] T040 [US10] `GET /billing/provider-income` (auth matrix/§20 replay).
- [ ] T041 [US10] `pages/MyIncome.tsx` (route `/billing/income`), *My income* button on
  `components/dashboard/MyCard.tsx` (providers with `invoices:read`; not `patients/DoctorCard.tsx`) and the
  `nav.billing` item *Provider income* (`invoices:read`) so Owner, Admin and Accountant reach it too; tests for the
  page (doctor locked to self, provider `Select` for others), the button and the nav item; locale `income.*`.

## Phase 12: Polish

- [ ] T042 Full suites, lint, build; migration rehearsal on a copy of the dev DB (status data step, price rename).
- [ ] T043 [P] en/ar parity, token/raw-tag guards, §20 replay, auth matrix; PDF timing (SC-005).
- [ ] T044 Quickstart walk 1–12 in English and Arabic as each role; count the clicks of every flow in the ui.md *Step
  counts* table (SC-001 = 4 clicks + the amount) and confirm every page and dialog is reachable from its entry point
  (rules §6a) — a miss is fixed in this task, not deferred.
- [ ] T045 Docs: tick Phase 4 in `phases.md`, `docs/status-report.md`, `CLAUDE.md` structure, constitution Known
  drift "Service status" retired (PATCH via `/speckit-constitution`), `specs/README.md` 022 row.
- [ ] T046 Commit, merge into `master` with `--no-ff`, push — only when the owner runs `/speckit-implement`.

## Dependencies & Execution Order

- Setup → Foundational (T002–T007) → US1 → US2+US4 (one code path) → US3 → US5 → P2 stories (US6–US10, any order
  after US3; US7 needs US3; US8 needs US4) → Polish.
- 021 is merged (coverage, visit category, summary and Today-card seams, report pipeline, dashboard cards).

## Parallel Examples

- T002, T003 together; T008–T009; T012–T015; T019–T020; T023–T024; the P2 test tasks T027, T030, T033, T036, T039.

## Implementation Strategy

1. MVP = Foundational + US1 + US2/US4 + US3 (invoice and get paid for a visit).
2. Add US5 (balance everywhere) → P1 complete.
3. P2 stories as separate increments.
4. Stop after `/speckit-analyze`; the owner starts `/speckit-implement`.
