# Feature Specification: Workflow Power Tools

**Feature Branch**: `015-workflow-power-tools`

**Created**: 2026-09-29

**Status**: Draft

**Input**: User description: "Workflow power tools — the larger step reductions of docs/audits/2026-09-27-step-audit.md assigned to 015, per MVP spec v1.7: copy working hours to other days and edit a range across days, multi-day holidays and copying holidays between branches (§5); sign-in after password reset and copying permissions into a new role (§6); next available slot, shaded unavailable cells, drag-to-reschedule and booking straight from a waitlist entry (§8); registering a patient inside the booking dialog (§7/§8); setting one tooth status on several selected teeth and treating a condition straight from the chart (§10); planning from the single-tooth panel and filing the signed acceptance form from the Accept dialog (§11/§16); archive with undo and markers for teeth that have images (§16). Covers phases.md Phase 6 "UI/UX polish" (partial). Every new endpoint is RBAC-guarded per §20 and audited per §17; each FR cites its audit ID."

**Source**: `docs/audits/2026-09-27-step-audit.md`. That file defines a step (one click, key press, drag or typed
field; a file dialog counts as two) and gives the start screen and the before/after count of every task. This spec
owns the 18 step items the audit's *Ownership summary* assigns to 015 (the large parts of patterns P4 and P6 and the
items flagged **Spec**). Each functional requirement cites its step ID(s) and the count **before → after**.

**Spec sections implemented**: §5 Module 1 (working hours, holidays), §6 Module 2 (password reset, roles), §7 Module 3
and §8 Module 4 (booking, calendar, rescheduling, waitlist), §10 Module 6 (tooth status, conditions), §11 Module 7
(planning from the chart, acceptance), §16 Module 12 (archive/restore, tooth documents), §17 (every new write is
audited) and §20 (every new action is offered and allowed only to roles whose grants cover it).

**phases.md items covered**: Phase 6 "UI/UX polish" (partial — the ⚠ progress note gains 015; 020 follows).

**MVP spec amendment (v1.7, applied before planning — constitution I)**: §5 several days' working hours set in one
all-or-nothing change, a holiday entered for a date range (one holiday per day), holidays copied from another branch
of the organisation, hours and holiday changes affecting availability at once; §6 a successful password reset signs
the user in, a new role may start as a copy of another role's permissions; §8 the next available slot of a provider,
the calendar's availability (open time per provider and day), rescheduling that never collides with the appointment
being moved and happens as one change, booking from a waitlist entry marks that entry booked in the same change and
records the appointment on it; §10 rule 9 extended to one status for several teeth; §11 rule 3 — a signed acceptance
can carry the uploaded consent form, recorded on the plan; §16 per-tooth counts of the X-rays and photos a user may
see. No state machine changes; no permission grants change.

**Out of scope**: bug fixes (013, merged) and the small shortcuts (014, merged); billing (016). The waitlist's
automatic expiry job stays with 017. Recording the signed form for a plan accepted before this feature (it can be
uploaded on the profile as today).

## Clarifications

### Session 2026-09-29

- Q: After a user resets a forgotten password, should they be signed in automatically? → A: Yes — a valid reset of an
  active account signs the user in; every other session still ends; the reset and the sign-in are audited (a holder
  of the link could already set the password and sign in, so no new exposure).
- Q: Where may an appointment be dragged to reschedule it? → A: Any unshaded cell the calendar shows — another time,
  another doctor (day view by provider), another room (day view by room) or another day (week view); a doctor limited
  to their own appointments moves only within their own column; the server re-checks every booking rule.
- Q: When a plan is accepted as *Signed*, must the signed form be uploaded then? → A: No — optional; *Signed* shows a
  file picker but the file may be left out (paper scanned later), as today nothing is required.
- Q: How long does *Undo* stay after archiving a document? → A: 10 seconds; afterwards *Restore* on the archived row.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Book in fewer steps (Priority: P1)

