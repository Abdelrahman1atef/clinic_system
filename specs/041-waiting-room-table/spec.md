# Feature Specification: Waiting-room table

**Feature Branch**: `041-waiting-room-table`

**Created**: 2026-10-24

**Status**: Draft

**Input**: User description: "Waiting-room table — implements MVP v1.40 §8 Waiting-Room Amendment rules 24–27 (plus the v1.40 notes on
§5 Branch call mode, §6 rule 9 `waiting_view`, §19, §20); covers phases.md: *Waiting-room table* (041)." The owner's request,
queued by Codex in `docs/agents/claude-queue.md` (2026-10-24), in their words: a more organised table in the waiting list —
patients ordered by ticket number; a column of icon buttons for the operations (call the wanted patient into the examination
room, open the visit, and other useful buttons); file number; patient name; the code of the user who entered the patient or
recorded and collected the consultation fee (reception, doctor or assistant) so it is known who collected the money; date and
time of registration; payment status; new or follow-up; other important data.

## Clarifications

### Session 2026-10-24 (owner decisions, asked before this spec)

- Q: How do ticket numbers work? → A: Per branch, per day: each arrival gets the next number of the branch's day when it
  arrives (also when it still has to pay), 1 for the first arrival of the day; the number never changes for that visit.
- Q: What does *Call patient* do? → A: The Owner chooses in the clinic's setup, to fit a doctor working alone or a big clinic:
  the mark in the table only, or the mark with a sound, or the mark with a sound and a waiting-hall screen.
- Q: Does the table replace the cards? → A: The table is the default; a Table / Cards switch keeps the cards, remembered per
  user.
- Q: Who sees who checked the patient in and who took the fee? → A: The users who may read payments (Owner, Admin, Accountant,
  Reception by default) see names and staff codes; doctors and assistants see only the payment state.
- Registration date and time means **this arrival** (the check-in), not the patient's file creation or the booking (Codex's
  proposal, matching the owner's "registration" at the desk); the staff code is the existing **employee number**.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A ticket for every arrival (Priority: P1)

The receptionist checks a patient in (or checks in a walk-in, or checks in and takes the fee). The patient gets the next ticket
number of the branch's day — 1, 2, 3… — which the receptionist reads out or writes on a slip. The number stays the same all day
for that visit, whatever happens next (paying, waiting, the visit, an undone check-in).

**Why this priority**: The table's order and the calls are built on the ticket; without it nothing else in the feature works.

**Independent Test**: Check in three patients of the same branch on one day (one of them through the walk-in dialog, one still
to pay) and see tickets 1, 2 and 3 in arrival order on the board; check one in at another branch and see its own 1; the next day
starts at 1 again.

**Acceptance Scenarios**:

1. **Given** no arrival yet today in the branch, **When** a patient is checked in, **Then** the visit shows ticket 1, and the
   next arrival of the day in that branch shows ticket 2.
2. **Given** a clinic that collects the consultation first, **When** a patient arrives and still has to pay, **Then** the
   patient already has their ticket while at the desk, and keeps it after paying.
3. **Given** a checked-in patient with ticket 5, **When** the check-in is undone and done again, **Then** the patient still has
   ticket 5 and no number is skipped or repeated for others.
4. **Given** ten patients arriving at the same moment in one branch, **When** they are all checked in, **Then** they hold ten
   different consecutive tickets.
5. **Given** a patient who arrived before this feature, **When** the board shows them, **Then** their ticket shows as "—".

---

### User Story 2 - The waiting room as one table (Priority: P1)

The receptionist (or any user who sees the waiting room) opens the dashboard and sees the day's arrived patients as one table
ordered by ticket: ticket, actions, file number, patient (name and alert icons), doctor and room, visit type, arrival date and
time, waiting time, status, payment state, and who checked them in. Filters show only those at the desk, waiting, in the chair
or done, with their counts. The patients who have not arrived yet, and the no-shows and cancellations, stay below as today's
cards. A *Table / Cards* switch brings back the cards for those who prefer them, remembered for each user.

**Why this priority**: It is the owner's request: a more organised waiting list where the next patient and every needed action
are found at a glance.

**Independent Test**: With patients at the desk, waiting, in the chair and done, open the dashboard: the table lists them by
ticket with every column, each row's buttons match what the user may do for that status, the filters narrow the list, and the
switch shows the cards and stays chosen after a reload.

