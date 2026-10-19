# Tasks: Subscription Billing for Clinics (032)

**Input**: spec.md, plan.md, research.md (R1–R15), data-model.md, contracts/ — tests are requested (constitution:
backend + frontend tests for every behaviour).

## Phase 1: Setup

- [X] T001 Amend `docs/mvp-specification-v1.md` to v1.27: §25 part 3 (subscriptions, payment method, platform invoices,
  credit notes, payments, gateway events, revenue movements; rules B1–B20 from spec FR-001…FR-028 and research R2–R12;
  endpoints from contracts), §18 Subscription and Platform Invoice state machines, §5 `status_cause` `payment_failed`,
  §20 *Subscription Read / Manage* (Owner) row and platform matrix rows, App. B billing variables; version note at the top
- [X] T002 [P] `server/src/config/env.ts`: `PAYMENT_GATEWAY` (sandbox | none), `PAYMENT_WEBHOOK_SECRET` (production
  ≥ 32 characters), `ALLOW_SANDBOX_BILLING`, `EINVOICE_PROVIDER` (sandbox), `EINVOICE_SANDBOX_KEY`, `SELLER_NAME`,
  `SELLER_NAME_AR`, `SELLER_VAT_NUMBER`, `SELLER_CR_NUMBER`, `SELLER_ADDRESS`, `SELLER_CITY`, `BILLING_VAT_RATE` (15),
  `BILLING_RETRY_DAYS` (`1,3,7`), `BILLING_GRACE_DAYS` (14), `BANK_TRANSFER_DUE_DAYS` (14); production refuses sandbox
  without `ALLOW_SANDBOX_BILLING=true`; `deploy/env.production.example`; `tests/config/env-production.test.ts`
- [X] T003 Migrations `20261020090000_status_cause_payment_failed` (enum value) and `20261020100000_subscription_billing`
  (enums and tables of data-model.md, indexes, partial unique live subscription, RLS policies on the clinic-owned
  tables, grants refreshed by `db:roles`); `prisma/schema.prisma`; `tests/architecture/rls.test.ts` exempt list +
  `gateway_events`, `platform_counters`, `einvoice_chains`
- [X] T004 [P] Permissions: `server/src/config/permissions.ts` resource `subscription` (`read`, `manage`) Owner only;
  `config/modules.ts` module `core.subscription` essential; `config/platform-permissions.ts` `billing:read` (owner,
  finance, support, viewer), `billing:write` and `billing:refund` (owner, finance), `revenue:read` (owner, finance);
  rbac matrix replay data

## Phase 2: Foundational

- [X] T005 [P] `server/src/shared/subscription-math.ts` (period end by cycle with month-end clamp, monthly-equivalent,
  VAT half up, proration of an upgrade, plan price with VAT) + `tests/shared/subscription-math.test.ts` (hand cases)
- [X] T006 [P] Gateway seam `server/src/shared/payments/{gateway,index,sandbox,none}.ts` (contracts/gateway.md;
  sandbox sessions in Redis 30 min; test cards; token behaviour; refunds; HMAC signature; `timedCall('payment-gateway', …)`)
  + `tests/billing-webhook/sandbox-gateway.test.ts`
- [X] T007 [P] E-invoicing seam `server/src/shared/einvoicing/{provider,index,sandbox,tlv,chain}.ts` (R8: canonical
  document, SHA-256 base64 hash, PIH initial value, ICV, UUID, secp256k1 sandbox signature, TLV tags 1–9, standard →
  cleared, simplified → reported; a switch to make the sandbox fail) + `tests/einvoicing/sandbox.test.ts` (TLV decodes
  back, chain continuity, types)
- [X] T008 Repositories: `modules/subscription/subscription.repository.ts` (clinic client: own subscription, invoices,
  payment method), `modules/platform-billing/platform-billing.repository.ts` (bypass: cross-clinic lists, run queries,
  counters, chain lock), `modules/billing-webhook/billing-webhook.repository.ts` (gateway events); bypass allow-list test
- [X] T009 Invoice issuing `modules/subscription/subscription.invoices.ts`: draft with lines, issue (number
  `PINV-YYYY-NNNNN`, seller / buyer snapshots, VAT, e-invoice submission in the chain transaction), credit notes
  (`PCN-YYYY-NNNNN`), void rules + `tests/subscriptions/invoices.test.ts`
- [X] T010 State transitions `modules/subscription/subscription.state.ts` (R2 table, clinic status through
  `tenantService.moveStatus` with cause `payment_failed` / system actor, events, revenue movements R11, lead won on first
  paid activation) + `tests/subscriptions/state.test.ts`
- [X] T011 Webhook `modules/billing-webhook/*` + `src/app.ts` mount before `express.json` (raw body), signature,
  duplicate event, re-read payment, apply once, sandbox page (`htmlResponse` in `utils/response.ts`) +
  `tests/billing-webhook/webhook.test.ts` (bad signature 401 recorded, ×10 replay = one effect, out-of-order)