Front-desk staff and doctors book faster: *Next available* jumps to the doctor's first free slot, the calendar shows a
column for every doctor working that day and shades the time nobody can book, a waitlist entry has a *Book* action
that marks it booked when the appointment is made, and a new walk-in can be registered without leaving the booking
dialog.

**Why this priority**: booking is the most frequent front-desk task; the audit's largest daily savings (S007-8
12 → 3) and a dead end (S008-2) are here.

**Independent Test**: open the booking dialog for a returning patient and Dr X, click *Next available*: the date and
slot are set to Dr X's first free slot. On the Waitlist page, click *Book* on an entry and book: the entry shows
*Booked* with the appointment number, without a separate *Mark booked*. In the booking dialog, search a name that
does not exist, choose *New patient*, fill the four required fields and save: the new patient is selected and the
booking details entered so far are still there.

**Acceptance Scenarios**:

1. **Given** the booking dialog with a provider chosen, **When** the user clicks *Next available*, **Then** the date
   and slot are set to the first free slot of that provider from the chosen date (or today) onwards, using the
   appointment's duration; when there is none within the search horizon, a message says so and nothing changes.
   (S007-1b: 10 → 8)
2. **Given** the day calendar grouped by provider, **When** it shows a date, **Then** every active provider who works
   that day has a column even with no appointments, and time outside the branch hours, inside breaks, outside the
   provider's schedule, on a holiday or already past is shaded and cannot be clicked to book. (S007-3: 9 → 5)
3. **Given** an unshaded calendar cell, **When** the user clicks it, **Then** the booking dialog opens with the
   provider (or room, in the room grouping), date and time preselected, and the time is selected as a slot only when
   it is a real free slot. (S007-3)
4. **Given** a waiting or contacted waitlist entry and a user who may book, **When** they click *Book*, **Then** the
   booking dialog opens with the patient, preferred provider and preferred date filled; when the appointment is
   booked, the entry becomes *Booked* and shows the appointment number, in the same change. (S007-8: 12 → 3)
5. **Given** the entry was booked, removed or expired by someone else while the dialog was open, **When** the user
   books, **Then** nothing is booked and the reason is shown. (S007-8)
6. **Given** the booking dialog and a user who may register patients, **When** the patient search finds no one (or
   the user chooses *New patient*), **Then** a short registration form opens over the dialog (first name, last name,
   phone, and optional gender and date of birth), warns about possible duplicates with *Use this patient*, and on
   save selects the new patient in the booking dialog with everything already entered kept. (S008-2: dead end →
   inline)
7. **Given** a user who may book but not register patients (e.g. a doctor), **When** the search finds no one,
   **Then** *New patient* is not offered.

---

### User Story 2 - Reschedule by dragging (Priority: P1)

Staff who may reschedule drag a scheduled or confirmed appointment to a new time, day, doctor or room on the calendar
and confirm the move in one step. A move never collides with the appointment being moved, and the old appointment is
cancelled only if the new one is created.

**Why this priority**: rescheduling is a daily task (S007-6 6 → 2), and dragging exposes an existing flaw — moving an
appointment by less than its own length is refused today because it collides with itself.

**Independent Test**: drag a 60-minute 10:00 appointment to 10:30 in the same column and confirm: a new 10:30
appointment exists, linked to the old one, and the old one is cancelled with reason "rescheduled". Drag it onto a
shaded cell: it is refused before anything is sent.

**Acceptance Scenarios**:

1. **Given** a scheduled or confirmed block and a user who may reschedule it, **When** they drag it to an unshaded
   cell and confirm (the confirmation shows the old and new date, time, provider and room), **Then** it is
   rescheduled: the old appointment is cancelled and a linked new one is created, as one change. (S007-6: 6 → 2)
2. **Given** a block in any other status, or a user who may not reschedule it, **When** they try to drag it, **Then**
   it cannot be picked up.
3. **Given** a move that overlaps the appointment's own current time, **When** it is confirmed, **Then** it is not
   refused because of that overlap; any other clash is refused with the reason as before (an Owner/Admin may override
   a provider clash as today).
