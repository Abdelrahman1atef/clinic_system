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

**State on 2026-10-01**: 020 (front-desk intake, MVP v1.15) is merged into `master` and reaches this branch through
021 (merge `d2cbf3a`). 021 is still being implemented on its branch; this branch must take the finished 021 again
(`git merge 021-clinical-depth-patient-hub`, or `master` once 021 is merged there) before T001. MVP §9 rule numbers
moved: the v1.16 visit category is **§9 rule 23** (was 20) and *close the case* is rule 24 (was 21). Migrations
created here come after 020's `20261001113728_visit_intake` and after every 021 migration.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [ ] T001 Baseline: 021 merged into `022-services-billing-payments`; suites green; record `services.status` values in
  the dev database (for the data step) in the scratchpad.

## Phase 2: Foundational

- [ ] T002 [P] `server/tests/billing/math.test.ts` + `client/src/test/components/billing/math.test.ts` over
  `server/tests/fixtures/billing-reference.json` (+ client copy): cash, discount, insurance, medication co-pay,
  expired card → cash, citizen exemption on/off, VAT-exempt line, rounding cent to the patient, invoice discount on
  the patient share, statuses after payment / refund / credit / overdue.
- [ ] T003 [P] `server/tests/billing/sequence.test.ts`: `nextSequenceTx` rolls back with its transaction; 20 parallel
  issues give 20 consecutive numbers with no gaps (SC-003).
- [ ] T004 Migration `billing` [data-model]: enums `ServiceStatus` "active, inactive", `LineKind`, `InvoiceStatus`,
  `DiscountType`, `PaymentMethod`, `PaymentKind`, `VatExemptReason`, `InsurerPaymentMethod`; `services` rename `price`
  → `default_price`, `status` text → enum (data step "'active' → active, else inactive"), new columns incl.
  `organization_id` backfilled from the branch and partial UNIQUE `(organization_id, code)`; organisation billing
  columns (`vat_rate DEFAULT 15`, `vat_exempt_citizens DEFAULT true`, fees `DEFAULT 0`, `payment_terms_days DEFAULT
  0 CHECK 0–365`); user fee columns; tables `service_categories`, `invoices` (partial UNIQUE `(encounter_id) WHERE
  status <> 'cancelled'`), `invoice_items`, `payments`, `credit_notes`, `insurer_payments`,
  `insurer_payment_allocations` with the data-model indexes; run `npm run prisma:migrate -- --name billing`.
- [ ] T005 `server/src/shared/billing-math.ts` (cents: `lineShares`, `taxOf`, `invoiceTotals`, `statusOf`,
  `consultationFee`) and the line-by-line mirror `client/src/components/billing/math.ts` [R1].
- [ ] T006 `nextSequenceTx(tx, org, name)` in `server/src/shared/sequence.ts` [R6]; `onEncounterCompleted` in
  `server/src/shared/clinical-hooks.ts`, called from `completeEncounter` after commit [R4].
- [ ] T007 [P] Locale scaffolding (namespaces of ui.md) in client and server `{en,ar}`; sidebar *Billing* group shell
  in `client/src/layout/navigation.ts`; update existing service reads/tests for `default_price` and the status enum
  (`server/src/modules/service/*`, `client/src/api/services.ts`, procedure and plan dialogs).

## Phase 3: US1 — The clinic keeps its price list (P1)

- [ ] T008 [P] [US1] `server/tests/billing/services.test.ts`: create/update/deactivate, code unique per organisation
  (409), inactive hidden from lists unless `include_inactive`, categories CRUD with unique name, billing settings and
  provider fees (Services Write = Owner/Admin; receptionist 403; non-provider fees 422), audits.
- [ ] T009 [P] [US1] `client/src/test/pages/{AdminServices,AdminBillingSettings}.test.tsx`.
- [ ] T010 [US1] `service` module write routes + `service-category` module + `GET/PUT /billing-settings` +
  `PUT /users/:id/fees` (validators, services, repositories, registry audit, auth matrix/§20 replay) [R2, R3].
- [ ] T011 [US1] `pages/AdminServices.tsx` (services + categories), `pages/AdminBillingSettings.tsx` (settings +
  provider fees), routes, admin navigation; locale `services.*`, `billingSettings.*`.

