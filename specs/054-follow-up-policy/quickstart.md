# Quickstart — 054 Follow-up policy

**Owner walk (2 clicks to set the policy):** Administration → Billing settings → *Follow-up policy* card → *Save follow-up policy*.
The *Finish setup* item *Set the follow-up policy* clears on the first save.

**The tester's scenario:** register a patient and check in as a new consultation (pay the fee) — never open the visit. Three days
later check in the same patient with the same doctor: the alert says *Follow-up — consultation on … with Dr …, 0 of 1 used, until …*,
the Today card shows *Follow-up 0/1* and no second consultation fee is charged. A second follow-up inside a 1-follow-up window is a
new consultation (charged), and starts a new window.

## Gate (2026-10-31, worktree `clinic_system_wt_claude`, disposable Postgres/Redis)

- Server: `tsc` (src + tests) clean; Jest, one file per process — new: `workspace/arrival-category` 10, `billing/follow-up-policy` 7,
  `migrations/follow-up-policy` 3, `onboarding` 14; existing folders `workspace`, `billing`, `appointments`, `encounters`, `cycle`, `cli`
  (95 files) and `architecture`, `migrations`, `organizations`, `signup`, `modules`, `platform` (85 files): all pass except
  `appointments/early-check-in` *moves the appointment to today at the current time* (expects a 45-minute slot, gets 17 when run in the last
  hour of the clinic's day — the slot is capped at midnight; time-of-day dependent, not changed by this feature).
  Tests changed because the answer's shape changed (named in the commit): `workspace/visit-category` (2: `anchor` is `{ appointment_id, date }`,
  new `follow_up_basis`), `billing/free-follow-ups` (1: anchor shape).
- Migration safety: `OK prisma/migrations/20261030200000_follow_up_policy/migration.sql`.
- Client: `tsc -b` clean; Vitest 4 shards one after another = 341 files, 3300 tests pass (1 skipped); `build:check` 263.7 KB of 267 KB.
  Tests changed: `AdminOrg.window` (window / allowance moved to the card), `AdminBillingSettings` (the 049 default-fee rule is tested on
  the new-consultation default), three mocks of `anchor`.

## Rollback

`prisma/rollback/20261030200000_follow_up_policy.sql` (drops the columns and the index; each visit keeps its own category).
