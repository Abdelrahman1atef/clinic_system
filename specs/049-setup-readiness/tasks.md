# Tasks: Setup Readiness — *Finish setup* before work (049)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [mvp-amendment.md](./mvp-amendment.md). Lane 3 (H1, H2, H4, H5): nothing is
built before the owner's "go"; merge only after the owner's "merge". Tests are written first and seen failing. One test process on
the machine at a time (AGENTS.md §3). `[P]` = can run in parallel with the other `[P]` tasks of its phase.

## Phase 1: Approval and setup
- [X] T001 Owner reads `mvp-amendment.md` and answers D1 (A re-ask existing 0 defaults — recommended / B grandfather); record the
      answer in `docs/todo-later.md` *049* and in `spec.md` *Decisions*
- [X] T002 Branch `049-setup-readiness` from `origin/master` after 045–048 are merged; conflict check (`git branch -r --no-merged
      origin/master`, `git diff --stat` per open branch) for `invoice.service.ts`, `billing-settings.*`, `onboarding.*`, `Signup.tsx`
- [X] T003 `docs/mvp-specification-v1.md` → v1.47 from `mvp-amendment.md` (Document Version, §5 SR1–SR9, §6, §8 r22–23, §9 r8,
      §12 r12/14/17/27/28/35, §19, §20, §21, §22, §25 P15, §26 G21–G22)
- [ ] T004 `specs/049-setup-readiness/` (this spec, plan, tasks) + `quickstart.md` (red/green and gate numbers) — spec, plan,
      tasks, amendment done; `quickstart.md` not written: it records red/green and gate numbers, and no test was run (agent had no
      test runner) — write it with T023 / T031 / T033

## Phase 2: Tests first (run red, record in quickstart.md)
*Written before the code they cover; **not run** (the implementing agent had no test runner) — see them red on 048 first.*
- [X] T005 [P] `server/tests/fixtures/billing-reference.json` `consultationFee` + 4 cases (default null → null; own fee, null
      default; own 0; follow-up default 0) — red in `server/tests/billing/math.test.ts` and `client/src/test/components/billing/math.test.ts`
- [X] T006 [P] `server/tests/billing/setup-gates.test.ts` — check-in, walk-in check-in (no appointment created), walk-in visit,
      check-in invoice → 409 `setup_required` with `item`/`provider_id`/`path`; collection off passes; early arrival refused;
      chosen 0 keeps `invoice.no_consultation_fee`; issue refused unconfirmed and with an undecided consultation, passes after
      fee + refresh; completion stores no `free_follow_up`; `/encounters/:id/consultation` `fee_not_set`; visit-category `null`;
      Today `fee_missing`; `core.billing` off → no refusal; `setup.action_refused` logged without ids
- [X] T007 [P] `server/tests/billing/billing-confirmed.test.ts` — new clinic `null` defaults and confirmation; first save stamps and
      audits `billing_confirmed_at`; a later save keeps it; an emptied default stays
- [X] T008 [P] `server/tests/onboarding/onboarding.test.ts` — every clinic (no `signup_at`), `ready`, order and levels, missing
      providers (invited included) with their fees, branches without hours, `billing` from the column, hide 409 while not ready,
      receptionist 403, two organisations
- [X] T009 [P] `server/tests/signup/verify.test.ts`, `server/tests/platform/provision.test.ts`, `server/tests/cli/bootstrap.test.ts` —
      Owner `is_provider` when asked, `false` otherwise; validators accept / refuse the field
- [X] T010 [P] `server/tests/migrations/setup-readiness.test.ts` — data step replayed per organisation (0 → NULL, 150 kept, provider
      0 kept; confirmation from audit / issued invoice / payment / none); rollback file restores 0 and NOT NULL
- [X] T011 [P] Client red: `client/src/test/components/dashboard/OnboardingChecklist.test.tsx`, `test/layout/SetupBanner.test.tsx`,
      `test/layout/SetupRefusal.test.tsx`, AdminBillingSettings, `useTodayActions` / TodayCard, WalkInCheckInDialog,
      VisitServicesCard consultation row, Signup question; `admin/src` TenantCreate checkbox test

## Phase 3: Server
- [X] T012 Migration `server/prisma/migrations/20261029100000_setup_readiness/migration.sql` (with `-- rollback-safe:` line and
      the per-organisation data step) + `server/prisma/rollback/20261029100000_setup_readiness.sql`; `schema.prisma`; `prisma generate`
      (**not run** — run `prisma generate` before anything else)
- [X] T013 `server/src/shared/billing-math.ts` `consultationFee` → `number | null`; mirror `client/src/components/billing/math.ts`
- [X] T014 `server/src/shared/errors.ts` `setupRequired`; `shared/log/events.ts` `setup.action_refused`; locales en + ar `setup.*`
- [X] T015 `server/src/modules/invoice/invoice.service.ts` one `feeFor` helper for the five fee sites; `BillingSettings` nullable;
      `invoice.repository.ts` select `billing_confirmed_at`
- [X] T016 Gates: `checkInPaymentDue` / `walkInVisitPaymentDue` throw; `shared/checkin-payment.ts` `assertWalkInFeeSet` seam,
      registered in `invoice.hooks.ts`; `appointment.service.ts` `walkInCheckIn` calls it before `repo.createLocked`