## Phase 3: US1 — Convert my trial by card (P1)

- [X] T012 [US1] `POST /subscription/checkout`, `POST /subscription/pay`, `GET /subscription/payments/:id`,
  `GET /subscription` (contracts/clinic-api.md) — service, controller, validator, routes; audit entries;
  tests `tests/subscriptions/checkout.test.ts` (trial → active with paid invoice; decline keeps trialing; past-due /
  trial-ended suspended → active; operator suspension refused; double payment refunded; Owner only, receptionist /
  admin 403; another clinic's payment 404)

## Phase 4: US2 — Renewals and dunning (P1)

- [X] T013 [US2] Billing run `modules/platform-billing/platform-billing.run.ts` (R9 steps 1–8, cross-clinic look-ups in the bypass repository) + `platform-billing.queue.ts`
  (`billing:tick` hourly, instrumented) + `src/cli/billing-tick.ts` + `scripts/billing-tick.ts`; notices
  `subscription.notices.ts` (R12, bell + e-mail en/ar) + tests `tests/subscriptions/run.test.ts` (renew, fail →
  past due + notice, retries days 1/3/7, hard decline stops, grace day 14 → suspended, pay → active, idempotent rerun,
  card-expiry reminders 30/7, bank-transfer overdue)

## Phase 5: US3 — Subscription page (P2)

- [X] T014 [US3] `GET /subscription/invoices/:id` (409 standard not cleared), `POST /subscription/card` (card setup,
  replaces, clears hard decline, retries at once) + tests
- [X] T015 [US3] Client `client/src/api/subscription.ts`, `pages/Subscription.tsx` (`/admin/subscription`, Owner,
  lazy), `components/subscription/{StatusCard,PlanPicker,PaymentMethodCard,InvoicesTable}.tsx`,
  `reports/PlatformInvoiceReport.tsx` (bilingual PDF, QR), return-from-gateway polling, account-menu entry, banner links
  (*Choose a plan*, *Pay now*); locales en/ar; tests

## Phase 6: US4 — Change plan or cancel (P2)

- [X] T016 [US4] `POST /subscription/preview-change`, `/change`, `DELETE /scheduled-change`, `/cancel`, `/resume`;
  run step 4–5 (apply scheduled change, end cancellations) + tests in `tests/subscriptions/{checkout,run,state}.test.ts`
- [X] T017 [US4] Client `ChangePlanDialog.tsx` (preview, over-limit warning), `CancelDialog.tsx`, resume and
  unschedule actions on the page; tests

## Phase 7: US5 — Console subscriptions and invoices (P2)

- [X] T018 [US5] `modules/platform-billing/*` routes of contracts/platform-api.md (lists, detail, bank-transfer setup,
  change plan, retry, mark paid, void, resend, e-invoice retry, refund with step-up), platform audit, routes fixture,
  matrix + tests `tests/platform-billing/console.test.ts`
- [X] T019 [US5] Console `admin/src/api/billing.ts`, pages `Subscriptions.tsx`, `Subscription.tsx`,
  `PlatformInvoices.tsx` (filters, actions with reason dialogs, step-up for refund), *Subscription* tab on the tenant
  page, navigation (Commerce); locales; tests

## Phase 8: US6 — E-invoices (P2)

- [X] T020 [US6] Pending / rejected handling, retry in the run (simplified reported within 24 h), credit note
  e-invoices, Owner download gating; console e-invoice status filter and *Retry e-invoice* + tests
  `tests/einvoicing/lifecycle.test.ts`

## Phase 9: US7 — Revenue (P3)

- [X] T021 [US7] `platform-billing.revenue.ts` (R11 figures, reconciliation with invoices), `GET /revenue`,
  `GET /revenue/export` + tests `tests/platform-billing/revenue.test.ts` (hand-computed months, SC-004)
- [X] T022 [US7] Console `Revenue.tsx` (figure cards, months by plan, reconciliation, CSV); tests

## Phase 10: Polish

- [X] T023 SC-006 card-data scan test (`tests/security/card-data.test.ts`) and log-event catalogue entries
  (`billing.*`) in `shared/log/events.ts`
- [X] T024 Docs: CLAUDE.md 032 block, `docs/rules.md` (payments: no card data, callbacks), phases ticks,
  `specs/README.md` row, `docs/status-report.md` hand-off, `docs/todo-later.md` (D7, ZATCA onboarding, seller details,
  VAT outside KSA), `docs/operations/billing.md` (sandbox, real-driver checklist, run, refunds)
- [X] T025 Local CI gate (server per folder — one runner, lint, typecheck, migration safety + drift; client / console /
  kit suites, lint, builds) recorded in quickstart.md
- [X] T026 Headless walk (scenarios 1, 3, 6 on a walk database) recorded in quickstart.md
- [X] T027 Commit, `git merge --no-ff` into `master`, push both branches; memory note

## Dependencies

Setup → Foundational (T005–T011) → US1 → US2 → (US3, US4, US5, US6 in any order) → US7 → Polish.
