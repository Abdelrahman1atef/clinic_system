# Implementation Plan: Billing and Payments

**Branch**: `022-services-billing-payments` | **Date**: 2026-10-01 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/022-services-billing-payments/spec.md`, clarified 2026-10-01: consultation fee per doctor with clinic
defaults; follow-up free by default, fee settable by Owner/Admin; VAT at the organisation rate with a citizen
exemption; automatic draft on visit completion, one invoice split into patient and insurer shares. Builds on 021
(chain `master → 020 → 021 → 022`).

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
- **Storage**: one migration `<ts>_billing` ([data-model.md](./data-model.md)): 6 new tables, 8 enums, `services`
  rename + enum data step (retires the constitution's *Service status* drift), organisation and user fee columns.
- **Money**: integer cents in `shared/billing-math.ts` (+ client mirror `components/billing/math.ts`), fixture
  `billing-reference.json`.
- **Concurrency**: `nextSequenceTx` inside issue/payment/credit/insurer transactions (no gaps); invoice rows locked
  `FOR UPDATE` for payments, refunds, credits, allocations; partial unique index for one invoice per encounter.
- **Jobs**: BullMQ repeatable `billing:overdue` daily + lazy overdue on read.
- **Seams**: new clinical hook `onEncounterCompleted` (billing registers); 021 summary source `balance`; plan summary
  function registered by billing; coverage read through 021's coverage service.
- **API surface**: ~32 routes new or changed ([contracts/endpoints.md](./contracts/endpoints.md)).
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
| VI | Layering, validators, migration, enums | ✅ | Modules `service` (extended), `service-category`, `invoice`, `payment`, `insurer-payment`, `billing` (settings, summaries, hooks); validators on every write; one migration with data steps; 8 enums; money in cents. |
| VII | RBAC + audit | ✅ | Existing §20 rows; doctor summary scope enforced in services; every route in the §20 replay and auth matrix; registry/service audits; prints as `print`. |
| VIII | UUIDs, timestamps, scoping, §19 indexes | ✅ | All new tables; invoices never deleted (cancelled); payments and refunds append-only rows; indexes in the migration. |
| IX | Tests | ✅ | Fixture parity, invoice state machine exhaustive, numbering concurrency, every §21 billing case, permission replay, UI tests per story. |
| — | Dependencies | ✅ | None. |

## Project Structure

```text
specs/022-services-billing-payments/{spec,plan,research,data-model,quickstart,tasks}.md, contracts/{endpoints,ui}.md
server/
  prisma/schema.prisma; prisma/migrations/<ts>_billing/migration.sql
  src/shared/{billing-math.ts (NEW), sequence.ts (+ nextSequenceTx), clinical-hooks.ts (+ onEncounterCompleted)}
  src/modules/service/*                 # write routes, enum status
  src/modules/{service-category,invoice,payment,insurer-payment,billing}/*   # NEW
  src/modules/{encounter,treatment-plan,patient,appointment,user,organization}/*   # hook call, plan summary, balance, today cards, fees, settings
  src/config/locales/{en,ar}/translation.json; tests/billing/*, tests/fixtures/billing-reference.json
client/
  src/components/billing/{math.ts, PaymentDialog, RefundDialog, CreditNoteDialog, InsurerPaymentDialog, PlanInvoiceDialog, BillingTab, BalanceChip}.tsx
  src/pages/{Invoices,Invoice,Payments,InsurerReceivables,CashSummary,MyIncome,AdminServices,AdminBillingSettings}.tsx
  src/reports/{InvoiceReport,ReceiptReport,CreditNoteReport,StatementReport}.tsx
  src/api/{services,invoices,payments,billing}.ts; layout/navigation.ts; public/locales/{en,ar}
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
