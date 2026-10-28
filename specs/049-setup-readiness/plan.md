# Implementation Plan: Setup Readiness — *Finish setup* before work

**Branch**: `049-setup-readiness` | **Date**: 2026-10-28 | **Spec**: [spec.md](./spec.md) | **MVP**: v1.47 ([mvp-amendment.md](./mvp-amendment.md))
**Base**: `master` after 045 (minor-unit money), 046, 047 (`worksIn`), 048 (`free_follow_ups`, *Send bill*) merge. Line numbers
below are from the `clinic_system-047` worktree (ce8f70d) and will move; the functions named are the anchor.

## Summary
"Not set" becomes NULL for the clinic's default consultation fees; `consultationFee` answers `null` for an undecided fee and
billing's gates refuse — with a link — only the actions that need it (check-in / walk-in while collecting first, a walk-in visit,
the check-in invoice, issuing a visit invoice). Billing settings get a first-confirmation time that gates issuing. The 031
onboarding checklist becomes the *Finish setup* list for every clinic (required vs recommended), with a banner and one global
refusal toast. Provisioning (sign-up, console, `bootstrap`) can make the Owner a provider.

## Technical Context
TypeScript 5.9 / Express 5 / Prisma 5 / PostgreSQL 15 (forced RLS) / React 19 + Vite + `@clinic/ui`. Tests: Jest + Supertest
(server), Vitest + RTL (client, admin), one Playwright step. No new dependency, environment variable, permission, table or index.

## Constitution Check
| Gate | Status |
|---|---|
| I Spec — MVP v1.47: §5 SR1–SR9, §8 rules 22–23, §9 rule 8, §12 rules 12/14/17/27/28/35, §25 P15, §26 G21–G22, §19, §20 note, §21 | ✅ amendment first (Lane 3) |
| II Roadmap — `phases.md` Phase 6 item "Setup readiness (049)"; `specs/README.md` row 049 | ✅ |
| III Bilingual — every key en + ar (server `setup.*`, client `setup.*`, `billingSettings.*`, `help`) | ✅ |
| IV Design system — kit `Card`, `Alert`, `Badge`, `SegmentedControl`, `Checkbox`, `Toast` action; tokens only | ✅ |
| V Envelope — refusals are `AppError` through `errorResponse`; no new route | ✅ |
| VI Layers — counts in `onboarding.repository.ts`; gates in `invoice.service.ts`; the seam in `shared/checkin-payment.ts`; migration via `migrate dev` | ✅ |
| VII JWT + §20 — no new route or pair; audit: the confirmation is in `billing_settings`' own entry; `is_provider` through the audited `PUT /users/:id` | ✅ |
| VIII Tenancy — no new table; every count takes `organization_id`; data step runs per organisation under `set_config` (047 pattern) | ✅ |
| IX Tests first — each gate red on `master`; fixture parity; two-organisation test on `GET /onboarding` | ✅ |
| 1.2.0 migrations — `DROP NOT NULL` is not compatible with the previous release (it calls `.toString()` on the defaults, `billing-settings.service.ts:25-26`): `-- rollback-safe:` line + `prisma/rollback/…_setup_readiness.sql` | ✅ documented |
| 1.3.0 / 1.4.0 — platform route `POST /platform/tenants` keeps its chain (validator gains one field); `pending_signups` stays RLS-exempt (`tests/architecture/rls.test.ts:15`); entitlement: billing items only with `core.billing` (`config/modules.ts:40`) | ✅ |
Complexity Tracking: none.

