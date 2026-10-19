# Implementation Plan: Subscription Billing for Clinics

**Branch**: `032-subscription-billing` | **Date**: 2026-10-19 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/032-subscription-billing/spec.md`

## Summary

Clinics subscribe and pay for their plan from a *Subscription* page (Owner only): a trial converts by card on the
gateway's own page, renewals charge the saved token, failed charges follow a dunning schedule (retries on days 1, 3, 7,
grace 14 days, then suspended — nothing deleted), plans change with proration (upgrade now, downgrade at renewal) and
cancellations end at the period end. Every charge has a platform tax invoice issued as a ZATCA Phase 2 e-invoice
(standard cleared, simplified reported) with the hash chain and the Phase 2 QR. The console manages subscriptions,
invoices, bank transfers, refunds and shows revenue (MRR, ARR, net new MRR, churn, ARPA, trial conversion) reconciled
to invoices. The real gateway (D7) and ZATCA onboarding are pending: a sandbox gateway and a sandbox e-invoicing
provider sit behind the seams (research R4, R8).

## Technical Context

**Language/Version**: TypeScript (Node 24 server, React 19 client and console)

**Primary Dependencies**: Express, Prisma 5 (PostgreSQL 15), ioredis + BullMQ, i18next; React + Vite, React-PDF
(022 report kit), `qrcode-generator` (lazy, 021). No new runtime dependency (Node `crypto` for HMAC, SHA-256, ECDSA
secp256k1).

**Storage**: PostgreSQL — 10 new tables (data-model.md), forced row-level security on the clinic-owned ones; Redis for
sandbox sessions and notice claims.

**Testing**: Jest + Supertest (server, real Postgres/Redis), Vitest + RTL (client, console).

**Target Platform**: Linux containers behind Caddy (026–031 deployment).

**Project Type**: web application (server/, client/, admin/ workspaces).

**Performance Goals**: subscription page < 1 s (one request); callbacks answered < 2 s; the hourly billing run handles
1 000 clinics in under a minute.

**Constraints**: no card data on our servers (hosted page, tokens sealed); every callback signature-checked and
idempotent; amounts SAR two decimals, VAT half up; every string en + ar.

**Scale/Scope**: pilot to a few hundred clinics; one live subscription per clinic.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|---|---|---|
| I Spec authority | MVP spec amended to v1.27 (§25 part 3, §18 states, §5 `payment_failed` cause, §20 rows, App. B variables) before implementation | ✅ (T001) |
| II i18n | every new string en + ar (server mails / notifications, clinic page, console screens, PDF) | ✅ |
| III Design system | token utilities only; kit components; PDFs on the 022 report kit; console on `@clinic/ui` | ✅ |
| IV API envelope | all answers through `utils/response.ts` (an `htmlResponse` helper for the sandbox page) | ✅ |
| V Layering | five layers per module; Prisma only in repositories; bypass client only in allow-listed repositories | ✅ |
| VI Migrations | versioned migrations, enum value in its own migration, migration-safety check | ✅ |
| VII Security | JWT + `subscription:*` Owner grants; platform matrix; webhook exception (signature before payload, constitution VII); no card data; step-up for refunds | ✅ |
| VIII Isolation | organisation required in every clinic look-up; RLS on clinic-owned tables; two-clinic isolation tests | ✅ |
| IX Observability | billing run instrumented (`instrumentWorker`, `withJobContext`), outbound gateway / e-invoice calls through `timedCall`, events in the catalogue, no amounts tied to names in logs | ✅ |

No violations — Complexity Tracking empty.

## Project Structure

### Documentation (this feature)

```text
specs/032-subscription-billing/
├── plan.md, research.md, data-model.md, quickstart.md
├── contracts/ (clinic-api.md, platform-api.md, gateway.md)
└── tasks.md
```

### Source Code (repository root)

```text
server/
  prisma/migrations/20261020090000_status_cause_payment_failed/, 20261020100000_subscription_billing/
  src/shared/payments/{gateway.ts, index.ts, sandbox.ts, none.ts}
  src/shared/einvoicing/{provider.ts, index.ts, sandbox.ts, tlv.ts, chain.ts}
  src/shared/subscription-math.ts
  src/modules/subscription/{routes,controller,service,repository,validator,constants}.ts
                           + subscription.state.ts (transitions), subscription.run.ts (billing run),
                           subscription.queue.ts, subscription.notices.ts, subscription.invoices.ts
  src/modules/platform-billing/{routes,controller,service,repository,validator}.ts + platform-billing.revenue.ts
  src/modules/billing-webhook/{routes,controller,service,repository,validator}.ts + sandbox-page.ts
  src/cli/billing-tick.ts (+ scripts/billing-tick.ts wrapper)
  src/config/{env.ts, permissions.ts, platform-permissions.ts, modules.ts}, src/utils/response.ts (htmlResponse)
  tests/subscriptions/, tests/platform-billing/, tests/billing-webhook/, tests/einvoicing/
client/src/
  api/subscription.ts, pages/Subscription.tsx,
  components/subscription/{StatusCard, PlanPicker, ChangePlanDialog, CancelDialog, PaymentMethodCard, InvoicesTable}.tsx,
  reports/PlatformInvoiceReport.tsx, layout (account menu entry, banners)
admin/src/
  api/billing.ts, pages/{Subscriptions, Subscription, PlatformInvoices, Revenue}.tsx, navigation (Commerce group)
```

**Structure Decision**: the existing web-application layout; three new server modules and two shared seams (R1).

## Phases

- **Setup**: MVP v1.27, constitution note (none needed — the webhook exception already covers
  `/api/v1/webhooks/payments`), env, enums, migrations, permissions.
- **Foundational**: math, gateway seam + sandbox, e-invoicing seam + sandbox, invoice issuing, state transitions,
  webhook handler.
- **US1** checkout · **US2** renewals and dunning · **US3** Subscription page · **US4** change and cancel · **US5**
  console · **US6** e-invoice depth (rejections, credit notes, retries) · **US7** revenue.
- **Polish**: docs, gate, walk, merge.
