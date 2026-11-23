# Tasks — 067 Doctor queue and second arrival

- [X] T001 [US2] Server tests first: `server/tests/appointments/second-arrival.test.ts` (walk-in twice, booking check-in
  after a walk-in, confirm, Done / No-show not counted, other branch not counted, the 409 details).
- [X] T002 [US2] Server rule: repository look-up, `transition` and `walkInCheckIn`, validators, locale keys (en/ar).
- [X] T003 [US2] Existing server tests that check one patient in twice on one day: confirm deliberately or use another patient.
- [X] T004 [US2] Client: API flags, `SecondArrivalNotice`, walk-in dialog, row check-in, appointment dialog; tests.
- [X] T005 [US1] Client: `DoctorQueue` + mount in `WaitingList` for the doctor's board; tests (main button per state,
  tabs and counts, *Checked in twice*, reception keeps the table).
- [X] T006 Locales en/ar, help topic text, user stories (en/ar).
- [X] T007 Gate: server folders that check in (appointments, waiting-room, encounters, billing check-in files, cycle,
  treatment-plans, audit, workspace, reports, rbac, branches, architecture, cli), client typecheck / lint / 4 shards /
  build:check; record in `quickstart.md`.
- [X] T008 phases.md, specs/README.md, claude-queue-done.md; merge.