4. **Given** the new appointment cannot be created, **When** the move is confirmed, **Then** the old appointment stays
   as it was and the reason is shown.
5. **Given** the day view grouped by provider, **When** the block is dropped on another provider's column, **Then**
   the new appointment is for that provider; in the room grouping a drop on another room changes the room; in the week
   view a drop on another day changes the date.
6. **Given** a doctor who may reschedule only their own appointments, **When** they drag, **Then** they can move only
   their own blocks, within their own column.
7. **Given** a keyboard or touch user, **When** they need to reschedule, **Then** the dialog's *Reschedule* action
   still works.

---

### User Story 3 - Chart power tools (Priority: P2)

Doctors set one status on several selected teeth at once, treat a condition straight from the chart during a visit
(the procedure form opens pre-filled), plan a procedure for a single tooth from its panel, and see at a glance which
teeth have X-rays or photos.

**Why this priority**: charting and treatment are the core clinical work; each item removes retyping of tooth,
surfaces and condition (P4).

**Independent Test**: select teeth 1, 16, 17 and 32, click *Missing* in the selection card: all four are missing in
one change and four audit entries exist. In a visit, open the chart, select tooth 14 with active caries on O, click
*Treat*: the procedure form opens with tooth 14, surface O, kind filling and the caries ticked under *Resolves
conditions*. On the profile, select tooth 3 and click *Plan procedure*: the planning dialog opens for tooth 3.

**Acceptance Scenarios**:

1. **Given** two or more selected teeth and a user with chart write access, **When** they choose a status in the
   selection card, **Then** every selected tooth gets that status in one all-or-nothing change, teeth already at that
   status are left unchanged, each changed tooth is audited, a toast names the count and status, and the selection
   stays. (S010-2b: 9 → 7)
2. **Given** a visit in progress whose chart shows a tooth with an active or monitored condition, **When** a user who
   may record procedures and write the chart clicks *Treat* on the condition, **Then** the procedure form opens with
   the tooth, the condition's surfaces, a suggested kind where the condition maps clearly (e.g. caries → filling,
   pulpitis → root canal, calculus → scaling, retained root → extraction) and the condition ticked under *Resolves
   conditions*; nothing is saved until the user saves. (S010-3: 8 → 6)
3. **Given** the chart outside a visit in progress, **When** a condition is shown, **Then** no *Treat* action is
   offered.
4. **Given** the patient profile's chart with one tooth selected and a user who may write plans, **When** they click
   *Plan procedure* on the tooth panel, **Then** the planning dialog opens for that tooth, with the same plan and phase
   choices as for several teeth. (S011-4: 7 → 5)
5. **Given** a patient with X-rays or photos tagged with teeth, **When** a user who may read documents opens the
   chart, **Then** each tooth with at least one such document they may see (not archived, private ones only for users
   allowed to see them) shows a marker, and selecting it lists those documents at the top of the tooth panel.
   (S012-12: 4 → 3)

---

### User Story 4 - File the signed acceptance and undo an archive (Priority: P2)

When a patient signs a treatment plan, the signed form is uploaded from the Accept dialog and recorded on the plan.
Archiving a document happens at once with an *Undo* in the confirmation toast, and archived documents can be restored
from their row.

**Why this priority**: the signed form is a compliance record that today takes a second trip to the profile (S011-2
13 → 6); archive/restore round trips are frequent after duplicate uploads (S012-8, S012-9).

**Independent Test**: accept a presented plan with *Signed*, pick the scanned form and confirm: the plan is Accepted,
the patient's documents include the consent form, and the plan page links to it. Archive a document from its row: it
disappears with a toast; click *Undo*: it is back.

**Acceptance Scenarios**:

1. **Given** the Accept dialog and a user who may upload documents, **When** they choose *Signed*, **Then** a file
   picker appears; on accept, the file is filed as a consent-form document of the patient and the plan records it as
   its signed acceptance; the plan page shows a link to it for users who may read documents. (S011-2: 13 → 6)
