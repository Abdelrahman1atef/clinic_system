# Tasks: Launch Blockers (Wave 1)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md). Each fix has a test written first and seen failing. Lane 3.

## Phase 1: Setup
- [X] T001 Branch `044-launch-blockers` from `master` (65ebd74); owner decisions recorded (FIN-04 → 045 full support; CI off)
- [X] T002 Code maps for TEN-01, MSG-01/02, FIN-01/02/03 (research agents, recorded in plan.md)

## Phase 2: Done first (no dependency)
- [X] T003 [US5] CI workflow hardened — `server/tests/architecture/ci-workflow.test.ts` (4e4a140)
- [X] T004 [US5] Alerts `obs-tls-failing`, `obs-queue-backlog`, webhook contact point (99b6ccc)

## Phase 3: US4 — FIN-03
- [X] T005 [US4] Tests first: env-production refusals (sandbox without the flag; placeholder seller with a real provider); invoice
      answer `einvoice.sandbox`; client report title
- [X] T006 [US4] `config/env.ts`, migration `einvoice_provider`, `subscription.invoices.ts`, `subscription.service.ts` presentInvoice,
      client `PlatformInvoiceReport.tsx` + locales, env examples, e2e / CI env, docs (f79d36b)

## Phase 4: US1 — TEN-01
- [X] T007 [US1] Tests first: `tests/waiting-room/display-scope.test.ts` (200 on calls only; 401 elsewhere; revoked; inactive branch;
      cross-clinic; never refreshes); routes in matrix / auth-matrix / audit registry; client WaitingDisplay + Branch settings
- [X] T008 [US1] Migration `waiting_displays` (forced RLS) + tenant-tables; display module (routes/validator/controller/service/
      repository); `display-auth` middleware; calls feed refactor; client page, api, CallModeCard; locales; spec §8 r26 (3d70c46)

## Phase 5: US2 — MSG-01 / MSG-02 / MSG-06
- [X] T009 [US2] Tests first: settings (app secret required, webhook in save answer + step-up route, never in list/clinic);
      signature-routing with provider `none` (handshake, STOP, receipts, MSG-06); env META_* set; no-secrets narrowed; console
- [X] T010 [US2] channel + webhook modules, env, console `TenantChannels` / `ChannelCredentialsDialog`, docs

## Phase 6: US3 — FIN-01 / FIN-02
- [X] T011 [US3] Tests first: `tests/subscriptions/double-charge.test.ts` (7 FIN-01 + 5 FIN-02 cases, seen failing)
- [X] T012 [US3] Migration `paid_by_payment_id`; `settleAndMarkPaid`; applyGatewayResult / chargeOpenInvoice / pay guards;
      reconciliation + resumeUpgrades steps in the run; change() resume + 409 (504 would read as "restarting"); applyUpgrade compare-and-set; docs

## Phase 7: US5 — TST-01
- [X] T013 [US5] e2e journeys (payment-first, waiting room / call / hall screen, walk-in, chooser, second factor) + stronger
      critical-path assertions

## Phase 8: Polish
- [X] T014 MVP spec v1.42 amendments (§8, §13, §25, App. B, §19, §20)
- [X] T015 Full local gate; docs (phases, specs/README, status report, CLAUDE.md, todo-later, 10-owner-signoffs pilot conditions)
- [X] T016 Report to the owner — merged on the owner's go (2026-10-27)
