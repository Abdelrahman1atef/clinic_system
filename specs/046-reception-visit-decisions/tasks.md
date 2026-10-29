# Tasks: Reception and Visit Decisions (CLN-03, CLN-12, CLN-14)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md). Lane 3. Tests written first and seen failing. One test process at a
time on this machine.

## Phase 1: Setup
- [X] T001 Worktree `../clinic_system-046` on branch `046-reception-visit-decisions` from `master` (1083624)
- [X] T002 Code map (search agent): check-in, gate, ticket trigger, admit-unpaid, no-show, reopen, availability, messages
- [X] T003 MVP spec v1.44: §8 rules 28–31 + rule 24 note + transitions note, §9 rule 25, §18, §21 Appointment 5 / 11–13,
      entity columns, API list; owner decisions recorded in `docs/todo-later.md` and the audit sign-off file

## Phase 2: Early check-in and no-show (US1, US2)
- [X] T004 Tests: `early-check-in.test.ts`, `no-show-undo.test.ts`, `ticket-date-move.test.ts`
- [X] T005 Migration `reception_decisions` (`appointments.early_from_date`, `encounters.reopened_at`, `reopened_by`); schema
- [X] T006 Early check-in (409 / move / ticket / warning / announce), forced payment gate, admit-unpaid refusal
- [X] T007 Early no-show 409, `POST /:id/undo-no-show`, count decrement (undo and PUT re-book), ticket cleared on date moves

## Phase 3: Reopen keeps the appointment (US3)
- [X] T008 Tests: `reopen-keeps-appointment.test.ts`
- [X] T009 `reopenEncounter` without the appointment move; `reopened_at` / `reopened_by` on detail, list, timeline

## Phase 4: Bulk reschedule (US4)
- [X] T010 Tests: `bulk-reschedule.test.ts` (+ route fixture / audit registry)
- [X] T011 `appointment.bulk.ts`, route, validator, notices, messages (`sendFirstAvailable`), audit

## Phase 5: Clinic app
- [X] T012 Tests: AppointmentDialog early check-in / no-show / undo; Encounter + timeline mark; BulkRescheduleDialog
- [X] T013 `api/appointments.ts`, AppointmentDialog + EarlyCheckInDialog, Today actions, visit / list / timeline mark,
      CalendarGrid *Reschedule day* + BulkRescheduleDialog; en + ar

## Phase 6: Polish
- [X] T014 Full local gate (server, clinic, console, kit, site; lint, types, builds, migration checks)
- [X] T015 Docs: phases, specs/README, status report, CLAUDE.md, todo-later
- [X] T016 Report to the owner — merged 2026-10-29 on "merge"