2. **Given** the upload fails, **When** the user accepts, **Then** the plan is not accepted and the reason is shown;
   **given** the upload succeeded but the acceptance is refused, **then** the document stays filed and a retry
   accepts with the same document without uploading it again.
3. **Given** a user who may not upload documents, or *Verbal*, **When** the dialog shows, **Then** there is no file
   picker and acceptance works as before; a signed acceptance without a file stays allowed.
4. **Given** a document a user may archive, **When** they choose *Archive* on its row or in the viewer, **Then** it is
   archived at once without a confirmation step, and a toast names it with *Undo* that restores it. (S012-8: 5 → 2)
5. **Given** the documents list showing archived documents, **When** a user who may restore a document clicks
   *Restore* on its row, **Then** it is restored. (S012-9: 5 → 1 via *Undo*)

---

### User Story 5 - Set up a branch in a few steps (Priority: P3)

Administrators copy a day's working hours to other days, edit a range on every day that has it, enter a multi-day
holiday once, and copy a year of holidays from another branch.

**Why this priority**: set-up work is infrequent but the savings are the largest in the audit (S006-4b 49 → 4,
S006-1 46 → 16, S006-2 31 → 5).

**Independent Test**: set Sunday to 09:00–13:00 and 16:00–21:00, choose *Copy to…* and pick Monday–Thursday: the five
days have the same two ranges. Click the 16:00–21:00 range, change the end to 22:00, tick *Apply to every day with
this range* and save: all five days change. Add *Eid* from 2026-03-20 to 2026-03-23: four holidays appear. On a new
branch, choose *Copy holidays from…* the main branch: its upcoming and yearly holidays appear.

**Acceptance Scenarios**:

1. **Given** a day with ranges, **When** the administrator chooses *Copy to…* and picks other days, **Then** those
   days' ranges are replaced by copies of this day's ranges in one all-or-nothing change; the picked days' current
   ranges are shown before confirming. (S006-1: 46 → 16)
2. **Given** a range, **When** the administrator clicks it, **Then** an edit form opens with its times and break; on
   save only that range changes, unless *Apply to every day with this range* (shown when another day has an identical
   range) is ticked, in which case every identical range changes in one all-or-nothing change. (S006-2: 31 → 5)
3. **Given** the holiday form, **When** the administrator also enters a *To* date, **Then** one holiday per day from
   *Date* to *To* is created with the same name, notes and *Repeats yearly*; if any of those days is already a holiday
   nothing is created and the clashing dates are named. (S006-3: 17 → 6)
4. **Given** a branch and another branch of the same organisation, **When** the administrator chooses *Copy holidays
   from…* and the source branch, **Then** the source's holidays from today onwards and its yearly holidays are copied;
   dates the branch already has are skipped, and the result names how many were copied and skipped. (S006-4b: 49 → 4)
5. **Given** any of these changes, **When** it is saved, **Then** the available slots, *Next available* and the
   calendar reflect it at once.

---

### User Story 6 - Accounts without detours (Priority: P3)

A user who resets a forgotten password is signed in straight away, and an administrator creating a role can start
from another role's permissions.

**Why this priority**: both are occasional tasks, but the reset detour hits a user who is already locked out, and
role set-up is error-prone when 8+ permissions are ticked by hand.

**Independent Test**: request a reset link, open it, set a new password: the dashboard opens signed in. Create *Lab
Tech* with *Copy permissions from* Assistant: the new role has exactly the Assistant's permissions and scopes, and
can be edited from there.

**Acceptance Scenarios**:

1. **Given** a valid reset link for an active account, **When** the user sets a new password, **Then** they are signed
   in and taken to the dashboard; every other session of that account is still ended; the reset and the sign-in are
   audited. (S005-3b: 9 → 6)
