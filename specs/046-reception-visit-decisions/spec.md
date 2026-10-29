# Feature Specification: Reception and Visit Decisions (audit Wave 2 — CLN-03, CLN-12, CLN-14)

**Feature Branch**: `046-reception-visit-decisions`

**Created**: 2026-10-27

**Status**: In progress (AGENTS.md Lane 3 — H1 spec amendment, H2 permissions). Owner decisions of 2026-10-27 (two rounds
of questions in the session; recorded in `docs/todo-later.md` *046* and the audit sign-off file).

**Input**: `docs/audits/2026-10-25-production-readiness/08-findings-register.md` **CLN-03** (W-05: check-in / no-show on
any day — wrong visit, payment gate skipped, wrong day's ticket, no-show counts never reversed — with C4-16), **CLN-12**
(reopening a completed visit reopens its appointment, contradicting §8 *Completed — terminal*), **CLN-14** (no bulk
reschedule when a provider calls in sick, §21 Appointment 5). TEN-02 (branch access) follows as feature 047.

## Owner decisions (2026-10-27)

- **Early check-in**: a patient may be checked in before (or after) the appointment's day, after a warning; the
  appointment **moves to today** (today's ticket, visit and reports; its old slot is freed). Payment is **mandatory**:
  no *Let in without payment* for it, and the doctor cannot start the visit until it is paid.
- **No-show**: may be marked at any time, after a warning when the appointment's time has not come yet; **undoing** a
  no-show lowers the patient's no-show count again.
- **Reopen a completed visit**: the appointment **stays Completed**. The visit keeps its own times — created, completed,
  reopened (when, by whom) — and is marked **Edited after completion** on the visit and the patient timeline.
- **Doctor calls in sick**: a **bulk reschedule** — from the doctor's day, pick appointments, move them to another doctor
  and/or day (or cancel them) and message each patient in one go.

## User Stories

### US1 — An early arrival is seen today, paid first (P1)
A patient booked for Thursday arrives on Tuesday. The receptionist opens the appointment and presses *Check in*; the app
warns that it is booked for Thursday and that checking in moves it to today and needs payment first. On *Check in today*
the appointment is today's — at the current time with the same doctor and length, today's ticket — and, when a fee is
due, waits in *Awaiting payment* until the check-in invoice is paid; *Let in without payment* is not offered, and the
doctor cannot start the visit before the payment. Thursday's slot is free again.

**Acceptance**: without the confirmation the server answers 409 `appointment.not_today` (the booked date named); with it
the appointment's `date` is today, `start_time` now, `early_from_date` the old date, a ticket of today's numbering;
`POST /:id/admit-unpaid` answers 409 `appointment.early_payment_required`; a visit cannot be started while Awaiting
payment (unchanged); an overlap with the doctor's other bookings today is only a warning (as for a walk-in); the doctor is
told of the move (in-app, rule 23 (a) of §13).

### US2 — A no-show is never silently early, and can be undone (P1)
*No-show* on an appointment whose time has not come asks first; undoing a no-show (*Undo no-show*) puts the appointment
back to Scheduled at its own time — even a past one — and lowers the patient's no-show count (never below 0).

**Acceptance**: an early no-show without confirmation answers 409 `appointment.no_show_early`; `POST /:id/undo-no-show`
moves No-show → Scheduled, clears the no-show marker, decrements `patients.no_show_count` in the same transaction; the
existing re-book (`PUT status: scheduled`) also decrements.

### US3 — Fixing a completed visit's notes leaves its appointment completed (P1)
A doctor (full scope) reopens yesterday's completed visit to correct a note and completes it again. The appointment
stays Completed throughout (the Today board keeps it in *Done*, reports unchanged); the visit shows *Edited after
completion* with who reopened it and when, on the visit page and the patient timeline.

**Acceptance**: `POST /encounters/:id/reopen` never changes the appointment; `encounters.reopened_at` / `reopened_by`
record the latest reopen; the detail, list and timeline answers carry them; re-completion keeps the appointment as it is.

### US4 — A sick doctor's day moved in one go (P1)
At 7:30 a doctor calls in sick. The receptionist opens the day view, and in that doctor's column chooses *Reschedule
day*: the doctor's open appointments of the day are listed and ticked; she chooses *Move to* another doctor (same times)
or another day (and doctor), sees which ones fit and which do not (and why), and confirms — the ones that fit are moved,
each patient gets a message with the new time; the rest stay for her to handle one by one. She can instead *Cancel*
them with a reason, each patient told.

**Acceptance**: `POST /appointments/bulk-reschedule` (preview and apply) moves each selected appointment in place
(same id) through the normal booking checks of the target slot — never forcing a clash — and answers per appointment
`moved` / `cancelled` / `skipped` (with the refusal key); messages are sent through the message centre with the clinic's
default *appointment confirmation* template (moved) or the *general* template with an editable text (cancelled),
following each patient's channel and consent rules; the doctors are told once each (not once per appointment).

## Requirements

- **FR-001** `POST /appointments/:id/check-in` takes `{ early?: boolean }`. An appointment whose date is not the
  organisation's today answers 409 `appointment.not_today` (`{ date }`) unless `early: true`; then, in one update, its
  `date` becomes today, `start_time` the current minute (capped like a walk-in), `end_time` start + its duration, its room
  cleared, `early_from_date` the old date, any `ticket_number` cleared (a new one of today is given on arrival — rule 24);
  overlap with the provider's bookings today → warning `appointment.early_overlap`; the move is announced to the provider.
- **FR-002** An early check-in is gated by payment **regardless of the clinic's payment-before-waiting-room setting**:
  when today's check-in fee of the patient with that provider is above 0 it goes to Awaiting payment (§12 rule 33 rules
  for paid); `admit-unpaid` refuses an appointment with `early_from_date` set (409 `appointment.early_payment_required`).
  With nothing to pay it is checked in directly.
- **FR-003** `POST /appointments/:id/no-show` takes `{ early?: boolean }`; before the appointment's start (organisation
  time) without `early: true` → 409 `appointment.no_show_early` (`{ date, time }`).
