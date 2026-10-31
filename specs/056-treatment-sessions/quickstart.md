# Quickstart — 056 Treatment sessions

**Prerequisites**: 054 merged or stacked; a clinic with a doctor, a patient and an Accepted treatment plan (two planned procedures).

1. **Estimate** — open the plan → *Sessions* card → set *Expected sessions* 3 → the card reads *Sessions 0 of 3 done*.
2. **Book** — *Book session* → the dialog is filled (patient, plan's doctor, plan) → pick a slot → the calendar and the Today board show
   *Session 1 of 3 — TP-…*.
3. **Arrive** — check in on the day: no consultation fee, no payment step; the card chip reads *Session 1/3*; *Open visit* opens a visit
   linked to the plan, header *Session 1 of 3*; record a procedure of the plan → completes the planned item as today.
4. **Raise** — *Expected sessions* 3 → 4: the dialog asks for the medical reason; saved, audited; prices unchanged.
5. **Cancel / no-show** — cancel the 2nd booked session: the plan lists it greyed; the next live session is numbered 2.
6. **Check-up** — a return visit 22 days later (not booked from the plan): decided by 054's follow-up policy (not a session).

**Run**: server `tests/treatment-plans/sessions*.test.ts`, `tests/billing/session-visits.test.ts`, `tests/migrations/treatment-sessions.test.ts`;
client `src/test/components/treatment-plans/*Session*`. Gate numbers are added here at the end of implementation.

## Gate (2026-10-31, worktree `clinic_system_wt_claude`, disposable Postgres/Redis)

- Server: `tsc` (src + tests) clean; Jest, one file per process — new: `treatment-plans/sessions` 9 (estimate, reason, audit, booking refusals,
  session arrival without a consultation fee, Today chip, visit link / unlink, numbering after a cancel, old plans unchanged, system reason),
  `migrations/treatment-sessions` 3, `workspace/arrival-category` 11 (+1 case: sessions never anchor, a case closed on one still ends the window);
  existing `treatment-plans`, `workspace`, `appointments`, `encounters`, `billing`, `cycle`, `reports`, `migrations`, `architecture`, `cli`, `rbac`
  (178 files) all pass. Changed because the answer grew: `workspace/today-stats` (new figure `treatment_sessions`).
- Migration safety: OK for `20261031100000_treatment_sessions_enum` and `20261031100100_treatment_sessions` (and 054's migration).
- Client: `tsc -b` clean, lint no errors; Vitest 4 shards one after another = 343 files, 3,300+ tests pass (new `SessionsCard` 6; changed
  `ClinicDashboard` legend now lists *Treatment session*); `build:check` 264.2 KB of 267 KB.
- Not done: no browser walk; the calendar grid and appointment lists do not show *Session k of N* yet (Today board, plan page, visit do).