2. **Given** a valid reset link for an inactive account, **When** the new password is set, **Then** the password is
   changed but no session is started, and the user is sent to sign-in (which refuses inactive accounts as today).
3. **Given** the new-role form, **When** the administrator chooses a role under *Copy permissions from* (empty by
   default), **Then** the role is created with the same permissions and scopes as that role, in one change; empty
   keeps today's behaviour (no permissions). (S003-3b: 12 → 8)

---

### Edge Cases

- *Next available*: searches up to 60 days ahead from the chosen date (never before today, and today only from the
  current time); honours holidays, breaks, the provider's schedule and existing bookings; a provider with no schedule
  uses the branch hours (as slots do today); a doctor limited to their own calendar searches their own slots.
- Calendar shading: a provider without a schedule is available during the branch's open hours (same rule as slots);
  on a holiday every cell is shaded and the holiday name is shown; a provider filter shows only that provider; the
  room grouping shades by branch hours, breaks, holidays and past time only; the week view shades per day for the
  one provider shown.
- Drag: dropping outside the calendar, on the same cell or on a shaded cell cancels the move; while a move is being
  saved the block cannot be dragged again; a server refusal leaves the calendar unchanged and shows the reason; the
  new appointment keeps service, type, priority, source, complaint and notes (as the dialog's reschedule does).
- Only the reschedule action sets the link to the appointment it replaces; a normal booking cannot set it.
- Waitlist *Book*: offered for *waiting* and *contacted* entries only; a booking made with the entry for a different
  patient is refused; if the booking is refused the entry does not change.
- Inline registration: the same validation and duplicate warning as the registration page; closing the form keeps
  the booking dialog as it was; the new patient is registered in the booking's branch.
- Bulk status: at most one chart's teeth; the patient must be active (as for a single tooth); any tooth not in the
  chart refuses the whole change.
- *Treat*: a condition already treated shows no *Treat*; the pre-filled values can all be changed; choosing a service
  may change the kind (as today).
- Tooth markers: counts only X-ray and photo documents that are not archived; a user without document read access
  sees no markers; a private document counts only for users who may see it.
- Signed acceptance: the file follows the document rules (types, 20 MB, content check); the recorded document must be
  a consent form of the same patient that is not archived; archiving it later leaves the plan's record in place (the
  link shows it as archived).
- Undo: the toast lasts 10 seconds; *Undo* after the document was changed by someone else still restores it if it
  is archived, otherwise shows the reason; archiving is offered only where it is today (uploader or Owner/Admin).
- *Copy to…*: the source day must have at least one range; a day marked closed receives the ranges and becomes open;
  every copied range must still pass the overlap and break rules (it does, as a copy of a valid day).
- *Apply to every day with this range*: "identical" means the same start, end and break; each changed day must pass
  the overlap rule or nothing changes.
- Holiday range: *To* on or after *Date*, at most 31 days; a single date works as today.
- Copy holidays: only branches of the same organisation; copying a branch onto itself is refused; nothing to copy is
  reported, not an error.
- Password reset sign-in: a used or expired link fails as today; a reset still unlocks a locked account.
- Copy permissions: only roles of the same organisation; the Owner role may be a source; the new role is a normal
  custom role whose permissions can then be edited; the copy includes each permission's scope (own / summary /
  financial) — a copy is exact.

## Requirements *(mandatory)*

### Functional Requirements

**Booking (§7, §8)**

- **FR-001** (S007-1b, 10 → 8): The booking dialog MUST offer *Next available* once a provider is chosen, setting the
  date and slot to the first free slot of that provider for the appointment's duration from the chosen date (or
  today) within 60 days, and saying so when there is none.
- **FR-002** (S007-3, 9 → 5): The day calendar grouped by provider MUST show a column for every active provider
  available that day (and any provider with appointments that day), and MUST shade time outside the branch hours,
  inside breaks, outside the provider's schedule, on holidays and in the past; shaded time MUST NOT open booking.
