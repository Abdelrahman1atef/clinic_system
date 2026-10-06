# Implementation Plan: Billing and Payments

**Branch**: `022-services-billing-payments` | **Date**: 2026-10-01, revised 2026-10-06 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/022-services-billing-payments/spec.md`, clarified 2026-10-01: consultation fee per doctor with clinic
defaults; follow-up free by default, fee settable by Owner/Admin; VAT at the organisation rate with a citizen
exemption; automatic draft on visit completion, one invoice split into patient and insurer shares. Builds on 021
(chain `master → 020 → 021 → 022`).

**Revision 2026-10-06**: 021 is implemented and merged into `master`, and `master` is merged into this branch. The
plan was re-checked against 021's code, not its plan. The research.md header lists the code facts. These
decisions changed:

- R4: the hook runs in a `completeEncounter` that has no transaction.
- R5: a new coverage-on-a-date read.
- R7: the first repeatable BullMQ job.
- R8: the credit-note prompt goes through `beforeProcedureSave` warnings.
- R9: `GET /treatment-plans/:id/invoices` replaces a plan registry.
- R11: the balance route moves to `invoices:read`, plus the real 021 component names and seams.
- R12: report kinds in clinical-exchange and an organisation header on `ReportDocument`.
- R13: `services` joins the audit registry.
- R14: a new client money formatter and the currency in the login payload.

## Summary

Services and categories become editable (status enum, codes, Arabic names, medication / VAT-exempt flags); billing
settings and per-provider fees; invoices drafted automatically when a visit completes (consultation line by visit
category, completed procedures at their snapshots), manually, or from a treatment plan; coverage snapshot splitting
every line into patient and insurer shares with tax per share and the citizen exemption; issue with gap-free yearly
numbers; payments, refunds, credit notes, cancellation; insurer receivables with allocated insurer payments; overdue
status; patient balance in 021's places and a *Billing* hub tab; cash summary and *My income*; bilingual PDFs through
021's report pipeline. MVP **v1.17** (`917406f`) was amended before this plan. Decisions R1–R14 in
[research.md](./research.md).

## Technical Context

- **Stack**: as 021 (Express 5, Prisma 5, PostgreSQL 15, Redis/BullMQ; React 19, Vite 8, Tailwind 4 tokens).
- **Dependencies**: none new (PDF via 021's lazy `@react-pdf/renderer`).
- **Storage**: one migration `<ts>_billing` ([data-model.md](./data-model.md)): 7 new tables, 9 enums, `services`
  rename + enum data step (retires the constitution's *Service status* drift), organisation and user fee columns.
- **Money**: integer cents in `shared/billing-math.ts` (+ client mirror `components/billing/math.ts`), fixture
  `billing-reference.json`.
- **Concurrency**: `nextSequenceTx` inside issue/payment/credit/insurer transactions (no gaps); invoice rows locked
  `FOR UPDATE` for payments, refunds, credits, allocations; partial unique index for one invoice per encounter.
- **Jobs**: BullMQ `billing:overdue` via `upsertJobScheduler` (hourly, per-organisation local date) — the codebase's
  first repeatable job, started in `server.ts` beside the audit worker — + lazy overdue on read.
- **Seams**:
  - A new clinical hook `onEncounterCompleted`, whose results merge into the completion response.
  - Billing's `beforeProcedureSave` warning for the credit-note prompt.
  - 021's `registerSummarySource` (`balance`) and `registerTodayCardField` (`invoice`, with the grant checked in `load`).
  - A new `coverageOn(patientId, org, day)` in 021's coverage service.
  - `REPORT_KINDS` in clinical-exchange.
- **API surface**: ~33 routes new or changed ([contracts/endpoints.md](./contracts/endpoints.md)). One existing grant
  changes: `GET /patients/:id/balance` moves from `patients:read` to `invoices:read` (MVP rule 24).
- **Targets**: SC-001 (≤ 4 clicks invoice + payment), SC-002 (reference cases to the cent), SC-003 (no gaps/dupes
  under 20 concurrent issues), SC-004 (balance consistent), SC-005 (PDF < 5 s).

## Constitution Check

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; matches MVP | ✅ | §12 (+ v1.17 amendment `917406f` defining every field, entity, rule 12–26 and endpoint), §7 balance, §11 plan link, §18, §19, §20, §21 Billing 1–13. |
| II | `phases.md` items | ✅ | Phase 4, all 12 items. |
| III | i18n | ✅ | ≈ 250 client / 40 server keys with `ar` twins; bilingual PDFs. |
| IV | Kit only | ✅ | Pages and dialogs use kit components; no new primitive needed. |
| V | Envelope | ✅ | JSON via response helpers; PDFs are client-side. |
| VI | Layering, validators, migration, enums | ✅ | Modules `service` (extended), `service-category`, `invoice`, `payment`, `insurer-payment`, `billing` (settings, summaries, hooks); validators on every write; one migration with data steps; 9 enums (§12 value lists kept whole: `PaymentMethod` keeps `insurance`, `PaymentStatus` keeps `refunded`); money in cents. |
| VII | RBAC + audit | ✅ | Existing §20 rows (no new resource); doctor summary scope enforced in services; `GET /patients/:id/balance` re-granted `invoices:read` per MVP rule 24 (021 placeholder used `patients:read`); every route in the §20 replay and auth matrix; registry audits (`services` entry added) / service audits; prints as `print`. |
| VIII | UUIDs, timestamps, scoping, §19 indexes | ✅ | All new tables; invoices never deleted (cancelled); payments and refunds append-only rows; indexes in the migration. |
| IX | Tests | ✅ | Fixture parity, invoice state machine exhaustive, numbering concurrency, every §21 billing case, permission replay, UI tests per story. |
| — | Dependencies | ✅ | None. |
| — | Minimize steps (`docs/rules.md` §6a, added 2026-10-06) | ✅ | Every page, dialog and report has a named entry point in the role's expected screen ([contracts/ui.md](./contracts/ui.md) *021 places* and *Other entry points*), including *Provider income* in the sidebar for non-provider roles; step counts written before building (*Step counts* table): SC-001 = 4 clicks + amount (no confirmation on *Issue*, payment amount and method pre-filled), credit note 2 clicks with the procedure carried forward; walk verified in T044. |

## Project Structure

```text
specs/022-services-billing-payments/{spec,plan,research,data-model,quickstart,tasks}.md, contracts/{endpoints,ui}.md
server/
  prisma/schema.prisma; prisma/migrations/<ts>_billing/migration.sql
  src/shared/{billing-math.ts (NEW), sequence.ts (+ nextSequenceTx), clinical-hooks.ts (+ onEncounterCompleted)}
  src/modules/service/*                 # write routes, enum status, service.seed.ts default_price
  src/modules/{service-category,invoice,payment,insurer-payment,billing}/*   # NEW (billing: settings, fees, balance,
                                        #   summaries, hooks, summary source, today field, billing.queue.ts)
  src/modules/encounter/encounter.service.ts        # runEncounterCompleted in completeEncounter (:354)
  src/modules/patient/{patient.routes,patient.service,patient.coverage.service,patient.coverage.repository}.ts
                                        # placeholder balance removed; coverageOn(patient, org, day)
  src/modules/clinical-exchange/clinical-exchange.constants.ts   # billing report kinds
  src/modules/audit/audit.registry.ts   # billing resources, model union widened
  src/modules/auth/*                    # user.organization.currency in the login/restore payload
  src/app.ts, src/server.ts             # route mounts (before patients / treatment-plans); billing worker start/close
  src/config/locales/{en,ar}/translation.json; tests/billing/*, tests/fixtures/billing-reference.json
client/
  src/components/billing/{math.ts, PaymentDialog, RefundDialog, CreditNoteDialog, InsurerPaymentDialog, PlanInvoiceDialog, BillingTab, BalanceChip}.tsx
  src/utils/money.ts                    # NEW formatMoney
  src/pages/{Invoices,Invoice,Payments,InsurerReceivables,CashSummary,MyIncome,AdminServices,AdminBillingSettings}.tsx
  src/reports/{InvoiceReport,ReceiptReport,CreditNoteReport,StatementReport}.tsx; reports/ReportDocument.tsx (org header)
  src/components/{patients/hub/{PatientHubHeader,OverviewTab,hubTabs}, patients/{PatientCard,PreVisitPanel},
    encounters/NextStepsPanel, appointments/{TodayCard,BookAppointmentDialog}, dashboard/MyCard,
    encounters/ProcedureDialog}.tsx; pages/{PatientHub,Encounter,TreatmentPlan}.tsx   # 021 places
  src/api/{services,invoices,payments,billing,patients,auth,report-events}.ts; layout/navigation.ts; App.tsx;
  public/locales/{en,ar}
```

## Implementation order

1. Foundation: migration + data steps; `billing-math.ts` + fixture + mirror; `nextSequenceTx`; hook seam; locale
   scaffolding.
2. US1 services & categories (+ settings and provider fees).
3. US2 invoices from visits (automatic draft, lines, draft editing, issue) + US4 coverage split (same code path).
4. US3 payments + receipts; US5 balance in 021's places, *Billing* tab, booking warning.
5. US6 plan invoices; US7 refunds, cancel, credit notes; US8 insurer receivables; US9 overdue + cash summary; US10
   *My income*.
6. Polish: suites, lint, build, concurrency test, quickstart EN/AR, docs (phases Phase 4, status report, constitution
   Known drift retired), merge (owner-started `/speckit-implement`).

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Stored, recomputed totals per share on `invoices` | Lists, balances and receivables must be fast and consistent | Computing from lines and payments on every list read is slow and duplicates logic across queries |
| Draft creation outside the completion transaction (hook after commit) | A billing failure must never block clinical completion (FR-005a) | Same transaction would roll back a valid clinical completion on a billing error |