## Phase 4: US2 + US4 — Invoice a visit, with the coverage split (P1)

- [ ] T012 [P] [US2] `server/tests/billing/invoice-from-visit.test.ts`: automatic draft on completion (provider fee,
  default fee, follow-up fee 0 → no line, completed procedures only, items already invoiced skipped), completion
  never blocked by a billing error, idempotent `POST /encounters/:id/invoice` (concurrent → one invoice), re-completion
  refreshes a draft only, manual draft, line edits only on drafts, issue numbering `INV-YYYY-00001` and due date,
  zero total → paid, cancel with reason, cancel with payments → 409.
- [ ] T013 [P] [US4] `server/tests/billing/coverage-split.test.ts`: snapshot on the encounter day, insurance shares
  incl. medication co-pay, discount file type, expired card → cash + warning, citizen exemption and missing
  nationality warning, snapshot unchanged after issue when coverage changes, refresh while draft.
- [ ] T014 [P] [US2] `server/tests/billing/invoice-state-machine.test.ts`: every transition of data-model §State
  machine and every refusal.
- [ ] T015 [P] [US2] `client/src/test/pages/Invoice.test.tsx` (draft editor, shares, warnings, issue, cancel) and
  `Invoices.test.tsx` (filters, list), *Next steps* / dashboard *Open invoice* tests.
- [ ] T016 [US2] `invoice` module: prepare from encounter (R5) registered on `onEncounterCompleted`, manual draft,
  items CRUD, refresh, issue (lock + `nextSequenceTx`), cancel; `POST /encounters/:id/invoice`; list/detail with
  doctor summary scope (auth matrix/§20 replay; registry audits; service-recorded audit for the automatic draft).
- [ ] T017 [US4] Coverage snapshot and shares through 021's coverage read helper, patient nationality and branch
  country; warnings `billing.card_expired`, `billing.no_nationality`.
- [ ] T018 [US2] Client: `api/invoices.ts`, `pages/Invoices.tsx`, `pages/Invoice.tsx`, visit *Next steps* *Open
  invoice* / *Create invoice*, dashboard *Done* card invoice chip; locale `invoice.*`.

## Phase 5: US3 — Payments (P1)