**Acceptance Scenarios**:

1. **Given** arrived patients with tickets 3, 1 and 2, **When** the waiting room opens, **Then** the rows read 1, 2, 3 with
   their file numbers, names, doctors, visit types, arrival times, waiting times, statuses and payment states.
2. **Given** a waiting patient, **When** a doctor hovers or focuses an action icon, **Then** its name shows, and the row offers
   *Start visit*; a patient in the chair offers *Open visit*; a patient still to pay offers *Take payment* to whoever may take
   it; every row offers *Patient file* to whoever may read patients.
3. **Given** the *Waiting* filter, **When** it is chosen, **Then** only waiting patients show and the filter's count matches.
4. **Given** a user who switched to *Cards*, **When** they sign in again on another computer, **Then** they see the cards.
5. **Given** yesterday's date on the board, **When** the table shows, **Then** it has no action buttons.
6. **Given** a phone-width screen, **When** the table shows, **Then** ticket, actions, file number and name stay visible and
   the rest scrolls sideways.

---

### User Story 3 - Call the next patient (Priority: P2)

The doctor (or the receptionist for them) presses *Call* on a waiting patient's row. The row shows *Called 10:42*; calling again
shows how many times (×2). Calling never starts the visit and never changes the patient's state.

**Why this priority**: The second action the owner asked for by name; it tells the waiting room who is next.

**Independent Test**: Press *Call* on a waiting patient twice: the row shows the time of the last call and ×2; the patient is
still waiting; a patient at the desk or in the chair has no *Call*.

**Acceptance Scenarios**:

1. **Given** a waiting patient, **When** *Call* is pressed, **Then** the row shows *Called* with the time, the patient stays
   *Waiting*, and the call is in the audit log.
2. **Given** a called patient, **When** *Call* is pressed again, **Then** the time updates and the count shows ×2.
3. **Given** a patient at the desk, in the chair or done, **When** a call is attempted, **Then** it is refused and nothing
   changes.
4. **Given** a doctor who may see only their own patients, **When** they try to call another doctor's patient, **Then** it is
   refused as for any other change to that appointment.

---

### User Story 4 - Who checked in, who took the fee (Priority: P2)

The Owner or the accountant looks at a row and sees who checked the patient in and who recorded the payment of the consultation
fee — by name and staff code. When the fee was paid in several parts (or refunded), each payment shows with its own recorder,
amount, method and time. Doctors and assistants see only whether it is paid.

**Why this priority**: The owner wants to know who collected the money at the desk; it needs the ticket and the table first.

**Independent Test**: Check a patient in as the receptionist, take part of the fee as the receptionist and the rest as the
accountant: the row shows the receptionist as *Checked in by*, and *Fee taken by* the receptionist +1 with both payments in the
details; a doctor viewing the same board sees the payment state but no names or amounts of payments.

**Acceptance Scenarios**:

1. **Given** a patient checked in by Sara (employee number R-07), **When** the table shows, **Then** *Checked in by* reads
   Sara · R-07.
2. **Given** a check-in fee paid by two payments recorded by two people, **When** a payment reader opens the details, **Then**
   both payments show with amount, method, time and recorder, and a refund shows as a refund.
3. **Given** a doctor without payment reading rights, **When** they view the board, **Then** no payment recorder, amount or
   method reaches their screen, and the payment state still shows.
4. **Given** a fee recorded by the doctor's own account, **When** the details show, **Then** the doctor is named as the
   recorder — the board never guesses the recorder from the booking or the check-in.

---

### User Story 5 - The Owner's call mode: sound and a waiting-hall screen (Priority: P3)

The Owner opens the branch settings and chooses how calls reach patients: *Table only* (a doctor working alone), *Table and
sound* (the reception hears when a doctor calls), or *Table, sound and waiting-hall screen*. With the screen, a computer or TV in
the waiting hall opens the waiting-hall page, presses *Start*, and shows the latest called ticket large with its doctor and
room, and the five calls before it — never patient names — with a chime on every new call.

**Why this priority**: It extends the call to bigger clinics; a small clinic works fully without it.

**Independent Test**: Set the branch to *Table, sound and waiting-hall screen*, open the hall page and press *Start*, call a
patient from another computer: within seconds the hall page shows the ticket, doctor and room large with a chime, and the other
open boards chime; set *Table only* and the hall page says it is off.