- **FR-004** `POST /appointments/:id/undo-no-show` (Appointments Update, scope): No-show → Scheduled, keeping date and time
  (no booking checks — it only reverses a mark); clears `no_show_marked_by`; `patients.no_show_count` − 1 (floor 0) in the
  same transaction. The re-book through `PUT` also decrements. Audited as an appointment update.
- **FR-005** Reopening a completed encounter leaves its appointment unchanged (Completed stays terminal, §8);
  `encounters.reopened_at` / `reopened_by` = the latest reopen; shown as *Edited after completion* (who, when) on the visit
  page, the visits list and the patient timeline; re-completion sets `end_time` again and leaves the appointment alone.
- **FR-006** `POST /appointments/bulk-reschedule` (Appointments Update with full scope; plus Messages Send when messages
  are asked): body `provider_id`, `date`, `appointment_ids` (1–100, all of that provider and day, Scheduled / Confirmed),
  `action` `move` | `cancel`, for `move` `target_provider_id` and/or `target_date` (at least one differs; times kept),
  for `cancel` `reason` (3–300), `notify` (boolean), for a cancel notice `message` (the general template's text, 1–1000),
  `preview` (boolean). Each appointment is checked as a booking of its target slot (§8 rule 1 — working hours, holiday,
  day off, clash; past slots refused), in the order of their times; preview writes nothing; apply moves each in place in
  its own transaction (one failure never stops the rest) and answers `{ items: [{ id, result, refusal? , message? }],
  moved, cancelled, skipped, messages_sent }`. Each move or cancel is audited as the single action would be
  (`appointment.bulk_reschedule:<n of m>`). The original and target doctors get one in-app notice each.
- **FR-007** Messages: moved → the default *appointment confirmation* template of the patient's language on the clinic's
  first available channel (§13), sent as manual messages (consent rules of §13 apply; marketing consent not needed);
  cancelled → the *general* template with the given text. A patient without a reachable channel is `skipped` for the
  message only (the move stands), counted in the answer.
- **FR-008** Client: AppointmentDialog — *Check in* on another day opens a warning (date, moves to today, payment first)
  with *Check in today*; *No-show* before its time asks first; *Undo no-show* on a no-show appointment; *Let in without
  payment* hidden for an early arrival. Visit page / visits list / timeline — *Edited after completion* badge with who and
  when. Appointments day view — per-doctor *Reschedule day* (Appointments Update full scope): the bulk dialog (list with
  ticks, move to doctor / day or cancel with reason, notify toggle and text, preview with fits / refusals, apply, result).
- **FR-009** Rule 24 amendment: moving an appointment to another day (PUT, early check-in, bulk move) clears its ticket;
  the next arrival gets the new day's number (the old day's number is never reused — fixes a unique-index clash).

## Success criteria
- Each owner decision has a server test that fails on `master` and passes here; the client flows have tests.
- No appointment is checked in, marked no-show or moved across days without an explicit confirmation from the user.

## Out of scope
- Blocking the sick doctor's day for new bookings (no per-date absence exists yet) — asked of the owner.
- Branch access (TEN-02) — feature 047.
