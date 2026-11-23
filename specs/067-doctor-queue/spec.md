# Feature 067 — Doctor queue and second arrival

**Branch** `067-doctor-queue` · **Date** 2026-11-23 · **Status** approved (owner decisions 2026-11-23)

**Source** owner request 2026-11-23: "redesign the visit time table to make it more simple for doc who need quick easy way
to use for the visits, and also handle this scenario: the patient comes once to reception 1 and is saved in the system
but the visit has not started, comes again in the shift of reception 2 and is signed in again — the doctor sees 2 visits
for the same patient." Decisions (2026-11-23): *Simple list* for the doctor; *Warn only* for a second check-in.

**Spec** [MVP v1.66](../../docs/mvp-specification-v1.md) §8 rules 32–33 (amend rule 27; use rules 4, 18, 22, 23, 25,
26). **Phases** [phases.md](../../phases.md) Phase 16, items 16.1–16.2.

## User stories

### US1 (P1) — The doctor works through the day from one simple list

A doctor opens the dashboard and sees their own arrivals as a list with three tabs (*Waiting*, *In chair*, *Done*). Each
row has one main button for the next step: *Call*, *Start visit*, *Continue visit* or *Open visit*. Everything else is
under *More*. No reception or payment columns.

**Acceptance**: a checked-in patient not yet called shows *Call* (when the doctor may call), after the call *Start visit*;
a visit in progress shows *Continue visit*; a completed visit *Open visit*; a patient at the desk paying shows *At the desk
— paying* without a button. Reception, the Owner and the Admin still see the full table.

### US2 (P1) — A second check-in of the same patient is confirmed first

Receptionist 1 checks Sara in (ticket 7). Later receptionist 2 tries to check her in again, by walk-in or by checking in
her booking. The system shows "Sara is already checked in today: ticket 7, Dr. Dina, waiting since 10:15, checked in by
Ahmed" with *Keep the existing check-in* (default) and *Check in again*.

**Acceptance**: without confirmation nothing is written (409 `appointment.patient_already_arrived` with the arrivals);
with `confirm_second_arrival: true` the check-in goes ahead with the warning `appointment.second_arrival`; an earlier
Done / No-show / Cancelled arrival does not count; another branch does not count. On the doctor's list two open
arrivals of one patient both say *Checked in twice*.

## Requirements

- **FR-001 (US1, rule 32)** The doctor's board shows the simple list; other users keep the rule 27 table.
- **FR-002 (US1, rule 32)** One main button per row from the row's existing actions; the rest under *More*; past days
  keep the v1.52 read-only actions.
- **FR-003 (US2, rule 33)** Server check on arrival check-in and walk-in, same branch and clinic day, open statuses only,
  any doctor; 409 with arrivals unless confirmed; the warning on the confirmed answer.
- **FR-004 (US2, rule 33)** Walk-in dialog, Today card / table check-in and the appointment dialog show the arrivals and
  offer keep / check in again, keeping what was typed.
- **FR-005** Arabic and English, RTL, 390 px and 1366 px.

## Success criteria

- **SC-001** A doctor reaches *Start visit* for the next waiting patient in one click from the dashboard.
- **SC-002** A second check-in of an already-checked-in patient never happens without the desk confirming it.