**Acceptance Scenarios**:

1. **Given** a branch on *Table only*, **When** a patient is called, **Then** no sound plays and the hall page says the screen
   is off for the branch.
2. **Given** a branch on *Table and sound*, **When** a doctor calls a patient, **Then** every other open waiting room of the
   branch plays a short chime, and the doctor's own does not.
3. **Given** a branch on the screen mode and the hall page started, **When** a patient is called, **Then** within 10 seconds
   the hall page shows that ticket with the doctor and room, the previous call moves to the list, and a chime plays.
4. **Given** the hall page, **When** it shows any call, **Then** no patient name, file number or phone appears on it.
5. **Given** a user who is not the Owner or an Admin, **When** they open the branch settings, **Then** they cannot change the
   call mode.

---

### Edge Cases

- Two receptionists check patients in at the same instant in the same branch → each gets a different ticket, none skipped.
- A walk-in check-in, *Check in and pay* and a desk check-in all give tickets from the same daily series.
- A patient whose check-in is undone keeps their ticket; the ticket is never given to anyone else.
- A doctor with own scope sees gaps in the ticket series (other doctors' patients) — the numbers are branch-wide, not per doctor.
- Appointments that arrived before this feature have no ticket and no recorded check-in user; they show "—" and sort after
  ticketed rows by arrival time.
- A fee paid in several payments, partly refunded, or recorded by different people → every payment is listed with its recorder;
  the summary names the first recorder with "+n".
- A check-in invoice paid before arrival is impossible (it is made at the check-in); a fee taken on the visit's own invoice
  after completion is not the check-in fee and does not show in *Fee taken by*.
- The hall page opened by a user who later loses Appointments Read stops updating and shows the sign-in requirement.
- The branch's call mode changes while boards and the hall page are open → the next refresh follows the new mode.
- Browsers block sound until a click → the hall page asks to press *Start*; the boards chime only after the user has used the
  page (any click), otherwise silently skip the sound.
- Day boundary: the ticket series follows the appointment's date in the clinic's time zone, not the server's.
- A call on a patient who has just been taken into the chair by someone else → refused (not waiting any more); the board
  refreshes.

## Requirements *(mandatory)*

### Functional Requirements

**Tickets (rule 24)**

- **FR-001**: The system MUST give an appointment a ticket number at its first arrival — the first time it gets an arrival time:
  a move to *Awaiting payment* or *Checked-in* by any check-in path (desk check-in, *Check in and pay*, walk-in check-in), or
  straight into the chair with a doctor's walk-in visit (a visit started without an appointment).
- **FR-002**: The ticket MUST be the next number of the appointment's branch and date (clinic time zone), starting at 1 each
  day, unique per branch and date, and never reused.
- **FR-003**: The ticket MUST NOT change for that appointment once given, including when its check-in is undone and done again.
- **FR-004**: Simultaneous arrivals in one branch MUST receive distinct consecutive tickets.

**Who checked in, who took the fee (rule 25)**

- **FR-005**: The system MUST record which user made the arrival (the check-in or walk-in check-in) the first time the
  appointment arrives.
- **FR-006**: The board MUST show, for each arrived appointment, its ticket and who checked it in (name and employee number).
- **FR-007**: To users with Payments Read only, the board MUST list each payment of the appointment's check-in invoice — amount,
  payment or refund, method, date and time, and the user who recorded it (name and employee number); others MUST receive none
  of these details, only the payment state.
- **FR-008**: The recorder MUST be the account that recorded the payment; the system MUST NOT infer it from the booking, the
  doctor or the check-in.

**Calling (rule 26)**

- **FR-009**: Users who may update an appointment (with their scope) MUST be able to call a *Checked-in* patient; the call
  records its time, the caller, and a running count.
- **FR-010**: A call MUST NOT start the visit, change the status or affect the payment rule; calling again MUST be allowed.
- **FR-011**: A call on an appointment in any other status MUST be refused with a clear message and change nothing.
- **FR-012**: Every call MUST be recorded in the audit log as a change to the appointment.
- **FR-013**: Each branch MUST have a call mode — *table only* (default), *table and sound*, or *table, sound and waiting-hall
  screen* — that only the Owner and Admins may change, in the branch settings.
- **FR-014**: In the sound modes, every open waiting room of the branch other than the caller's MUST play a short chime within
  10 seconds of a new call.
- **FR-015**: In the screen mode, the waiting-hall page MUST show the latest call (ticket, doctor, room) large and the five
  previous calls of the day, update within 10 seconds of a new call, and chime once *Start* was pressed.
- **FR-016**: The waiting-hall page MUST NEVER show a patient's name, file number, phone or any other personal detail.
- **FR-017**: The waiting-hall page MUST require a signed-in user who may read appointments, and say that it is off when the
  branch is not in the screen mode.

**The table (rule 27)**

- **FR-018**: The clinic dashboard's waiting room MUST show the day's arrived appointments (*Awaiting payment*, *Waiting*, *In
  chair*, *Done*) as one table ordered by ticket, appointments without a ticket last by arrival time.
- **FR-019**: The table MUST show, per row: ticket; actions; file number; patient name (interface language) with alert icons;
  doctor and room; visit type (new consultation, follow-up, emergency); arrival date and time; waiting time (since arrival, or in
  the chair since the visit started); status with *Called hh:mm* (×n); payment state; who checked in; and — to payment readers
  only — who took the fee with "+n" and the details.
- **FR-020**: The actions MUST be icon buttons, each with a visible name on hover and focus and an accessible name, shown only
  when the user's permissions and the row's status allow: *Call*, *Start visit* / *Open visit*, *Take payment* / *Receipt*,
  *Patient file*, and *More* with the remaining actions of today's cards (record intake, let in without payment, and the rest).
- **FR-021**: The table MUST offer status filters with counts (all, at the desk, waiting, in chair, done).
- **FR-022**: *Not arrived* and *No-show / Cancelled* MUST stay below the table as today's card lists.
- **FR-023**: A *Table / Cards* switch MUST let each user choose the view; the choice MUST be remembered for the user across
  devices, with the table as the default.
- **FR-024**: On past days the table MUST show no action buttons.
- **FR-025**: On a narrow screen the ticket, file number and name MUST stay visible (stacked in the first, pinned column) and the
  actions MUST be the first column beside them, with the other columns reachable by scrolling sideways. *(Live check 2026-10-24:
  pinning the actions as well left no room at ~390 px for the columns that scroll.)*
- **FR-026**: Every new text MUST exist in Arabic and English, with numbers in the interface's digits and the layout mirrored in
  Arabic.

### Key Entities *(include if feature involves data)*

- **Appointment** (extended): gains its ticket number (per branch and day), the user who checked it in, and the last call's
  time, caller and count.
- **Branch** (extended): gains its call mode (table only / table and sound / table, sound and waiting-hall screen).
- **Payment** (existing): its recorder (the account that recorded it) is shown for the check-in invoice's payments.
- **User preference** (extended): the waiting-room view (table or cards).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A receptionist finds the next patient to send in (the lowest waiting ticket) and their doctor and room in under 5
  seconds on a board of 30 arrivals.
- **SC-002**: In a burst of 20 simultaneous arrivals in one branch, all 20 tickets are distinct and consecutive.
- **SC-003**: In the screen mode, the waiting hall shows a new call within 10 seconds, every time, and never a patient name.
- **SC-004**: Users without payment-reading rights receive no payment recorder, amount or method — verified for every role.
- **SC-005**: Every action available on today's cards is reachable from the table in at most two clicks.
- **SC-006**: The table view reads correctly in Arabic and English at desktop and phone widths, with no clipped columns or
  overlapping text.

## Assumptions

- The waiting room is the clinic dashboard's *Today* board (§8 rule 18), not the waitlist of patients waiting for a booking.
- "Registration date and time" is the arrival (check-in) of this visit; the file creation and the booking keep their own dates.
- The staff code is the existing employee number; staff without one show their name only.
- Arrivals before this feature keep no ticket and no check-in user; nothing is back-filled from the audit log.
- The sound is a short chime built into the application; no spoken announcement and no new hardware is part of this feature.
- The waiting-hall page runs in a normal browser signed in with a staff account (the clinic chooses which account); a public,
  unsigned display link is out of scope.
- Calls refresh other boards by polling at most every 10 seconds in the sound and screen modes; the board's usual refresh stays
  for the table-only mode.
- The table uses the clinic app's existing components, styles and permission checks; the client's first download stays within
  its budget.