- [X] T017 `invoiceForAppointment` refusal; `issueInvoice` billing + undecided-consultation refusals; `encounterLines` `feeUnset`,
      `systemReasonOf` / `targetReason`; `visitConsultation` `fee_not_set`
- [X] T018 `todayConsultationFees` `null` + card field `fee_missing` (`invoice.hooks.ts`); `encounter.visit-category.ts` `null` fee
- [X] T019 `modules/billing-settings/billing-settings.{service,repository}.ts` nullable defaults + `billing_confirmed_at`
- [X] T020 `modules/onboarding/onboarding.{service,repository}.ts` — items, levels, `blocks`, `missing`, `ready`, entitlement,
      `billingConfirmed` replaces the audit-log read
- [X] T021 Owner as provider: `platform-tenant.{service,validator}.ts`, `signup.{validator,service,repository}.ts`,
      `cli/bootstrap.ts` `--owner-is-provider` (usage text) — bootstrap keeps its own creation path (it never used
      `provisionTenant`); the flag sets `is_provider` on its Owner
- [X] T022 `server/tests/setup/auth.ts` `seedOrgBranchAdmin({ setup = true })`, `tests/setup/identity.ts`; check
      `cli/demo-clinic.ts:406` confirms before any issue; `scripts/seed.ts` leaves the dev clinic unset (no hidden feature) —
      also `tests/tenancy/fixtures.ts` `seedTenant` and `tests/isolation/tenant-routes.test.ts` `seedOrg` (both issue / walk in)
- [ ] T023 Server green: typecheck, lint, folders billing (per file), onboarding, signup, platform, cli, migrations, appointments,
      encounters, rbac, audit, locales, architecture (per file); `node scripts/check-migration-safety.mjs` — **not run (agent had
      no test runner)**

## Phase 4: Clinic app and console
- [X] T024 `client/src/api/client.ts` `SETUP_REQUIRED_EVENT` + `isSetupRefusal`; `api/{onboarding,billing-settings,appointments,public}.ts`
- [X] T025 `components/setup/setupSignal.ts`; `components/dashboard/OnboardingChecklist.tsx` (every clinic, two lists, links,
      *I treat patients myself*, `id="setup"`)
- [X] T026 `layout/SetupBanner.tsx` + `layout/SetupRefusal.tsx` mounted in `layout/AppShell.tsx` after `TenantStatusBanner`
- [X] T027 `pages/AdminBillingSettings.tsx` — *Not set* / *Free*, row badge, `?provider=`, unconfirmed alert, signal after saves
- [X] T028 `components/appointments/useTodayActions.tsx` (+ TodayCard / WaitingTable chip), `WalkInCheckInDialog.tsx`,
      `components/encounters/VisitServicesCard.tsx` consultation row
- [X] T029 `errors.providers_only` toast action *Mark me as a provider* (visit start and walk-in visit callers); signal after
      `AdminUsers` and `AdminBranchSettings` saves — the signal is done; the toast action is **not added**: the app never offers
      *Start visit* / *Walk-in visit* to a non-provider (`isProvider` gates both), so the 403 is unreachable from the UI — the
      offer lives on the setup card's provider step (*I treat patients myself*) instead
- [X] T030 `pages/Signup.tsx` *Do you also treat patients?*; `admin/src/pages/TenantCreate.tsx` checkbox; locales en + ar (client,
      admin); help topic `components/help/helpTopics.ts` + `public/locales/{en,ar}/help.json`
- [ ] T031 Client green: typecheck, lint, vitest 4 shards, `build:check`; admin typecheck, lint, vitest, `build:check` — **not run
      (agent had no test runner)**

## Phase 5: Journey and polish
- [X] T032 `e2e/critical-path.spec.ts` step 0: a check-in is refused with the link, then fees + *Save* (MVP §22 v1.47) — step 3b
      checks the *Finish setup* bar and the unconfirmed alert, then chooses the fees (0) and saves; the refused check-in itself
      is proven by the server suite, not repeated in the journey
- [ ] T033 Full local gate (AGENTS.md §3), numbers in `quickstart.md`; browser walk as `clinic_app` (solo doctor sign-up; an
      upgraded clinic; a receptionist refused with *Ask an owner or admin*) or "not checked in a browser" — **not run (agent had
      no test runner); not checked in a browser**
- [X] T034 Docs (AGENTS.md §7): `phases.md` item, `specs/README.md` row 049, `docs/status-report.md` row + hand-off,
      `CLAUDE.md` `# 049` block, `docs/todo-later.md` (*049*: D1 answer, clinics without `core.billing`), user stories
      `docs/user-stories-and-workflows.md` + `.ar.md`, `docs/operations/first-day-setup.md` (the *Finish setup* list replaces the
      checklist paragraph), `go-live-checklist.md` §E, `release-rollback.md` (the rollback file)
- [ ] T035 Independent review of the diff (gates, data step, fixtures); fix findings test-first — not done (after the gate)
- [ ] T036 Report to the owner (AGENTS.md §4 format); merge `--no-ff` only after "merge"; push `master` and the branch
