# Feature Specification: Audit Bug Fixes

**Feature Branch**: `013-audit-bug-fixes`

**Created**: 2026-09-27

**Status**: Draft

**Input**: User description: "Audit bug fixes — fixes every bug in docs/audits/2026-09-27-step-audit.md (IDs B001-1…B012-7; 7 high) plus the four known issues in docs/status-report.md §5, restoring the behaviour the MVP spec already promises. Implements Spec §5 (rooms, holidays, main branch), §6 (sign out everywhere, role editing), §7 (patient edit, phone-number matching, duplicates, filters), §8 + §18 (v1.5: Scheduled → Checked-in; appointment list view; provider self-schedule; follow-up booking), §9 (notes never lost, cancel procedure, provider-only actions, resume existing visit), §10 (notation-aware tooth entry, chart keeps selection), §11 (cancel item, discount, phase order, patient filter), §16 (upload failures and confirmation, visit link, list columns), §17 (description, entity history) and §20 (actions shown only when the role may perform them); covers phases.md Phase 6 "UI/UX polish" and "Error handling & edge cases" (partial) and closes the gaps in Phase 2 "Patient CRUD + Search", "Calendar views", "Check-in flow" and Phase 3 "Procedure management", "Treatment phases & planned procedures", "Document upload". Each FR cites its audit ID. No new modules."

**Source**: `docs/audits/2026-09-27-step-audit.md`. That file gives the details, code references and the
behaviour each bug contradicts. This spec owns every bug `B001-1`…`B012-7`, the known issues `K1`–`K4`, pattern
`P7`, and the step items that are the same fix as a bug (`S002-2`, `S004-1`, `S004-2`, `S005-5`, `S006-7`,
`S007-2`, `S007-5`, `S008-6`, `S009-2`, `S009-6`, `S009-9`, `S010-5`, `S011-6`, `S012-3`, `S012-6`, `S012-11`).

**Spec sections implemented**: §5 Module 1 (rooms incl. inactive rooms, holidays, single main branch rule);
§6 Module 2 (sign out of every session, role permission editing); §7 Module 3 (patient update, search,
duplicate detection rule 3, status filter, alerts rule 7); §8 Module 4 + §18 Appointment state machine (amended
in v1.5, see below), the calendar/list views, provider schedules and follow-up booking; §9 Module 5 (notes,
procedure cancellation, provider-only rule, one active encounter per appointment, reopen restricted to
full-scope roles); §10 Module 6 (tooth numbering and display notations, chart initialisation, status change
refusals); §11 Module 7 (item cancellation outside draft, plan discount, phase order, patient filter, change
control rule 8); §16 Module 12 (upload results, encounter link, list columns, tooth notation); §17 Module 13
(entry description, entity/user history, reads not recorded as writes); §20 (no action offered to a role or in a
state where the server refuses it); constitution III (Arabic everywhere) and IV (design tokens).

**phases.md items covered**: Phase 6 "UI/UX polish" and "Error handling & edge cases" (partial, ticked with a ⚠
note only when 020 pilot-readiness completes them). It also closes the gaps behind these already-ticked items,
recorded as sub-bullets: Phase 2 "Patient CRUD + Search" (edit screen, phone matching), "Calendar views" (list
view), "Check-in flow" (unconfirmed arrivals); Phase 3 "Procedure management" (cancel), "Treatment phases &
planned procedures" (cancel item, discount, reorder), "Document upload" (failure reporting, visit link).

**MVP spec amendment (v1.5, applied before planning — constitution I)**:
- §8 valid-transitions table, state diagram and §18 Appointment row: **Scheduled → Checked-in** is valid. An
  unconfirmed patient who arrives is checked in directly. Owner decision 2026-09-27.
- §7 business rule 3: phone numbers are compared in one canonical international form. The branch's country
  supplies the dialling code when a number is typed without one, for search and for duplicate detection alike.
- §9: text typed into the visit notes and not yet saved is kept through other saves on the visit, and is saved
  together with *Complete visit* and before leaving for *Book follow-up*.