- **FR-003** (S007-3): Clicking an unshaded cell MUST open booking with the provider or room, date and time of the
  cell; the time MUST be selected as a slot only when it is a free slot.
- **FR-004** (S007-8, 12 → 3): Waiting and contacted waitlist entries MUST offer *Book* to users who may book and
  change waitlist entries; booking from an entry MUST mark it booked and record the appointment on it in the same
  change, and MUST be refused when the entry is no longer waiting/contacted or belongs to another patient.
- **FR-005** (S008-2, dead end → inline): The booking dialog MUST let users who may register patients register a new
  patient inline (first name, last name, phone; optional gender and date of birth) with the duplicate warning, and
  select the new patient without losing the booking details.

**Rescheduling (§8)**

- **FR-006** (S007-6, 6 → 2): Users who may reschedule an appointment MUST be able to drag its scheduled or confirmed
  calendar block to an unshaded cell and confirm the move (showing old and new date, time, provider and room); a
  doctor limited to their own appointments MUST only move their own within their own column.
- **FR-007** (S007-6): Rescheduling MUST NOT be refused because the new time overlaps the appointment being moved,
  and MUST cancel the old appointment and create the linked new one as one change (neither happens alone).
- **FR-008**: The link to a replaced appointment MUST be set only by rescheduling; booking requests MUST NOT set it.

**Dental chart and planning (§10, §11)**

- **FR-009** (S010-2b, 9 → 7): The selection card MUST offer the tooth statuses to users with chart write access,
  setting the chosen status on every selected tooth in one all-or-nothing change, leaving teeth already at that
  status unchanged and auditing each changed tooth individually.
- **FR-010** (S010-3, 8 → 6): During a visit in progress, each active or monitored condition MUST offer *Treat* to
  users who may record procedures and write the chart, opening the procedure form pre-filled with the tooth, the
  condition's surfaces, a suggested kind (per a fixed condition → kind mapping, none when unclear) and the condition
  under *Resolves conditions*.
- **FR-011** (S011-4, 7 → 5): The single-tooth panel on the patient profile MUST offer *Plan procedure* to users who
  may write plans, opening the same planning dialog as for several teeth.
- **FR-012** (S012-12, 4 → 3): The chart MUST mark each tooth that has at least one non-archived X-ray or photo the
  user may see, for users who may read documents, and the tooth panel MUST list those documents at its top.

**Acceptance and documents (§11, §16)**

- **FR-013** (S011-2, 13 → 6): Choosing *Signed* in the Accept dialog MUST offer a file picker to users who may upload
  documents; the file MUST be filed as a consent-form document of the patient and recorded on the plan as its signed
  acceptance; the plan page MUST link to it for users who may read documents. A failed upload MUST NOT accept the
  plan; a refused acceptance MUST keep the filed document and let a retry reuse it.
- **FR-014** (S012-8, 5 → 2): *Archive* MUST be offered on document rows and in the viewer to users who may archive
  the document, archive at once without a confirmation step, and show a 10-second toast with *Undo* that restores it.
- **FR-015** (S012-9, 5 → 1): Archived rows (when shown) MUST offer *Restore* to users who may restore them.
- **FR-016**: The toast MUST support one optional action button (label + handler), keyboard reachable, which
  dismisses the toast when used.

**Branch set-up (§5)**

- **FR-017** (S006-1, 46 → 16): Each day's working hours MUST offer *Copy to…*, replacing the chosen days' ranges
  with copies of this day's ranges in one all-or-nothing change.
- **FR-018** (S006-2, 31 → 5): Clicking a working-hours range MUST open it for editing; *Apply to every day with this
  range* MUST change every identical range of the branch in one all-or-nothing change.
- **FR-019** (S006-3, 17 → 6): The holiday form MUST accept an optional *To* date (at most 31 days) creating one
  holiday per day, all-or-nothing, naming any dates that are already holidays.
- **FR-020** (S006-4b, 49 → 4): Administrators MUST be able to copy holidays from another branch of the organisation:
  the source's holidays from today onwards plus its yearly holidays, skipping dates the branch already has, reporting
  copied and skipped counts.