## Data model and migration `server/prisma/migrations/20261029100000_setup_readiness/` (timestamp after 048's)
```sql
-- 049 (MVP v1.47 §5 SR2–SR4): "not set" ≠ 0 for the clinic's default consultation fees; the billing settings' first confirmation;
-- the sign-up's "Do you also treat patients?". rollback-safe: the previous release reads the default fees as numbers — run
-- prisma/rollback/20261029100000_setup_readiness.sql (NULL → 0, NOT NULL, DEFAULT 0, columns dropped) before redeploying it.
ALTER TABLE "organizations" ALTER COLUMN "default_new_consultation_fee" DROP NOT NULL, ALTER COLUMN "default_new_consultation_fee" DROP DEFAULT;
ALTER TABLE "organizations" ALTER COLUMN "default_follow_up_fee" DROP NOT NULL, ALTER COLUMN "default_follow_up_fee" DROP DEFAULT;
ALTER TABLE "organizations" ADD COLUMN "billing_confirmed_at" TIMESTAMP(3);
ALTER TABLE "pending_signups" ADD COLUMN "owner_is_provider" BOOLEAN NOT NULL DEFAULT false;
-- DATA STEP (D1 A), one organisation at a time under its policies (as 20261027210000_branch_access/migration.sql:30-43):
--   default fees: NULLIF(value, 0); billing_confirmed_at = LEAST(first audit_logs row with entity_type 'billing_settings',
--   first invoices.issued_at, first payments.created_at) — NULL when none. Provider fees untouched.
```
Prisma: `default_new_consultation_fee Decimal? @db.Decimal(…)` (045's precision), `default_follow_up_fee Decimal?`,
`billing_confirmed_at DateTime?` (`schema.prisma:503-514`); `owner_is_provider Boolean @default(false)` on `PendingSignup`
(`schema.prisma:3595-3618`). `shared/tenant-tables.ts`: no change (columns of classified tables). Export carries them.

## Server
- `shared/billing-math.ts:180-189` `consultationFee` → `number | null`; `settings` defaults `number | null`. Mirror
  `client/src/components/billing/math.ts:181-190`; fixture `tests/fixtures/billing-reference.json:187-191` + 4 cases (default
  null → null; own fee with null default → own; own 0 → 0; follow-up own null, default 0 → 0).
- `shared/errors.ts`: `setupRequired(item, { provider?, path })` → 409 with details `{ code: 'setup_required', item,
  provider_id?, path }`, message `setup.consultation_fee_not_set` / `setup.billing_not_confirmed`; `shared/log/events.ts`
  `setup.action_refused` (item, route).
- `shared/checkin-payment.ts:36-50`: + `registerWalkInFeeCheck` / `assertWalkInFeeSet(query)` (no-op when nothing registered).
- `modules/invoice/invoice.service.ts` (one helper `feeFor(provider, category, settings)` replaces the five copies at :131-135,
  :376-380, :410-414, :514-518, :1336-1340):
  - `checkInPaymentDue` :483-500 — after the collect/today checks, fee `null` → throw `setupRequired` (only with `core.billing`).
  - `walkInVisitPaymentDue` :506-524 — collect on and fee `null` → throw; new `walkInFeeSet` registered in `invoice.hooks.ts:119-121`.
  - `invoiceForAppointment` :441-442 — `null` → `setupRequired`; `0` → 422 `invoice.no_consultation_fee` as today.
  - `encounterLines` :129-163 returns `feeUnset`; `systemReasonOf` :176-180 / `targetReason` give no reason when `feeUnset`.
  - `visitConsultation` :371-394 — state `fee_not_set`, `fee: null`; `ConsultationState` gains it.
  - `issueInvoice` :1180 — before the transaction: `settings.billing_confirmed_at` null → `setupRequired('billing')`; a visit
    invoice without a check-in invoice billing its consultation and with fee `null` → `setupRequired('consultation_fees')`.
  - `todayConsultationFees` :1326-1347 → `null`; new card field `fee_missing` registered in `invoice.hooks.ts` (:59-90 pattern).
  - `settingsOrThrow` :82 / `repo` select `invoice.repository.ts:302` add `billing_confirmed_at`; type `BillingSettings` nullable.
- `modules/appointment/appointment.service.ts:1010-1022` `walkInCheckIn` — `await assertWalkInFeeSet(...)` before
  `repo.createLocked`; `transition` :739 needs no change (the gate throws before `updateFromStatus`).
- `modules/encounter/encounter.service.ts:226-230` — unchanged call; the gate throws. `encounter.visit-category.ts:53-67` —
  `consultation_fee: fee === null ? null : fromCents(fee)` (no more `?? 0` at :59); `encounter.repository.ts:190` unchanged.
- `modules/billing-settings/billing-settings.service.ts`: `settingsOf` :22-35 → defaults `string | null`, + `billing_confirmed_at`;
  `updateSettings` :89-113 sets `billing_confirmed_at` when null (diffed in the same audit entry); repository select :5.
- `modules/onboarding/`: `onboarding.service.ts:21-34` items → `{ key, required, path, blocks }` in order provider,
  consultation_fees, billing, hours, then profile, rooms, services, staff (now recommended), messaging, first_patient,
  first_appointment; `facts` :51-73 adds `missing`; `checklist` :76-87 adds `ready`, drops billing items without `core.billing`;
  `hide` :89-93 unchanged. `onboarding.repository.ts`: + `activeProviders` (id, names, own fees; status active|invited,
  `is_provider`), `defaultFees`, `branchesWithoutHours` (active branches without an open `working_hours` row), `billingConfirmed`
  replaces `billingSaved` :27 (the audit-log read goes).
- Provisioning: `platform-tenant.service.ts:394` `owner.is_provider?: boolean` → `userRepository.create` :469-481;
  `platform-tenant.validator.ts:63-65` `optionalBoolean('owner.is_provider')`; `signup.validator.ts:7-23` optional boolean
  `owner_is_provider`; `signup.service.ts:76-93` store it, `:160` pass it; `signup.repository.ts`; `cli/bootstrap.ts:103-113`
  `--owner-is-provider` (+ usage text). `cli/demo-clinic.ts:406` already confirms billing — check it runs before any issue.
- Locales `server/src/config/locales/{en,ar}/translation.json`: `setup.consultation_fee_not_set`, `setup.billing_not_confirmed`.

## Client (`client/src`)
- `api/client.ts:434-436` pattern: 409 with `details.code === 'setup_required'` → `SETUP_REQUIRED_EVENT`; `isSetupRefusal(err)`
  lets local handlers skip their own toast. `api/onboarding.ts` types (`ready`, `blocks`, `missing`, new keys);
  `api/billing-settings.ts:21-22` nullable defaults + `billing_confirmed_at`; `api/appointments.ts:363,441` nullable fee, `fee_missing`.
- `components/setup/setupSignal.ts` (`notifySetupChanged` / `onSetupChanged`, as `documents-refresh.ts`) — no new global store.
- `components/dashboard/OnboardingChecklist.tsx` → title *Finish setting up your clinic*, shown for every clinic (drop the
  `signup_at` condition :38), two lists (*Needed before work* with what each blocks / *Recommended*), missing doctors as links
  `/admin/billing?provider=<id>`, branches `/admin/branch`, *I treat patients myself* (`usersApi.update(me, { is_provider: true })`,
  Users Write, not already a provider) and *Add a doctor*; `id="setup"` anchor; refreshes on the signal.
- `layout/SetupBanner.tsx` in `AppShell.tsx:44-46` (after `TenantStatusBanner`): Organization Read, `ready === false`, clinic
  writable; text + count + *Finish setup* → `/dashboard#setup`; not on the dashboard itself.
- `layout/SetupRefusal.tsx` (as `EntitlementRefusal.tsx`) mounted beside it: toast with the server message, action *Fix it*
  (`details.path` + `?provider=`) when the user holds Services Write (fees, billing) / Branches Write (hours), else adds
  `setup.ask_manager`; fires the signal.
- `pages/AdminBillingSettings.tsx`: `formOf` :30-41 maps `null` → ''; submit :99-109 sends a default only when typed (never '');
  placeholders *Not set* / "Clinic default: X" (:238, :248); *Not set* `Badge` per provider row whose effective fee is null;
  `?provider=` focuses that row; unconfirmed `Alert` above the form; hint "0 = free"; after save `notifySetupChanged()`.
- `components/appointments/useTodayActions.tsx:96,124-125`: `card.fee_missing` → no *Check in* / *Check in and pay*; a notice
  chip "Fee not set" with the link for Services Write holders (TodayCard / WaitingTable rows).
- `components/appointments/WalkInCheckInDialog.tsx:93`: `consultation_fee === null && required` → notice + link, *Check in* disabled.
- `components/encounters/VisitServicesCard.tsx` `ConsultationRow`: state `fee_not_set` → *Fee not set* + link.
- 403 `errors.providers_only` on *Start visit* / *Walk-in visit* → toast action *Mark me as a provider* for Users Write holders.
- `pages/Signup.tsx:23,112`: `SegmentedControl` *Yes / No*, `value: null` until chosen, required before submit; `api/public.ts`.
- After saves in `AdminUsers`, branch hours (`AdminBranchSettings`): `notifySetupChanged()`.
- Help: `components/help/helpTopics.ts` + `public/locales/{en,ar}/help.json` topic *Finish setting up your clinic*.
- Locales `public/locales/{en,ar}/translation.json`: `setup.*`, `onboarding.*` new keys, `billingSettings.not_set|free_hint|
  unconfirmed`, `signup.treats_patients*`.

## Console (`admin/src`)
- `pages/TenantCreate.tsx:104,186-188`: kit `Checkbox` "The owner also treats patients" → `owner.is_provider`; en + ar keys.

## Tests (written first, each seen red)
- Server: `tests/billing/setup-gates.test.ts` (US1, US5: four entry points 409 with details; walk-in check-in creates no
  appointment; collect off passes; early arrival refused; chosen 0 keeps `no_consultation_fee`; issue refused unconfirmed and
  with an undecided consultation, passes after fee + refresh; completion stores no `free_follow_up`; consultation state
  `fee_not_set`; visit-category `null`; Today `fee_missing`; `core.billing` off → no refusal); `tests/billing/billing-confirmed.test.ts`
  (first save stamps and audits, later save keeps it, defaults cannot be cleared, new clinic `null`s);
  `tests/onboarding/onboarding.test.ts` extended (every clinic, `ready`, missing doctors / branches, invited provider listed,
  hide 409, receptionist 403, two organisations); `tests/signup/verify.test.ts`, `tests/platform/provision.test.ts`,
  `tests/cli/bootstrap.test.ts` (Owner `is_provider`; a new clinic starts with `null` fees and no confirmation);
  `tests/migrations/setup-readiness.test.ts` (data step replayed: 0 → NULL, 150 kept, provider 0 kept, confirmation from audit /
  invoice / none; the rollback file restores 0); `tests/billing/math.test.ts` via the fixture.
- `tests/setup/auth.ts:58-61` `seedOrgBranchAdmin({ setup = true })` and `tests/setup/identity.ts:7`: the shared test clinic is
  **set up** (defaults 0 chosen, confirmed) unless a test passes `setup: false` — the gate tests use the unset clinic, and the
  provisioning tests prove new clinics start unset (no fixture hides production behaviour, AGENTS.md §9).
- Client: `test/components/dashboard/OnboardingChecklist.test.tsx`, `test/layout/SetupBanner.test.tsx`,
  `test/layout/SetupRefusal.test.tsx`, AdminBillingSettings, useTodayActions / WalkInCheckInDialog, Signup, `math.test.ts`
  fixture; admin `TenantCreate` test. e2e `critical-path.spec.ts`: after sign-in, a check-in is refused, then fees + *Save*.
- Gate: AGENTS.md §3 — server folders billing (per file), onboarding, signup, platform, cli, migrations, appointments,
  encounters, architecture (per file), locales; client 4 shards + `build:check`; admin; migration safety script.