- [ ] T019 [P] [US3] `server/tests/billing/payments.test.ts`: allowed statuses, ≤ patient balance (§21 #1), status
  updates, cancelled invoice refused (§12 rule 8), numbering `PAY-00001`, methods, audit, permissions.
- [ ] T020 [P] [US3] `client/src/test/components/billing/PaymentDialog.test.tsx` (pre-filled balance, receipt print).
- [ ] T021 [US3] `payment` module `POST /invoices/:id/payments`, `GET /payments` (lock, checks, auth matrix/§20 replay).
- [ ] T022 [US3] `PaymentDialog` (opened from the invoice, the hub and the dashboard *Done* cards), `pages/Payments.tsx`, `reports/{InvoiceReport,ReceiptReport}.tsx` (021 pipeline,
  report events `invoice`/`receipt`); locale `payment.*`.

## Phase 6: US5 — Everyone sees what the patient owes (P1)

- [ ] T023 [P] [US5] `server/tests/billing/balance.test.ts`: `GET /patients/:id/balance` and `/outstanding` figures,
  doctor summary only, summary source `balance` in the hub summary.
- [ ] T024 [P] [US5] Client tests: hub header chip, pre-visit card debt, Overview card, `BillingTab`, booking warning.
- [ ] T025 [US5] Balance endpoints replacing the placeholder (`patient.service.ts:209`); summary source `balance`;
  Today *Done* cards `invoice` field.
- [ ] T026 [US5] `BalanceChip`, pre-visit debt, Overview card, `BillingTab` (+ `StatementReport`), booking dialog
  `Alert`; locale `billing.*`.

**Checkpoint**: P1 complete — quickstart 1–7.

## Phase 7: US6 — Invoice a treatment plan (P2)

- [ ] T027 [P] [US6] `server/tests/billing/plan-invoices.test.ts`: scopes plan/phase/items at accepted prices, plan
  status gate, skipped already-invoiced items, visit invoice skips plan-invoiced items and vice versa, plan summary
  billed/paid/remaining, several invoices per plan (§21 #6).
- [ ] T028 [US6] `POST /treatment-plans/:id/invoices` + plan summary function registered by billing (auth matrix/§20).
- [ ] T029 [US6] `PlanInvoiceDialog`, plan page `StatCard`s.

## Phase 8: US7 — Refunds, cancellations, credit notes (P2)

- [ ] T030 [P] [US7] `server/tests/billing/refunds-credits.test.ts`: refund ≤ remaining (§21 #2), status after refunds,
  `refunded` rule, credit note per share ≤ remaining, `CN-YYYY-00001`, procedure cancellation suggests a credit note
  (§21 #5), discount > line refused (§21 #4).
- [ ] T031 [US7] `POST /payments/:id/refund`; `POST/GET /invoices/:id/credit-notes`; procedure hook returning
  `billing.credit_note_suggested` (auth matrix/§20 replay).
- [ ] T032 [US7] `RefundDialog`, `CreditNoteDialog`, `CreditNoteReport`, procedure dialog prompt; locale `creditNote.*`.

## Phase 9: US8 — Insurance receivables (P2)

- [ ] T033 [P] [US8] `server/tests/billing/insurer.test.ts`: receivables and ageing, allocations Σ ≤ amount and each ≤
  insurer balance, statuses after insurer payment, `IP-00001`, permissions.
- [ ] T034 [US8] `insurer-payment` module + receivables route (auth matrix/§20 replay).
- [ ] T035 [US8] `pages/InsurerReceivables.tsx`, `InsurerPaymentDialog`; locale `receivables.*`.

## Phase 10: US9 — Overdue and the daily cash summary (P2)

- [ ] T036 [P] [US9] `server/tests/billing/overdue-cash.test.ts`: lazy and job overdue, overdue → paid, cash summary by
  method and receiver with refunds apart.
- [ ] T037 [US9] Overdue marking on read/list + BullMQ repeatable `billing:overdue`; `GET /billing/cash-summary`.
- [ ] T038 [US9] `pages/CashSummary.tsx` (+ print); overdue filter in `Invoices.tsx`; locale `cashSummary.*`.

## Phase 11: US10 — A doctor sees their own income (P2)

- [ ] T039 [P] [US10] `server/tests/billing/provider-income.test.ts`: billed by issue date, collected by payment date,
  by day and service, doctor own only (403 others), accountant any.
- [ ] T040 [US10] `GET /billing/provider-income` (auth matrix/§20 replay).
- [ ] T041 [US10] `pages/MyIncome.tsx`, doctor card *My income* button (021 `MyCard`); locale `income.*`.

## Phase 12: Polish

- [ ] T042 Full suites, lint, build; migration rehearsal on a copy of the dev DB (status data step, price rename).
- [ ] T043 [P] en/ar parity, token/raw-tag guards, §20 replay, auth matrix; PDF timing (SC-005).
- [ ] T044 Quickstart walk 1–12 in English and Arabic as each role.
- [ ] T045 Docs: tick Phase 4 in `phases.md`, `docs/status-report.md`, `CLAUDE.md` structure, constitution Known
  drift "Service status" retired (PATCH via `/speckit-constitution`), `specs/README.md` 022 row.
- [ ] T046 Commit, merge into `master` with `--no-ff`, push — only when the owner runs `/speckit-implement`.

## Dependencies & Execution Order

- Setup → Foundational (T002–T007) → US1 → US2+US4 (one code path) → US3 → US5 → P2 stories (US6–US10, any order
  after US3; US7 needs US3; US8 needs US4) → Polish.
- 021 must be merged first (coverage, visit category, summary registry, report pipeline, dashboard cards).

## Parallel Examples

- T002, T003 together; T008–T009; T012–T015; T019–T020; T023–T024; the P2 test tasks T027, T030, T033, T036, T039.

## Implementation Strategy

1. MVP = Foundational + US1 + US2/US4 + US3 (invoice and get paid for a visit).
2. Add US5 (balance everywhere) → P1 complete.
3. P2 stories as separate increments.
4. Stop after `/speckit-analyze`; the owner starts `/speckit-implement`.