**Out of scope** (owned by 014 / 015 per the audit's Owner column): header patient search, the segmented-choice
primitive, context defaults, row and calendar-block shortcuts, "save and add another", next available slot,
drag-to-reschedule, bulk tooth status, archive undo and every other step reduction that is not the same fix as a
bug. No new modules; no billing (016).

## Clarifications

### Session 2026-09-27

- Q: When a phone number is typed without a country code, which dialling code is assumed for matching? → A: The
  dialling code of the patient's branch country (SA → +966). Numbers typed with a country code keep it.
- Q: How are unsaved visit notes protected? → A: The unsaved text survives other saves. *Complete visit* and
  *Book follow-up* save it, and leaving the page asks first. *Save notes* stays explicit, and nothing is saved
  on a timer.
- Q: What happens on the profile of a patient who has a checked-in appointment with the signed-in doctor today?
  → A: The profile shows that appointment (e.g. "Checked in 10:30 · Dr X") with a *Start visit* button that
  starts the visit from it. *New encounter* stays, labelled *Walk-in visit*, for a genuine walk-in.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Front desk can book and check in without dead ends (Priority: P1)

A receptionist opens a returning patient's profile and books them with a doctor. The doctor's free slots appear
at once. A patient who arrives without having confirmed is checked in with one action, and a follow-up booked
from a visit opens the calendar on the follow-up date. The calendar opens on the clinic's local today, even
just after midnight.

**Why this priority**: booking and check-in are the front desk's most frequent actions. Today booking from
the profile never loads slots (B007-1, high) and checking in an unconfirmed patient always fails (B007-2, high).

**Independent Test**: from a patient profile, choose *Book appointment*. Slots load for the preselected doctor
without re-picking it. Check in a Scheduled appointment. Book a follow-up from a visit with a date 2 weeks
ahead, and check that the calendar opens on that date.

**Acceptance Scenarios**:

1. **Given** a patient profile and at least one active doctor, **When** the user chooses *Book appointment*,
   **Then** the doctor shown as selected is really selected and its free slots for the chosen date are listed,
   with no need to change the doctor and back (B007-1, S007-2).
2. **Given** the booking dialog opened before the doctor list finished loading, **When** the list arrives,
   **Then** the first doctor, or the one the caller asked for, is selected and its slots load (B007-1).
3. **Given** a Scheduled (unconfirmed) appointment for today, **When** the receptionist chooses *Check in*,
   **Then** it becomes Checked-in with the check-in time recorded, exactly as a Confirmed appointment does
   (B007-2, MVP v1.5 §8).
4. **Given** an appointment in any other state that §8 does not allow to move to Checked-in, **Then** *Check in*
   is not offered, and a direct request is still refused (B007-2).
5. **Given** a visit with a follow-up date, **When** the doctor chooses *Book follow-up*, **Then** the booking
   opens for that patient on the follow-up date, not on today (B007-5).
6. **Given** the clinic's local time is 00:30 while UTC is still the previous day, **When** the calendar or the
   booking dialog opens, **Then** "today" is the clinic's local date (B007-6).

---

### User Story 2 - Patient records can be corrected and found by any phone format (Priority: P1)

A receptionist corrects a patient's phone typo or adds a newly reported allergy on an *Edit patient* screen.
Searching for a patient by phone finds them whether the number is typed locally (`0501234567`),
internationally (`+966501234567`) or with spaces and dashes. The duplicate warning at registration uses the
same matching and says when a match is inactive. The patients list's *All* status shows every patient. Allergy
and condition alerts on the profile show their icons. A skipped gender is saved as unknown instead of male.

**Why this priority**: there is no way to edit a patient (B008-2, high), so allergies captured at registration,
which drive the safety banners, can never be corrected. Phone search misses the same number in another format
(B008-1, high), which lets duplicates in.

**Independent Test**: register a patient with `+966 50 123 4567`; search `0501234567` and `966501234567`, and
both find them; register another patient with `0501234567` and the same name, and the duplicate warning shows;
edit the first patient's allergies and phone, and the profile's banners update; filter the list by *All*.

**Acceptance Scenarios**:

1. **Given** a user allowed to update patients, **When** they open a patient's profile, **Then** an *Edit
   patient* action opens the registration form pre-filled with every stored field; saving changes only the
   edited fields and records one audit entry with before/after values (B008-2, S008-6).
2. **Given** the edit form, **When** a required field is cleared or a value is invalid, **Then** the save is
   refused with the error on that field, as at registration (B008-2).
3. **Given** a user without patient update access (e.g. a doctor), **Then** no *Edit patient* action is offered
   (B008-2, §20).
4. **Given** a patient stored with phone `+966501234567` at a branch in Saudi Arabia, **When** a user searches
   `0501234567`, `966501234567`, `+966 50 123 4567`, `050-123-4567` or the tail `501234567`, **Then** the patient
   is found (B008-1).
5. **Given** that stored patient, **When** a new patient is registered with the same first and last name and
   phone `0501234567`, **Then** the duplicate warning lists the existing patient (B008-1, §7 rule 3).
6. **Given** a duplicate match whose status is inactive or deceased, **Then** the warning marks that match with
   its status (B008-3).
7. **Given** the patients list with status filter *All*, **Then** active, inactive and deceased patients are all
   listed; choosing *Active* lists only active patients (B008-4).
8. **Given** a patient with allergies, chronic conditions or medications, **Then** each alert on the profile shows
   its icon (B008-5).
9. **Given** the registration form, **Then** no gender is preselected; a patient registered without choosing one
   is stored with no gender, never as male (B001-2).
   > **Amended 2026-11-06 (DOC-02):** Superseded: gender is required to register (MVP v1.14, `docs/mvp-specification-v1.md` §7 `gender` row; `server/src/modules/patient/patient.validator.ts:93` `notEmpty` on create). No gender is still preselected, but the form no longer lets a patient be saved without one, except an edit of an imported (incomplete) patient (026 D21, `client/src/components/patients/PatientForm.tsx:42`).
10. **Given** a user searches patients, **Then** the search is not recorded in the audit log as a patient
    creation (K1).

---

### User Story 3 - Clinical entries are never lost or recorded on the wrong tooth (Priority: P1)

A doctor types the chief complaint and notes, then adds a diagnosis and two procedures before saving the notes.
The notes stay exactly as typed. *Complete visit* saves them, and *Book follow-up* saves the follow-up before
leaving. A dentist whose chart is in FDI types tooth 24 in the procedure form, and the procedure is recorded on
the upper-left first premolar, the tooth the chart calls 24. Saving a diagnosis, a procedure or a tooth condition
refreshes only what changed: the page does not jump to a skeleton, and the selected tooth stays open. A
procedure recorded by mistake can be cancelled.

**Why this priority**: silent loss of clinical notes (B009-1, high) and a procedure recorded on the wrong tooth
(B010-1, high, patient safety) corrupt the medical record.

**Independent Test**: type notes, add a diagnosis, and confirm the notes are unchanged; complete the visit and
reload, and the notes are saved. Switch the chart to FDI, enter tooth 24 in a procedure, and the chart shows the
procedure on FDI 24. Save a condition, and the tooth panel stays open with the chart visible. Cancel a
procedure.

**Acceptance Scenarios**:

1. **Given** unsaved text in the visit notes, **When** the doctor saves a diagnosis or a procedure, **Then** the
   notes on screen keep the unsaved text (B009-1).
2. **Given** unsaved notes, **When** the doctor completes the visit, **Then** the notes are saved as part of
   completion and survive a reload (B009-1, MVP v1.5 §9).
3. **Given** an unsaved follow-up date or note, **When** the doctor chooses *Book follow-up*, **Then** the
   follow-up is saved before the booking opens; if saving fails, the doctor stays on the visit with the error
   (B009-1, B007-5).
4. **Given** unsaved notes, **When** the doctor tries to leave the visit page, **Then** they are warned that the
   notes are unsaved (B009-1).
5. **Given** the chart's notation is FDI or Palmer, **When** the doctor enters a tooth in the procedure form,
   **Then** the form accepts and shows that notation, and records the same physical tooth the chart labels that
   way (FDI 24 → the upper-left first premolar, not Universal 24). The stored number follows §10 (B010-1).
6. **Given** a tooth entered in the chart's notation, **Then** the form shows which tooth it resolves to, e.g.
   "Upper left first premolar", before saving (B010-1).
7. **Given** a diagnosis or procedure is saved, **Then** only the affected table and totals refresh; the page
   keeps its scroll position and layout (B009-3, P7).
8. **Given** a single-tooth condition is added, edited or has its status changed from the tooth panel, **Then**
   the tooth stays selected, its panel and documents card stay open, and the chart stays visible and updates in
   place. The selection is cleared only after a bulk add (B010-2, P7).
9. **Given** an in-progress visit with a completed procedure, **When** the doctor chooses *Cancel procedure* in
   its edit dialog and confirms, **Then** the procedure becomes Cancelled, leaves the visit total, and the row
   shows it as cancelled; any planned item or tooth drawing it completed is reverted per §10 rule 5 and §11 rule
   15 (B009-5, S009-9).

---

### User Story 4 - Uploads always report what happened (Priority: P1)

A user uploads several files. The dialog stays open until every file has finished. Each file shows *Uploaded*
or its reason for failure. *Retry failed* resends only the files that could still succeed. A confirmation names
what was uploaded, which matters most to receptionists, who cannot see the list. Toasts raised while a dialog is
open appear above it and can be read and dismissed.

**Why this priority**: today the dialog closes on the first success and hides refused files (B012-1, high).
Receptionists get no confirmation at all.

**Independent Test**: upload a valid JPEG together with an `.exe` renamed to `.jpg` and a 25 MB file. The dialog
stays open. The JPEG shows *Uploaded*, the other two show their reasons, and *Retry failed* is offered only for
a failure that can be retried. As a receptionist, upload a consent form and see a confirmation naming it.

**Acceptance Scenarios**:

1. **Given** a set of files where at least one fails, **When** the upload finishes, **Then** the dialog stays open
   with each file's result (uploaded / reason refused) until the user closes it (B012-1).
2. **Given** every file in the set succeeds, **Then** the dialog closes and a confirmation names the uploaded
   file, or the number of files, and the category (B012-1, S012-3).
3. **Given** failed files, **When** the user chooses *Retry failed*, **Then** only failures that could succeed
   on retry are resent (network or server errors). Files refused for size, type or content are not resent, and
   they are marked as needing a different file (B012-5).
4. **Given** a toast raised while a dialog is open, **Then** it is shown above the dialog and its backdrop, is not
   dimmed, and can be dismissed (K2).
5. **Given** a document is archived or restored, **Then** the toast says "Document archived" or "Document
   restored", not the button label (B012-4).

---

### User Story 5 - Visit actions appear only for people and states that can use them (Priority: P2)

Owners and admins who are not providers no longer see *Start visit*, *New encounter* or *Complete visit*.
Doctors no longer see *Reopen*. *Start visit* on an appointment that already has a visit opens that visit. When a
patient has a checked-in appointment with the signed-in doctor today, the profile shows it with *Start visit*,
so the visit is started from the appointment instead of as a walk-in. A checked-in appointment shows one clearly named action for starting care, and saving a
follow-up confirms it.

**Why this priority**: each of these leads to a refusal after the user has committed to the action (B009-2,
B009-6), or to an inconsistent record (B009-7). None loses data, so it follows the P1 stories.

**Independent Test**: as the seeded owner (not a provider), open a checked-in appointment and a patient profile;
no visit actions are offered. As a doctor, open a completed visit; there is no *Reopen*. Start a visit twice on
the same appointment; the second time opens the existing visit.

**Acceptance Scenarios**:

1. **Given** a user who is not a provider, **Then** *Start visit*, *New encounter* and *Complete visit* are not
   offered anywhere (B009-6, §9 provider-only rule).
2. **Given** a doctor on a completed visit, **Then** *Reopen* is not offered; it is offered only to roles with
   full-scope encounter update rights (B009-2).
3. **Given** an appointment that already has an active visit, **When** a provider chooses *Start visit*, **Then**
   the existing visit opens, with no error banner (B009-4, S009-6).
4. **Given** a patient with a checked-in appointment today for the current provider, **When** that provider
   opens the profile, **Then** the profile shows the appointment (time and doctor) with *Start visit*, and
   choosing it starts the visit from that appointment, which moves to In progress. The profile's other visit
   action is labelled *Walk-in visit* and still creates a walk-in (B009-7).
5. **Given** a checked-in appointment, **Then** the dialog offers one visit action labelled *Start visit* (the
   separate *Start* transition is not shown next to it); saving a follow-up shows a confirmation (B009-8).

---

### User Story 6 - Staff can find appointments in a list and doctors can set their own hours (Priority: P2)

A receptionist switches the appointments page to a list and filters it by date range, doctor, room, patient and
status to find one patient's appointment on a busy day. A doctor opens *My schedule* from the appointments page
and edits their weekly availability without needing administrator access.

**Why this priority**: both are behaviours the 007 spec requires but the client never offered (B007-3, B007-4).

**Independent Test**: book five appointments for three patients, open the list view, filter by one patient, and
exactly their appointments are listed. Sign in as a doctor and edit your own schedule from the appointments page.

**Acceptance Scenarios**:

1. **Given** the appointments page, **When** the user switches to *List*, **Then** appointments are listed with
   date, time, patient, doctor, room, type and status, filterable by date range, doctor, room, patient and
   status, paginated, and each row opens the same appointment dialog as the calendar (B007-3, S007-5).
2. **Given** a doctor limited to their own appointments, **Then** the list shows only their appointments, as the
   calendar does (B007-3, §20 qualifier).
3. **Given** a signed-in provider, **When** they choose *My schedule* on the appointments page, **Then** the
   schedule dialog opens for their own schedule, and saving follows the same rules as an administrator's edit
   (B007-4).
4. **Given** a user who is not a provider, **Then** *My schedule* is not offered (B007-4).

---

### User Story 7 - Treatment plan controls match what the plan rules allow (Priority: P2)

An owner cancels a planned item on an accepted plan from the item row. A doctor sets the plan discount while the
plan is a draft. Phases can be moved up or down. The treatment-plans list can be filtered by patient, and the
profile links to it. Actions that the plan's change control would refuse for this user are not offered, and
the Accept and Complete dialogs submit with verbs that say what happens.

**Why this priority**: these are spec-required controls (011 FR-010, FR-011, FR-021, FR-028) that were never
wired, and none of them loses data.

**Independent Test**: on an accepted plan, cancel an item as owner (offered) and as doctor (not offered). Set a
discount on a draft plan and see the summary card update. Move phase 2 above phase 1. Open the plans list
filtered by patient.

**Acceptance Scenarios**:

1. **Given** a presented, accepted or in-progress plan and a user allowed to change its content (Owner/Admin),
   **When** they choose *Cancel item* on an open item row and confirm, **Then** the item is cancelled and the
   plan totals update. On a draft plan, *Remove* stays (B011-1, S011-6).
2. **Given** a user who needs approval for content changes (e.g. a doctor on an accepted plan), **Then** *Cancel
   item*, phase *Edit*/reorder and every other content action refused by §11 rule 8 are not offered, and a hint
   says that an owner or admin must make the change (B011-1, B011-5).
3. **Given** a draft plan, **When** the user sets a plan discount in the plan form, **Then** it is saved and the
   Discount card shows it. A discount above the total is refused on its field, and the field is read-only once
   prices are locked (B011-2, §11 rules 6 and 12).
4. **Given** a plan with two or more phases and a user allowed to re-order them, **When** they move a phase up or
   down, **Then** the new order is saved and shown (B011-3).
5. **Given** the treatment-plans list, **When** the user filters by a patient (or follows the link from that
   patient's profile), **Then** only that patient's plans are listed, and the filter shows the patient's name
   and can be cleared (B011-4).
6. **Given** the Accept dialog, **Then** its submit button reads *Accept plan*; the Complete-item dialog's reads
   *Mark completed* (B011-6).

---

### User Story 8 - Chart and documents agree with each other (Priority: P2)

A dentist starts a child's chart with the right dentition from the start. A refused tooth-status change shows
the server's reason. An X-ray uploaded from the chart during a visit is linked to that visit. The documents
list shows each document's type and teeth in the chart's notation. Changes made in one documents view (list,
timeline viewer, tooth card) appear in the others.

**Why this priority**: B012-2 breaks the §22 critical-path step 15 link. The others are display and consistency
defects.

**Independent Test**: open a patient without a chart, choose *Initialise* with *Child*, and the chart has 20
deciduous teeth. Inside a visit, upload an X-ray from tooth 14's card; the document lists that visit. Switch the
chart to FDI; the documents list shows FDI tooth labels. Archive a document from the timeline viewer; the
Documents list updates.

**Acceptance Scenarios**:

1. **Given** a patient without a chart, **When** a user with chart write access initialises it, **Then** they can
   choose *Adult* or *Child*. The choice is preset from the patient's age as the server would default it, and
   the chart is created with that dentition (B010-3, S010-5).
2. **Given** a tooth-status change the server refuses, **Then** the panel shows the server's translated reason,
   not "unexpected error" (B010-4).
3. **Given** the chart opened from an in-progress visit, **When** a user uploads from a tooth's documents card,
   **Then** the upload is linked to that visit without picking it (B012-2, S012-11).
4. **Given** the patient's documents list, **Then** it shows a Type column and a Teeth column (B012-3, S012-6).
5. **Given** the chart's notation is FDI or Palmer, **Then** tooth tags in the documents list, the document viewer
   and the tooth pickers use that notation (B012-6).
6. **Given** a document is uploaded, edited, archived or restored from any documents view on the profile, **Then**
   the Documents list, the timeline and the tooth card show the change without a manual reload (B012-7).

---

### User Story 9 - Administration screens tell the truth (Priority: P3)

A failed delete on the branch settings page shows why it failed. Upcoming holidays are listed first. A deleted
room can be shown and reactivated. The main branch's *Main branch* box cannot be unticked, and the branch
selector shows Arabic names in Arabic. Permission edits on several roles are kept until saved, with a warning
before they are lost. The audit log shows each entry's description, opens the full history of an entity or user,
and applies filters as soon as they change. A user can sign out of every device.

**Why this priority**: each is a medium or low defect on screens used by owners and admins, not daily clinical
flows.

**Independent Test**: make a room, holiday or hours delete fail (e.g. it was already removed in another tab),
and the reason shows in the still-open dialog. Add past and future holidays; the
future ones come first. Delete a room, show inactive rooms, and reactivate it. Edit two roles' permissions,
switch between them, and both keep their edits. Open an audit entry's *History*. Choose *Sign out of all
devices*, and another session is signed out.

**Acceptance Scenarios**:

1. **Given** a room, holiday or working-hours delete that fails (refused by the server, or the entry is already
   gone), **Then** the confirmation dialog stays open and shows the server's reason (B006-1).
2. **Given** holidays in the past and future, **Then** upcoming holidays are listed first, soonest first, and past
   holidays follow, or are shown on request (B006-2).
3. **Given** a deleted (inactive) room, **When** the admin chooses *Show inactive*, **Then** it is listed with its
   status, and *Reactivate* makes it active again with its code unchanged (B006-3, S006-7).
4. **Given** the branch that is currently main, **Then** its *Main branch* box is shown ticked and cannot be
   unticked; a hint explains that another branch must be made main instead (B006-4).
5. **Given** the app in Arabic, **Then** the branch selector shows each branch's Arabic name, falling back to
   English when there is none (B006-5).
6. **Given** unsaved permission edits on role A, **When** the admin switches to role B, **Then** A's edits are kept
   and shown as unsaved; saving saves every edited role. Leaving the page with unsaved edits asks for
   confirmation (B003-1).
7. **Given** the audit log, **Then** each row shows the entry's description (B004-1).
8. **Given** an entry about a patient, user or other entity, **When** the admin chooses *History*, **Then** the log
   shows every entry for that entity; *User history* does the same for the acting user (B004-2, S004-2).
9. **Given** a changed filter on the audit log, **Then** results update at once and the filters are kept in the
   page address, so a reload or a shared link shows the same results (B004-3, S004-1).
10. **Given** a signed-in user, **When** they choose *Sign out of all devices*, **Then** every session of that user
    ends, and this device returns to sign-in (B005-1, S005-5).

---

### User Story 10 - Arabic-speaking staff never see English system text (Priority: P3)

An Arabic-speaking receptionist switches the sign-in, forgot-password and reset pages to Arabic before signing
in. If the app crashes, the crash screen shows the translated message in the design system's colours. The
technical detail is available only on request. Clinical terms use the correct Arabic.

**Why this priority**: constitution III requires it and its absence blocks first-time Arabic users. There is no
data impact.

**Independent Test**: with an English browser, open the sign-in page and switch to Arabic; the forgot and reset
pages stay Arabic. Force a render error; the crash screen shows the Arabic message.

**Acceptance Scenarios**:

1. **Given** the sign-in, forgot-password or reset page, **Then** a language switch is offered, and the choice is
   kept after sign-in (B002-1, S002-2).
2. **Given** a render error, **Then** the crash screen shows the translated message in the active language, and
   the raw error text appears only in a collapsed technical-details area (B001-1).
3. **Given** the crash screen, **Then** it uses only design-token colours, surfaces and shadows, and the automated
   token check covers it (B001-3).
4. **Given** the condition type *periodontitis* in Arabic, **Then** it reads «التهاب دواعم السن» (K3).

### Edge Cases

- A phone typed with a country code that differs from the branch's (e.g. `+20 10…` at a Saudi branch) is kept as
  typed and matched only in that international form. Numbers too short to be a phone are compared as plain
  digits (`B008-1`).
- Existing patients stored before this feature are matched by the new rule too: their stored numbers are brought
  to the canonical form without changing what is displayed (`B008-1`).
- Two people editing the same patient: the later save wins field by field and both saves are audited, as with
  other edits (no locking in MVP) (`B008-2`).
- Completing a visit whose pending notes fail to save: the visit is not completed and the error is shown
  (`B009-1`).
- A tooth typed in one notation and then the chart's notation is switched: the form re-labels the chosen tooth
  and does not reinterpret the number (`B010-1`).
- A deciduous tooth typed in Universal letters (A–T) or in FDI (51–85) resolves to the same stored tooth
  (`B010-1`).
- A Scheduled appointment in the past or on another day: check-in follows the same date rules as a Confirmed
  one (`B007-2`).
- A procedure that is already cancelled: *Cancel procedure* is not offered (`B009-5`).
- A plan item that is completed: *Cancel item* is not offered, because completion is undone through the visit
  procedure, §11 rule 15 (`B011-1`).
- An upload set where every file fails: the dialog stays open, no success confirmation is shown, and each
  reason is listed (`B012-1`).
- A room code taken by an inactive room: re-adding it still fails, and the error points to *Show inactive* to
  reactivate that room (`B006-3`).
- A user whose provider flag changes while signed in: visit actions follow the value from their latest sign-in
  (`B009-6`).

## Requirements *(mandatory)*

### Functional Requirements

**Appointments (§8, §18)**

- **FR-001** (B007-1): The booking dialog MUST select a real doctor as soon as the doctor list is available, the
  one requested by the caller if any, otherwise the first, and MUST load that doctor's slots without further
  input. This applies to every entry point: the calendar, the patient profile and *Book follow-up*.
- **FR-002** (B007-2): The system MUST allow Scheduled → Checked-in (MVP v1.5) with the same side effects and
  date rules as Confirmed → Checked-in. The client MUST offer *Check in* only in states from which §8 allows it.
- **FR-003** (B007-5): *Book follow-up* MUST open the booking for the visit's patient on the follow-up date.
- **FR-004** (B007-6): "Today" in the calendar and the booking dialog MUST be the clinic's local date.
- **FR-005** (B007-3): The appointments page MUST offer a list view filterable by date range, doctor, room,
  patient and status, paginated, respecting the doctor's own-records scope, with rows opening the appointment
  dialog.
- **FR-006** (B007-4): Providers MUST be able to open and edit their own weekly schedule from the appointments
  page. The existing server rules for self-edit apply.

**Patients (§7)**

- **FR-007** (B008-2): Users with patient update access MUST be able to edit every patient field that
  registration captures, through a form pre-filled with stored values, with the same validation and localised
  field errors as registration. Each save MUST be audited with before/after values.
- **FR-008** (B008-1, MVP v1.5 §7 rule 3): Phone numbers MUST be matched in one canonical international form,
  with the dialling code of the patient's branch country (for searches, the searching user's branch) applied to
  numbers typed without one. This applies to quick search,
  advanced search and duplicate detection. Searching a partial number (at least 6 digits) MUST match numbers
  that contain it in canonical form. Existing patients MUST be brought into the rule without changing the
  number shown to users.
- **FR-009** (B008-3): The duplicate warning MUST show each match's status when it is not active.
- **FR-010** (B008-4): The patients list's *All* status MUST return patients of every status; each specific
  status MUST return only that status. Omitting the status keeps today's default of active.
- **FR-011** (B008-5): Profile alerts MUST show their icons.
- **FR-012** (B001-2): The registration form MUST NOT preselect a gender; a patient registered without one MUST
  be stored with no gender.
  > **Amended 2026-11-06 (DOC-02):** The second half is superseded by MVP v1.14 and 026 D21: gender is required on create (`patient.validator.ts:93`); an empty gender survives only on imported (incomplete) patients (MVP §7 rule 19). The "no preset" half still holds.
- **FR-013** (K1): Patient searches MUST NOT be recorded as patient creations in the audit log.

**Visits (§9)**

- **FR-014** (B009-1, MVP v1.5 §9): Unsaved visit notes MUST survive other saves on the visit. *Complete visit*
  MUST save pending notes as part of completion. *Book follow-up* MUST save the pending follow-up first.
  Leaving the visit page with unsaved notes MUST ask for confirmation.
- **FR-015** (B009-3, P7): Saving a diagnosis or procedure MUST refresh only the affected data and MUST keep the
  page's layout and scroll position.
- **FR-016** (B009-5): Providers MUST be able to cancel a procedure of an in-progress visit, with confirmation.
  A cancelled procedure is excluded from the total and shown as cancelled, and linked planned items and tooth
  work are reverted per §10 rule 5 / §11 rule 15.
- **FR-017** (B009-6): *Start visit*, *New encounter* and *Complete visit* MUST be offered only to providers.
- **FR-018** (B009-2): *Reopen* MUST be offered only to roles with full-scope encounter update rights.
- **FR-019** (B009-4): When a visit already exists for the appointment, *Start visit* MUST open it.
- **FR-020** (B009-7): When the patient has a checked-in (or in-progress without a visit) appointment today with
  the signed-in provider, the patient profile MUST show that appointment with a *Start visit* action that
  starts the visit from it. The profile's *New encounter* action MUST be labelled *Walk-in visit* and keep
  creating a walk-in.
- **FR-021** (B009-8): A checked-in appointment MUST show a single action to start care, and saving a follow-up
  MUST show a confirmation.

**Dental chart (§10)**

- **FR-022** (B010-1): Every place that takes a tooth number by typing (the procedure form, and any other such
  field) MUST accept it in the chart's active notation (Universal, FDI or Palmer), MUST show the resolved tooth
  name before saving, and MUST store the §10 tooth number of that same physical tooth.
- **FR-023** (B010-2, P7): Single-tooth condition and status saves MUST keep the tooth selected, keep its panel
  and cards open, and update the chart in place. Only a bulk add clears the selection (010 FR-029).
- **FR-024** (B010-3): Chart initialisation MUST let the user choose adult or child, preset from the patient's
  age.
- **FR-025** (B010-4): A refused tooth-status change MUST show the server's translated reason.

**Treatment plans (§11)**

- **FR-026** (B011-1): Open items on presented, accepted and in-progress plans MUST offer *Cancel item* with
  confirmation to users allowed to change plan content.
- **FR-027** (B011-2): The plan form MUST let users set the plan discount within §11 rules 6 and 12 (bounded by
  the total, locked with prices).
- **FR-028** (B011-3): Users allowed to change plan content MUST be able to move a phase up or down.
- **FR-029** (B011-4): The treatment-plans list MUST offer a patient filter, and the patient profile MUST link to
  the list filtered by that patient.
- **FR-030** (B011-5): Plan, phase and item actions refused by §11 rule 8 for the current user and plan status
  MUST NOT be offered; a hint MUST name who can make the change.
- **FR-031** (B011-6): The Accept and Complete-item dialogs MUST submit with *Accept plan* and *Mark completed*.

**Documents (§16)**

- **FR-032** (B012-1): The upload dialog MUST stay open while any file failed and show a result per file. When
  all files succeed, the dialog MUST close with a confirmation naming the file, or the count, and the category.
- **FR-033** (B012-5): *Retry failed* MUST resend only files whose failure is retryable (network or server
  errors); files refused for size, type or content MUST be marked as needing a different file.
- **FR-034** (B012-4): Archive and restore MUST confirm with "Document archived" / "Document restored".
- **FR-035** (B012-2): Uploads from a tooth's documents card MUST be linked to the visit when the chart is opened
  from an in-progress visit.
- **FR-036** (B012-3): The documents list MUST show Type and Teeth columns.
- **FR-037** (B012-6): Tooth labels in the documents list, viewer and tooth pickers MUST use the chart's active
  notation.
- **FR-038** (B012-7): A document change in one view of the patient profile MUST refresh the documents list, the
  timeline and the tooth card.

**Administration, audit and sessions (§5, §6, §17)**

- **FR-039** (B006-1): A refused delete on the branch settings page MUST show the server's reason in the dialog.
- **FR-040** (B006-2): Holidays MUST be listed upcoming first (soonest first), with past holidays after them or
  on request.
- **FR-041** (B006-3): Admins MUST be able to show inactive rooms and reactivate one. A code clash with an
  inactive room MUST say so.
- **FR-042** (B006-4): The current main branch's *Main branch* box MUST NOT be uncheckable.
- **FR-043** (B006-5): Branch names MUST follow the active language everywhere on the page.
- **FR-044** (B003-1): Permission edits MUST be kept per role until saved or discarded, saving MUST save every
  edited role, and leaving with unsaved edits MUST ask for confirmation.
- **FR-045** (B004-1): The audit log MUST show each entry's description.
- **FR-046** (B004-2): The audit log MUST open the full history of an entry's entity and of its acting user.
- **FR-047** (B004-3): Audit-log filters MUST apply on change and be kept in the page address.
- **FR-048** (B005-1): Users MUST be able to sign out of all their devices.

**Language, design and quality (constitution III, IV, IX)**

- **FR-049** (B002-1): The sign-in, forgot-password and reset pages MUST offer the language switch.
- **FR-050** (B001-1): The crash screen MUST show the translated message; raw error text MUST appear only in a
  collapsed technical-details area.
- **FR-051** (B001-3): The crash screen MUST use design tokens only, and the automated token check MUST cover
  shared components as well as pages.
- **FR-052** (K2): Notifications MUST be visible and dismissable above open dialogs.
- **FR-053** (K3): The Arabic label for *periodontitis* MUST be «التهاب دواعم السن».
- **FR-054** (K4): The appointments page test for the doctor-locked calendar MUST pass reliably under load
  (no timing dependence).
- **FR-055** (all): Every fixed bug MUST have an automated test that failed before the fix, or where only a
  browser can show it, a recorded walk-through step. Every new user-visible string MUST exist in English and
  Arabic.

### Key Entities *(include if feature involves data)*

- **Patient**: gains a canonical phone form, derived from the stored phone and the branch country, that is used
  only for matching. The displayed phone is unchanged. Gender may be empty.
- **Appointment**: the Scheduled → Checked-in transition is added (MVP v1.5); no new fields.
- No other entity changes. Every other fix uses existing fields and endpoints.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: All 7 high-severity scenarios from the audit (B007-1, B007-2, B008-1, B008-2, B009-1, B010-1,
  B012-1) pass as described in their acceptance scenarios, with 0 of 7 reproducible after the feature.
- **SC-002**: Each of the 50 audit bugs and 4 known issues is covered by an automated test or a recorded
  walk-through step that shows the corrected behaviour (54 of 54).
- **SC-003**: A search for a patient by phone finds them for 100% of the formats listed in User Story 2,
  scenario 4, including patients registered before this feature.
- **SC-004**: No text typed into a visit's notes is lost through any sequence of other saves, completion or
  *Book follow-up* in the tested flows (0 losses).
- **SC-005**: For all 52 permanent and deciduous teeth in each of the 3 notations (156 cases), a tooth typed in
  the procedure form is recorded on the tooth the chart shows under that label.
- **SC-006**: Across the flows in User Stories 5 and 7, no action is offered to a role or in a state where the
  server would refuse it (0 offered-then-refused actions).
- **SC-007**: Every failed upload stays visible with its reason until dismissed, and every fully successful
  upload produces a confirmation naming what was uploaded (100% of tested sets).
- **SC-008**: With the app in Arabic, the sign-in, forgot-password, reset and crash screens show no English
  system text.
- **SC-009**: Booking from a patient's profile shows the doctor's free slots with no extra selection. Checking
  in an unconfirmed arrival takes one action instead of failing.
- **SC-010**: The full existing server and client test suites still pass, and the audit's step counts for the
  tasks owned by 013 are met or improved (e.g. S007-2 profile booking ≤ 6 steps without *Next available*,
  S009-6 resume visit ≤ 2, S004-2 history ≤ 1).

## Assumptions

- The branch's country (ISO code, default SA) identifies the dialling code (SA → +966). A branch with no known
  dialling code matches numbers as plain digits, as today.
- Gender is optional in the data model (§7 lists male/female/other and the stored field is optional), so no
  preset and no forced choice is the correct fix.
  > **Amended 2026-11-06 (DOC-02):** No longer true: MVP v1.14 made gender required on create and not blankable later (§7 `gender` row, `docs/mvp-specification-v1.md:1425`); see the amendment on FR-012.
- Unsaved-notes protection is explicit, not an autosave timer. Notes are saved on the user's own actions
  (*Save notes*, *Complete visit*, *Book follow-up*), which keeps 009 FR-009's explicit-save intent.
- *Reopen* is kept for the roles whose §20 encounter update grant is full-scope (Owner/Admin). Doctors' grant is
  own-records only.
- The provider flag in the signed-in user's profile is authoritative for showing visit actions; the server still
  enforces the provider-only rule.
- "Upcoming first" for holidays uses the clinic's local date; recurring holidays count by their next occurrence.
- The list view and *My schedule* reuse the existing appointment and provider-schedule rules and permissions;
  no new permission is introduced.
- The step-count reductions that are not the same fix as a bug are delivered by 014 and 015, not here.
