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
