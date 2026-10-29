# Tasks: Reception Money (feedback G2)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [mvp-amendment.md](./mvp-amendment.md). Lane 3 (owner decided on 2026-10-28; merge only on "merge").

Write tests first and see them fail. Run one test process at a time and one Jest file per process (AGENTS.md §3). `S` = `server/`, `C` = `client/`, `[P]` = different files, can run in parallel.

**Build note (2026-10-28)**: written by an agent with no test runner, compiler or database (low memory; other runs going) —
every "run" step below is **not run (agent had no test runner)**; the code and tests are written, uncommitted, on
`050-reception-money` (stacked on 049, with 045 merged in). Renumbered at build: §12 rule **37** (not 38), §21 *Billing*
**#17–#23** (not #20–#26) — 048 added no §12 rule. Migration timestamp `20261029110000` (after 049's `20261029100000`).

## Phase 1: Setup
- [X] T001 After 045/047/048/049 merge: create worktree `../clinic_system-050`, branch `050-reception-money` from `master`; re-check plan.md line numbers. (Worktree stacked on 049 with master's 045 merged in; line numbers re-checked while editing.)
- [X] T002 MVP v1.48 in `docs/mvp-specification-v1.md` from `mvp-amendment.md` (version entry, §6, §8 r25 note, §12 r22/25/**37** + endpoints, §15 r16, §19, §20, §21 **#17–#23**; renumbered — 048 added no §12 rule).
- [X] T003 `docs/todo-later.md` *050*: owner decisions D1–D6 (2026-10-28) + owner item *review custom roles after the upgrade*.

## Phase 2: Tests first — server (run red)
- [X] T004 [P] `S/tests/rbac/matrix.test.ts`: receivables / insurer list / provider income → `income:read`; add `GET /api/v1/billing/collections` (`payments:read`); spot checks (receptionist `payments:read` = `own`, the `income:read` column, catalogue qualifiers).
- [X] T005 [P] `S/tests/architecture/auth-matrix.test.ts`: add `/api/v1/billing/collections` to `CONTRACT`.
- [X] T006 [P] `S/tests/billing/income-read.test.ts`: receptionist 403 on all three routes; doctor own 200, another provider 403, receivables narrowed, insurer list empty; accountant / admin / owner picker; custom `own` role never reads another doctor; Invoices Read alone refused.
- [X] T007 [P] `S/tests/billing/payments-own-scope.test.ts`: `/payments` (a) = own rows, `?received_by=<other>` → `[]`, `?patient_id`/`?invoice_id` whole (and the invoice detail); cash summary (a) = own rows; full scope unchanged; custom (a) role; Today `fee_payments` whole.
- [X] T008 [P] `S/tests/billing/collections.test.ts`: local day by `created_at` (23:59/00:01), back-dated row counted and flagged (cash summary still on its payment date), refund in refunder's, `by_method`/`cash_to_hand_over`/`invoice_count`, (a) other → 403, full 200, unknown 404, 422s, 047 branch (active / switched / removed → 404), check-in-and-pay row, no audit entry. Isolation (another organisation's branch and member → 404) added to `S/tests/tenancy/branch-scope.test.ts`.
- [X] T009 [P] `S/tests/migrations/reception-money-grants.test.ts` (pattern `branch-access.test.ts`): receptionist `all → own` (removed / narrowed one untouched), system `income:read` defaults (= config), custom `all → all` / `summary → own` / none (Payments Read kept), idempotent, rollback.
- [X] T010 `S/tests/billing/insurer.test.ts` receptionist list and receivables → 403. Run T004–T010 red: **not run (agent had no test runner)**.

## Phase 3: Build — server
- [X] T011 `S/src/config/permissions.ts` receptionist `payments:read` `'own'`; new `income:read` row; `S/src/config/modules.ts` `core.billing` += `income`.
- [X] T012 `S/prisma/schema.prisma` Payment index; migration `20261029110000_reception_money` hand-written (`--create-only` not run): the index, DATA STEP 1 (permission), DATA STEPS 2–4 per organisation under row-level security; `S/prisma/rollback/20261029110000_reception_money.sql`.
- [X] T013 Gates: `billing.routes.ts` provider income → `income:read` + `/collections`; `insurer-payment.routes.ts` list and receivables → `income:read`.
- [X] T014 Scope mapping `all | self` (fail closed): `billing.controller.ts`, `insurer-payment.controller.ts` (own `Scope` type, no longer the invoice module's); `billing.service.ts` provider income + visits to invoice; `insurer-payment.service.ts` receivables + list.
- [X] T015 `payment.controller.ts` passes scope; `payment.service.ts` `own_receiver` without patient/invoice; `payment.repository.ts` ANDs it.
- [X] T016 Cash summary (a): `billing.service.ts` scope; `billing.repository.ts` optional `received_by`; `billing.controller.ts`.
- [X] T017 Collections: `billing.validator.ts` `validateCollections`; `billing.repository.ts` `findCollections`/`findCashier`/`findBranch`; `billing.service.ts` `collections()` (045 `toUnits`/`fromUnits`/`amount`); `billing.controller.ts` `getCollections`.
- [ ] T018 T004–T010 green; `npm run typecheck`, `npm run lint`; folders billing, rbac, architecture, migrations, tenancy, branches one file per process; `node scripts/check-migration-safety.mjs` — **not run (agent had no test runner)**.

## Phase 4: Tests first — client (run red)
- [X] T019 [P] `C/src/test/layout/navigation.050.test.ts`: receptionist Billing = Invoices + My collections; accountant / admin five entries; doctor Invoices, Receivables, Provider income.
- [X] T020 [P] `C/src/test/pages/MyCollections.test.tsx` (title, totals, cash to hand over, *Dated* chip, empty day, print, day filter, someone else's, 403, Arabic, nav item) + `C/src/test/reports/CollectionsSlipReport.test.tsx` (header, rows, signature blocks, en + ar, nil hand-over).
- [X] T021 [P] Updated `C/src/test/pages/{MyIncome,Invoices,CashSummary,InsurerReceivables,Payments,ClinicDashboard}.test.tsx`, `C/src/test/components/dashboard/FinanceDashboard.test.tsx`, the report test users (`C/src/test/components/reports/users.ts` + `income:read`). Run red: **not run (agent had no test runner)**.

## Phase 5: Build — client
- [X] T022 `C/src/layout/navigation.ts`: `NavItem.narrowScope`, `visibleSections` (`itemVisible`), Payments / Cash summary `fullScope`, Receivables / Provider income `income:read`, *My collections* item (`HandCoins`).
- [X] T023 `C/src/App.tsx` guards + lazy `billing/collections`; `C/src/api/billing.ts` `Collections` / `CollectionRow` + `collections()`.
- [X] T024 `C/src/pages/MyCollections.tsx` (kit only) + `C/src/reports/CollectionsSlipReport.tsx` (`ReportDocument` / `ReportSection` / `ReportTable`, signatures as `PhotoConsentReport.tsx`).
- [X] T025 `C/src/pages/CashSummary.tsx` receiver links; `income:read` in `MyIncome.tsx`, `Invoices.tsx` (doctor filter + visits panel), `MyCard.tsx`, `FinanceDashboard.tsx` (and My collections link below full Payments Read), `TodayAtAGlance.tsx`, `OutstandingTab.tsx`, `RevenueTab.tsx`.
- [X] T026 `C/public/locales/{en,ar}/translation.json` (`nav.my_collections`, `resources.income`, `collections.*`); `C/src/components/help/helpTopics.ts` `my_collections` + `help.json` en/ar.
- [ ] T027 T019–T021 green; `npm run typecheck`, `npm run lint`, `npx vitest run --maxWorkers=1 --shard=k/4` (k=1…4), `npm run build:check`; `TodayCard.checkin`/`.awaiting` and `permission-labels` green — **not run (agent had no test runner)**.

## Phase 6: Polish (AGENTS.md §7)
- [X] T028 Docs: `phases.md`, `specs/README.md`, `docs/status-report.md` (row GATE050, hand-off, release note "review custom roles"), `CLAUDE.md` `# 050`, `docs/user-stories-and-workflows.md` + `.ar.md` (US-REC-13, US-ACC-06), `quickstart.md`.
- [ ] T029 Walk as Receptionist and Accountant, en + ar, API as `clinic_app` — **not checked in a browser** (the owner's walks: `docs/todo-later.md` *050*, `quickstart.md`).
- [ ] T030 Independent review (scope mapping, data step, (a) leaks); commit; report (AGENTS.md §4); merge `--no-ff` on "merge" — not done (the writing agent was told to leave the work uncommitted).
