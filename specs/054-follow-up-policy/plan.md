# Plan — 054 Follow-up policy

**Spec**: [spec.md](./spec.md) · **Tasks**: [tasks.md](./tasks.md) · MVP v1.54 · Lane 3 (go given; merge on "merge").

## Where the rule lives today (read these first)

| Concern | File |
|---|---|
| The rule (pure) | `server/src/shared/visit-category.ts` — `visitCategoryFor({ provider_id, day, timeZone, windowDays, encounters, freeFollowUps })`; anchor = completed `new_consultation`; allowance counts completed `follow_up` without a completed procedure |
| History read | `server/src/modules/encounter/encounter.repository.ts` `findVisitHistory` (encounters, `status not cancelled`, `has_procedures`) → `VisitHistoryRow` |
| New visit category | `encounter.service.ts` `categoryOfNewVisit` (line ~184) used by `createEncounter` (`repo.create(..., categoryOf)`) |
| Answer + Today card | `encounter.visit-category.ts` `visitCategoryOf` (GET `/appointments/visit-category`), `boardCategories` (Today field `visit_category`, `follow_ups_since_consultation`) |
| Fees | `invoice.service.ts` `feeFor(provider, category, settings)`; check-in paths read `visit?.visit_category ?? visitCategoryOf(...)` (~line 504, ~613); `draftOnCompletion` `free_follow_up` |
| Arrival writes | `appointment.service.ts` `transition` (check-in / early), `walkInCheckIn`, `admitAfterPayment`; encounter without appointment creates a walk-in appointment (`encounter.service createEncounter`) |
| Settings | `organizations.follow_up_window_days` (default 14), `free_follow_ups` (1–20 / NULL), `default_follow_up_fee` (NULL = not set, 049), `users.follow_up_fee`; UI `client/src/pages/AdminOrg.tsx` (window + allowance), `AdminBillingSettings.tsx` (fees) |
| To-do | `server/src/modules/onboarding/onboarding.service.ts` item `free_follow_ups` (line ~89), client `components/dashboard/OnboardingChecklist.tsx` |

## Design

1. **Fix the category at the arrival** (FR-002). Add `appointments.visit_category VisitCategory?`. Compute it with the same
   pure rule in the arrival's own write: extend the arrival paths to call one helper `categoryAtArrival(tx, appointment)` in
   the **encounter** module (it owns the rule; register it through a seam the appointment module calls — e.g.
   `shared/arrival-category.ts` `registerArrivalCategory(fn)` / `arrivalCategory(...)`, like `shared/checkin-payment.ts`, so
   the appointment module still imports nothing from encounter). Read the history inside the same transaction (row lock on
   the patient+provider pair is not needed — two arrivals of the same pair in one minute are not a real case; note it).
2. **History = arrivals** (FR-001/004). New repository read `findArrivalHistory({ patient_id, provider_id, before })` in the
   encounter repository: arrived appointments (statuses awaiting_payment / checked_in / in_progress / completed, fixed
   `visit_category` not NULL) with `date`, `id`, `has_completed_procedure` (via the linked live encounter) and `case_closed`
   / `case_closed_at` of the linked encounter; plus legacy encounters with no appointment (as today). Map both to one
   `VisitHistoryEntry` shape (`day`, `category`, `status: 'arrived'`, `has_procedures`, `case_closed_on`).
3. **The pure rule** (`visit-category.ts`): anchor = latest `new_consultation` entry (any arrived status) within the window,
   not followed by a case close of that provider; count follow-up entries after it with `!has_procedures`; return
   `{ category, basis }` (FR-005). Keep the function signature additive (`entries` instead of `encounters`, or both during
   the change) and keep every old fixture case green unless the new rule changes its answer — list those cases in the commit.
4. **Encounter copies** the appointment's fixed category (FR-003) in `createEncounter`; legacy path unchanged.
5. **Answer + card** add `follow_up_basis` (FR-005); `boardCategories` reads the fixed category for arrived cards (no
   recomputation) and computes for not-yet-arrived ones.
6. **Settings card + stamp** (FR-006/007): move the window + allowance inputs from `AdminOrg` into a *Follow-up policy* card on
   `AdminBillingSettings` next to the default follow-up fee (keep the server fields where they are; one save may call two
   endpoints — prefer extending `PUT /billing-settings` to accept `follow_up_window_days` / `free_follow_ups` so it is one
   request and one audit entry; the Owner-only rule of Organization Write must still hold → check the billing-settings
   route's permission first; if it is not Owner-only, keep the organisation endpoint and send two requests). Stamp
   `follow_up_policy_confirmed_at` on the first save. Onboarding item `follow_up_policy`.
6a. **Snapshot + lock** (FR-004a/b): the arrival helper takes `pg_advisory_xact_lock(hashtextextended(org||patient||provider, 0))`
   (through the repository — raw SQL only as a tagged `$queryRaw` / `$executeRaw`), reads the history, fixes the category
   and, for a `new_consultation`, writes the two policy snapshots in the same transaction. The pure rule takes the anchor's
   own window / count. Chosen over the document's separate `FollowUpEntitlement` / `FollowUpRedemption` tables (§5.4, a
   recommendation): the same rules (FU-003/005/008) with two columns and no new table, RLS policy or tenant-tables class —
   say so in the report; switch to the tables only if the owner asks.
7. **Migration** (FR-009) with a rollback file and a replay test (pattern: `server/tests/migrations/reception-money-grants.test.ts`).
8. **Client alert** `components/appointments/FollowUpBasisNote.tsx` (kit `Alert`, info / warning), used by the four places in
   FR-011; Today chip in `useTodayActions` chips (`followUp`) shown by `TodayCard` and `WaitingTable`.

## Constitution check

Layering (repository-only Prisma, service logic, response helpers) ✔ · i18n en + ar ✔ · tokens only ✔ · RLS: new column on
an existing forced-RLS table, no new table ✔ · audit: settings change audited as today ✔ · migration additive + data step with
rollback ✔ (H5 approved) · §20 unchanged (no new permission) ✔ · spec amendment first (v1.54) ✔.

## Risks

- Every test that books → checks in → opens a visit twice for one patient may change category; run `tests/workspace`,
  `tests/billing`, `tests/appointments`, `tests/encounters`, `tests/reports`, `tests/cycle`, `tests/cli` (demo data builds
  history) one file per process.
- The demo CLIs build history through the services — they must still produce believable categories.
- Two arrivals of the same pair in one transaction window (concurrency) — documented, not handled.

## Gate (AGENTS.md §3, Lane 2/3)

Server: typecheck, lint, Jest one file per process for `workspace`, `billing`, `appointments`, `encounters`, `reports`,
`cycle`, `onboarding`, `cli`, `migrations`, `architecture`, `invoices`, `walk-in` folders that exist; migration safety. Client:
typecheck, lint, 4 shards, build:check. Record numbers in `quickstart.md` and the status-report row.
