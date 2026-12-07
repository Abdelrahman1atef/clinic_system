# Implementation tasks · 078

Execute foundation, US1–US5, then release verification. Story acceptance is specified in spec.md and quickstart.md. US2 and US3 test design can proceed in parallel after foundation, with shared accounting schema changes serialized. Ship the complete set after the two-month rehearsal.

## Foundation

- [x] T001 FR-01/12 · Register module entitlement and scoped accounting grants in server/src/config/permissions.ts with matrix tests in server/tests/rbac/.
- [x] T002 FR-01/10 · Create book, journal, event, period and source-link models in server/prisma/schema.prisma and recorded migrations under server/prisma/migrations/ with forced RLS, parent guards, uniqueness and immutability.
- [x] T003 FR-01/10 · Implement balanced posting, source-event replay, period locking and audit in server/src/modules/accounting/ following contracts/accounting.md.

## US1

- [X] T004 [US1] FR-01/02 · Write opening, first-post currency race and pending-reminder tests in server/tests/accounting/openings.test.ts.
- [X] T005 [US1] FR-01/02 · Implement account mappings for new sources, reconciled opening evidence, cutover and optional reminders in server/src/modules/accounting/ and extend server/src/modules/billing-settings/billing-settings.repository.ts.
- [x] T006 [US1] FR-01/02 · Build bilingual setup, balances and optional Owner reminders in client/src/components/accounting/ and test fresh activation.

## US2

- [X] T007 [US2] FR-03/04/05 · Add delivery, credits, discount, insurer and advance tests in server/tests/accounting/revenue.test.ts including failure after source commit.
- [x] T008 [US2] FR-03/04 · Capture delivered revisions in server/src/modules/encounter/ and versioned allocation links in server/src/modules/treatment-plan/. Integrate check-in, supplementary and fixed-plan invoices in server/src/modules/invoice/.
- [x] T009 [US2] FR-05 · Integrate advances and actual receipts in server/src/modules/payment/, payer adjudication and reversal in server/src/modules/insurer-payment/, settlement dispositions in server/src/modules/invoice/.
- [x] T010 [US2] FR-03/04/05 · Deliver allocation, advance and payer-review screens with translated reasons and source links in client/src/components/accounting/.

## US3

- [x] T011 [US3] FR-06/07/08 · Add costing, schedules, residual rounding, payroll import and duplicate tests in server/tests/accounting/costs.test.ts.
- [x] T012 [US3] FR-06 · Implement supplier, receipt and stock movement detail, serialized valuation, returns, late variances and partial settlement in server/src/modules/accounting/.
- [x] T013 [US3] FR-07 · Implement contract and asset schedules, accruals, disposal and approved manual entries in server/src/modules/accounting/.
- [x] T014 [US3] FR-08 · Implement versioned compensation and preview/apply payroll imports in server/src/modules/accounting/ with independent row outcomes.
- [x] T015 [US3] FR-06/07/08 · Add supplier, stock, contracts, assets and restricted payroll workspaces in client/src/components/accounting/.

## US4

- [x] T016 [US4] FR-09 · Add forced receipt/count/void interleavings and bank CSV tests in server/tests/accounting/reconciliation.test.ts.
- [x] T017 [US4] FR-09 · Extend server/src/modules/cash-count/ and server/src/shared/custody-lock.ts for disbursements and independently correctable handovers. Preserve count history and slip totals.
- [x] T018 [US4] FR-09 · Add bank/processor matching, CSV preview and separate approved fee entries in server/src/modules/accounting/ and reconciliation screens in client/src/components/accounting/.

## US5

- [x] T019 [US5] FR-10/11/12 · Implement the two-month test contract from quickstart.md in server/tests/accounting/month-close.test.ts with independent expected balances and both lock orderings.
- [x] T020 [US5] FR-10 · Implement close checklist, immutable publication, Owner reopen and dependent reapproval in server/src/modules/accounting/.
- [x] T021 [US5] FR-11 · Implement statements, aging, branch consolidation, conserved cost allocations, as-of detail and export parity in server/src/modules/accounting/. Define net margin as net profit divided by net earned revenue.
- [x] T022 [US5] FR-10/11/12 · Add permission-aware navigation in client/src/layout/navigation.ts and bilingual summary, close, review and drill-down screens in client/src/components/accounting/.

## Release verification

- [x] T023 FR-12 · Extend server/tests/rbac/ and server/tests/architecture/ for row scope, parent guards, export/download reauthorization and support restrictions.
- [x] T024 FR-12 · Verify translations, responsive layout, keyboard access and pending reminders with automated tests in client/src/test/.
- [x] T025 SC-01/02/03 · Run suites and builds in quickstart.md, document operating instructions and rollout evidence in docs/operations/ and update phases.md only after verified delivery. Final review verified 2026-12-07: all 4 sequential client test shards passed (427 files, 4,008 tests: 4,007 passed, 1 existing pending, 0 failed); client and server typechecks and production builds passed; final focused regression passed 40/40; `git diff --check` passed. Full server/accounting, security, migration and rehearsal evidence is recorded in the release evidence document. The pending renderer-dependent Feature 021 PDF shaping assertion is outside Feature 078. Production VPS deployment is a release-stage gate.