- **FR-021**: Changes to working hours and holidays MUST be reflected at once in available slots, *Next available*
  and the calendar.

**Accounts (§6)**

- **FR-022** (S005-3b, 9 → 6): A successful password reset of an active account MUST sign the user in (same session
  as a normal sign-in) and still end every other session; an inactive account's password is changed without a
  session. The reset MUST be audited (without any password value), and the resulting sign-in audited as a sign-in.
- **FR-023** (S003-3b, 12 → 8): Creating a role MUST accept an optional role of the same organisation to copy
  permissions and scopes from, in one change.

**Cross-cutting (§17, §20, i18n, design system)**

- **FR-024**: Every new or extended action MUST be allowed only to roles whose §20 grants cover the action it
  performs (booking + waitlist change for *Book*, patient registration for inline registration, appointment update
  for rescheduling, chart write for bulk status, procedure recording + chart write for *Treat*, plan write for
  planning, document upload for the signed form, the document archive rule for *Archive*/*Restore*/*Undo*, branch
  write for hours and holidays, role write for roles), and MUST be offered in the interface only to those roles.
- **FR-025**: Every new write MUST be audited per §17; multi-item changes MUST produce one audit entry per item
  changed.
- **FR-026**: Every new text MUST exist in English and Arabic; every new control MUST use design tokens and mirror in
  Arabic (drag direction included).

### Key Entities

- **Waitlist entry** (§8): gains the appointment that booked it (optional; set only by booking from the entry).
- **Treatment plan** (§11): gains the signed acceptance document (optional; a consent-form document of the same
  patient, set on acceptance).
- **Working hours / Holiday** (§5): unchanged fields; new ways to change several at once.
- **Role** (§6): unchanged; may be created from another role's permissions.
- **Appointment** (§8): unchanged fields; rescheduling becomes atomic and self-overlap tolerant.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For each of the 18 step items owned by 015, a recount of the task meets or beats the audit's *Next*
  step count (18 of 18), S008-2 becoming possible without leaving the booking dialog.
- **SC-002**: A split-shift week (Sunday–Thursday) is entered in at most 16 steps and a year of holidays copied to a
  new branch in at most 4.
- **SC-003**: Moving an appointment to another time takes 2 steps (drag, confirm), and 100% of moves by less than the
  appointment's length succeed when nothing else occupies the new time.
- **SC-004**: Booking a waitlisted patient takes at most 3 steps and leaves no waitlist entry marked booked without
  an appointment, or booked without the entry being updated.
- **SC-005**: No new action is shown to a role or in a state where the server refuses it (0 offered-then-refused
  actions across the tested flows); the §20 matrix replay covers every new route.
- **SC-006**: Every multi-item change (hours copy, holiday range, holiday copy, bulk tooth status) either applies to
  every item or to none, with one audit entry per changed item.
- **SC-007**: All new text is available in English and Arabic, and the design-system guards (tokens, gallery, locale
  parity) pass.

## Assumptions

- *Next available* searches 60 days ahead; the horizon is a constant, not a setting.
- Waitlist *Book* needs both booking and waitlist-change rights (the two actions it replaces); every role that may
  book today also may change waitlist entries.
- Inline registration asks only for the fields the registration rule requires plus gender and date of birth; the
  rest is completed later on the profile.
- The condition → kind suggestion is a fixed mapping; unmapped conditions leave the kind empty.
- The signed acceptance file is optional even for *Signed* (paper may be scanned later); only a file chosen in the
  dialog is recorded on the plan.
- Copying holidays copies name, date, *Repeats yearly* and notes; past one-off holidays are not copied.
- A holiday range is all-or-nothing (clashing dates named) while copying from a branch skips clashes, because a copy
  target often already has some of the dates.
- Hours changes do not check existing appointments (as today's delete/add do not).
- The step counts and start screens are the audit's; recounts use its method.
