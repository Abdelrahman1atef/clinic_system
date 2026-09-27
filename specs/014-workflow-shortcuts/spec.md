# Feature Specification: Workflow Shortcuts

**Feature Branch**: `014-workflow-shortcuts`

**Created**: 2026-09-27

**Status**: Draft

**Input**: User description: "Workflow shortcuts — applies patterns P1–P6 and the small step reductions of docs/audits/2026-09-27-step-audit.md (every S / S–M item assigned to 014) so everyday tasks take fewer clicks without changing any business rule: header patient search and a profile section bar, a segmented-choice primitive replacing short dropdowns, context-aware defaults, context carried between screens, row and calendar-block actions, and "save and add another" series entry. Implements Spec §3 (frontend structure, design system), §5–§11 and §16 user workflows as already specified, §20 (every shortcut gated by the same permissions as the action it replaces); covers phases.md Phase 6 "UI/UX polish" (partial). Each FR cites its audit ID and states the step count before and after."

**Source**: `docs/audits/2026-09-27-step-audit.md`. That file defines a step (one click, key press, drag or typed
field; a file dialog counts as two) and gives the start screen and the before/after count of every task. This spec
owns the 43 step items the audit's *Ownership summary* assigns to 014 and the small parts of patterns P1–P6. Each
functional requirement cites its step ID(s) and the count **before → after**.

**Spec sections implemented**: §3 (frontend structure and design system — one new shared choice control); the user
workflows of §5 Module 1 (rooms, holidays, branch switching), §6 Module 2 (sign-in, password reset, users, roles),
§7 Module 3 (patient search, registration, duplicates, profile), §8 Module 4 (booking, check-in, waitlist, provider
schedules), §9 Module 5 (visits), §10 Module 6 (dental chart), §11 Module 7 (treatment plans) and §16 Module 12
(documents), each **as already specified**; §20 (every shortcut is offered only to roles that may perform the action
it replaces).

**phases.md items covered**: Phase 6 "UI/UX polish" (partial — the ⚠ progress note gains 014; 015 and 020 follow).

**MVP spec amendment (v1.6, applied before planning — constitution I)**: §6 gains per-user interface preferences
(remembered choices: the last booking source, the dental chart notation and the chart's Existing/Planned view) that
the signed-in user reads and writes for themselves only.
No state machine, business rule or permission changes otherwise. Every default introduced here is a *preset the user
can change* in the form; stored defaults in the data model (e.g. `is_provider` false) are unchanged. (015's
amendment moves to v1.7.)

**Out of scope**: the step items the audit assigns to 015 — copying working hours, editing a range across days,
multi-day holidays, copying holidays between branches, sign-in after password reset, copying permissions into a
new role, *Next available*, shaded unavailable cells, drag to reschedule, booking from a waitlist entry, registering
inside the booking dialog, bulk tooth status, *Treat* from a condition, *Plan* on the single-tooth panel, the signed
acceptance upload, archive with *Undo*, and tooth image markers (S003-3b, S005-3b, S006-1…3, S006-4b, S007-1b, S007-3,
S007-6, S007-8, S008-2, S010-2b, S010-3, S011-2, S011-4, S012-8, S012-9, S012-12). Bug fixes are 013's (merged).

## Clarifications

### Session 2026-09-27

- Q: What should the header patient search match, and who sees it? → A: Name, patient number and phone in any
  format, for every role with patient read access (owner, admin, doctor, assistant, receptionist, accountant);
  it reuses the existing quick search.
- Q: Where are remembered choices (e.g. the last booking source) kept? → A: Per user account, so they follow the
  user to any computer; this needs a small per-user preferences store on the server.
- Q: Should the choices already remembered per browser (chart notation, chart Existing/Planned view) move to the
  account too? → A: Yes — every remembered choice follows the user; the current browser value is copied to the
  account once when the account has none, so nobody loses their setting.
- Q: Should any tooth status ask for confirmation before the one-click save? → A: No — every status saves on click
  with a toast naming the tooth and the new status; the previous status is one click away and every change is
  audited.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - One place to start: find any patient from anywhere (Priority: P1)

Front-desk staff, doctors and assistants can type a patient's name, phone (any format) or patient number into a search
box in the top header on every page and open the profile from the results. The profile has a section bar that stays
visible while scrolling and jumps to Overview, Timeline, Plans, Chart and Documents. Walk-ins can be registered and
booked in one flow, from the dashboard, and a duplicate warning offers to book the existing patient in place.

**Why this priority**: reaching a patient is the first step of almost every task (the audit counts it as 4 steps,
paid again and again). P1 is the pattern the audit ranks first for step savings.

**Independent Test**: from the Appointments page, type `0501234567` in the header search and pick the result: the
profile opens (2 steps). On the profile, click *Documents* in the section bar: the page scrolls to the documents list
(1 step). From the dashboard, choose *New patient*, fill the form and choose *Register and book*: the booking dialog
opens for the new patient.

**Acceptance Scenarios**:

1. **Given** any signed-in page, **When** a user with patient read access types 2 or more characters into the header
   search, **Then** matching patients (name, phone in any format, patient number) are listed as they type, each
   with patient number and phone, and choosing one opens that profile. (S002-1: 4 → 2; S008-4: 4 → 2)
2. **Given** a user without patient read access, **When** any page loads, **Then** no header search is shown.
3. **Given** a patient profile, **When** the user scrolls, **Then** a section bar stays visible and each entry
   jumps to its section; sections the user may not see are not in the bar; the placeholder billing cards no longer
   occupy the first row. (S008-9: 2 → 1)
4. **Given** the dashboard and a user who may register patients, **When** they choose *New patient*, **Then** the
   registration page opens. (S002-3: 6 → 5)
5. **Given** the registration form, **When** a user who may also book appointments chooses *Register and book*,
   **Then** the patient is registered and the booking dialog opens for them. (S008-1: 11 → 8)
6. **Given** the registration form shows a possible-duplicate warning, **When** the user chooses *Book for this
   patient* on a listed match, **Then** the booking dialog opens for that existing patient in the same tab and
   nothing is registered. (S008-3: 3 → 1)

---

### User Story 2 - One click for short choices (Priority: P1)

Choices with 2–7 options are shown as a row of buttons (chips) instead of a dropdown: gender, the role being edited
on the Roles page, the timeline type filter, condition severity, tooth status (which saves on click), document
category, and *Today* / *In progress* on the visits list. The patients list filters apply as soon as they change.

**Why this priority**: P2 is the audit's second pattern; each dropdown costs an extra open-then-pick step and is the
most repeated interaction in the app.

**Independent Test**: register a female patient by clicking *Female* (1 step, nothing preselected). On the chart,
select a tooth and click *Missing*: the status saves without a separate Save. On the Visits page as a doctor, the
*Today* and *In progress* chips are already on and list your open visits.

**Acceptance Scenarios**:

1. **Given** the registration or edit form, **When** it opens, **Then** gender is three buttons (Male, Female,
   Other) with none selected unless a value is stored; clicking the selected one again clears it. (S001-2: 2 → 1)
2. **Given** the Roles page, **When** it opens, **Then** roles are a row of pills and clicking one shows its
   permissions; unsaved-edit markers from 013 are shown on the pills. (S003-2: 4 → 3)
3. **Given** a patient timeline, **When** the user clicks a type chip, **Then** the timeline filters to that type;
   *All* resets it. (S008-7: 2 → 1)
4. **Given** the condition dialog, **When** the user records a condition, **Then** severity is three buttons (Mild,
   Moderate, Severe). (S010-1: 8 → 7)
5. **Given** a selected tooth and a user with chart write access, **When** they click a status button, **Then** the
   tooth's status is saved at once, the chart updates and the tooth stays selected; a refusal shows the server's
   reason and restores the previous status. (S010-2a: 17 → 9)
6. **Given** the upload dialog, **When** the user picks a category, **Then** categories are chips. (part of S012-1)
7. **Given** the Visits page, **When** a provider opens it, **Then** *Today* and *In progress* chips are on; other
   users see them off; toggling them filters the list. (S009-8: 6 → 2)
8. **Given** the Patients list, **When** the user changes the gender or status filter, **Then** the list updates
   immediately; the text search still runs on *Search* / Enter. (S008-8: 3 → 2)

---

### User Story 3 - Right defaults from context (Priority: P2)

Forms start from what the screen already knows: the provider checkbox turns on when the Doctor role is ticked, a
new role's slug is filled from its name, a returning patient's appointment type starts as Follow-up and the booking
source starts as the last one used, the first diagnosis of a visit starts as Primary, today's in-progress visit is
preselected when uploading, and the only draft plan (with its last phase) is preselected when planning teeth.

**Why this priority**: P3 removes silent wrong defaults that users must notice and correct; each saves 1–5 steps on
a frequent task.

**Independent Test**: add a diagnosis to a visit with none: the type is Primary. Book a patient who has a completed
appointment: the type is Follow-up and the source is the one this user chose on their previous booking.

**Acceptance Scenarios**:

1. **Given** the user form, **When** the Doctor role is ticked, **Then** *Provider* turns on; the user can turn it
   off; unticking Doctor does not change it back. (S003-1: 9 → 7)
2. **Given** the new-role dialog, **When** the user types the name, **Then** the slug fills from the name until the
   user edits the slug themselves. (S003-3a: 13 → 12)
3. **Given** the booking dialog for a patient with at least one previous completed appointment or visit, **When** it
   opens, **Then** the type is Follow-up; otherwise New. The source starts as the last source this user chose (on
   any computer), otherwise Walk-in. An explicit type from the caller (e.g. *Book follow-up*) wins. (S007-1a: 12 → 10)
4. **Given** a visit with no active primary diagnosis, **When** the user adds a diagnosis, **Then** the type starts
   as Primary; otherwise Secondary. (S009-3: 5 → 3)
5. **Given** a patient with exactly one in-progress visit today, **When** a document upload starts from the profile
   or the chart, **Then** that visit is preselected; with none or several, *No visit* stays the default. (S012-2:
   12 → 7)
6. **Given** a patient with exactly one draft plan, **When** the user plans teeth from the chart, **Then** that plan
   and its last phase are preselected; with none or several, the current choice (*New plan*) stays. (S011-5: 10 → 6)

---

### User Story 4 - Context carried between screens (Priority: P2)

Screens pass on what the user already entered: sign-in returns to the page where the session expired with the email
filled in, the email moves to *Forgot password*, an expired reset link offers a new one in place, browsers can fill
sign-in fields, the first invalid field gets focus, follow-up dates are one-click chips, the booking dialog can put
the patient on the waitlist with the details already entered, and the appointment dialog shows the patient's alerts
with a link to the profile.

**Why this priority**: P4 removes retyping, a source of both lost time and errors.

**Independent Test**: let a session expire on a patient profile, sign in again: the same profile opens and the email
was already there. In the booking dialog with no free slot, choose *Add to waitlist*: the waitlist entry opens
pre-filled with patient, doctor and date.

**Acceptance Scenarios**:

1. **Given** the sign-in form, **When** the browser offers saved credentials, **Then** it can fill the email and
   password fields (username / current-password hints). (S005-1: 3 → 2)
2. **Given** a session that expired on an in-app page, **When** the user signs in again, **Then** they return to that
   page with the email pre-filled; after an explicit sign-out the email is not pre-filled and the dashboard opens.
   (S005-2: 7 → 2)
3. **Given** an email typed on the sign-in page, **When** the user chooses *Forgot your password?*, **Then** the email
   is already filled; the reset page's new-password fields carry new-password hints. (S005-3a: 11 → 9)
4. **Given** an expired or invalid reset link, **When** the error shows, **Then** it offers *Send a new link* in
   place. (S005-4: 4 → 3)
5. **Given** a form saved with field errors, **When** the errors show, **Then** the first invalid field receives
   focus and is scrolled into view. (S001-1: 6 → 5)
6. **Given** the visit's follow-up field, **When** the user clicks a chip (+1 week, +2 weeks, +1 month, +6 months),
   **Then** the date is set from today. (S009-7: 5 → 4)
7. **Given** the booking dialog with a patient, **When** the user chooses *Add to waitlist*, **Then** the waitlist
   form opens with the patient, doctor and date already filled. (S007-7: 12 → 4)
8. **Given** an appointment dialog, **When** the patient has allergies, chronic conditions or medications, **Then**
   they are shown as alerts with a link to the profile. (S008-5: 5 → 1)

---

### User Story 5 - Act on the row (Priority: P2)

Common actions sit where the item is: one-click *Check in* on today's calendar blocks, *Record* on each open planned
item in the visit's plans card, *Download* and *Edit* on document rows, *Previous* / *Next* (and arrow keys) in the
document viewer, an *Upload document* quick action and the chart's tooth card that open the file picker directly,
*Attach document* in the visit header, Shift-click to pick a range of teeth, a *Complete visit* button that stays in
view, a selection card that scrolls into view after a region filter, and branch rows that switch the managed branch.

**Why this priority**: P5 removes open-act-close round trips on daily lists.

**Independent Test**: on today's calendar, click *Check in* on a Scheduled block: it becomes Checked-in (1 step).
In a visit with an accepted plan, click *Record* on an open item: the procedure form opens pre-filled and linked.

**Acceptance Scenarios**:

1. **Given** today's calendar and a user who may check in, **When** a block is Scheduled or Confirmed, **Then** it
   shows *Check in*, which checks the patient in without opening the dialog. (S007-4: 3 → 1)
2. **Given** a visit whose patient has an active plan with open items, **When** the user clicks *Record* on an item
   in the visit's plans card, **Then** the procedure form opens pre-filled from that item and linked to it.
   (S011-3: 4 → 2)
3. **Given** the documents list, **When** a row is shown, **Then** it has *Download* and, for users who may edit it,
   *Edit*. (S012-4: 4 → 2; S012-7: 8 → 5)
4. **Given** the document viewer opened from a list, **When** the user clicks *Next* / *Previous* or presses the arrow
   keys, **Then** the adjacent document opens; the controls are disabled at the ends and mirrored in Arabic.
   (S012-5: 11 → 7)
5. **Given** the profile's *Upload document* quick action or the chart's tooth card, **When** the user chooses it,
   **Then** the file picker opens directly and the dialog opens with the chosen files; the tooth's document list
   sits above the upload action. (S012-1: 11 → 7; S012-13: 8 → 6)
6. **Given** the teeth picker, **When** the user Shift-clicks a second tooth, **Then** every tooth between the two
   (in the picker's order) is selected. (part of S012-1)
7. **Given** a visit page, **When** the user wants to attach a document, **Then** *Attach document* is in the visit
   header. (S012-10: 11 → 7)
8. **Given** an open visit, **When** the user scrolls, **Then** *Complete visit* stays visible in the page header and
   still asks for confirmation. (S009-5: 3 → 2)
9. **Given** the chart, **When** a region filter selects teeth, **Then** the selection card scrolls into view.
   (S010-4: 7 → 6)
10. **Given** Branch settings with several branches, **When** the user clicks a branch row, **Then** it becomes the
    managed branch and card titles name it. (S006-6: 3 → 1)

---

### User Story 6 - Enter a series once (Priority: P3)

Dialogs used for series offer *Save and add another*: rooms (next name and code filled in), holidays, procedures and
planned procedures. A new treatment plan is created with its first phase, and phases can be added inline. The
provider schedule dialog can copy a day's ranges to the other open days, and new ranges start from the branch
hours.

**Why this priority**: P6 saves the most steps per task but on less frequent set-up work.

**Independent Test**: add Chair 1, then *Save and add another*: the form shows *Chair 2* and the next code; repeat
to Chair 5 in 8 steps. In the provider schedule, set Sunday, then *Copy to other open days*.

**Acceptance Scenarios**:

1. **Given** the room dialog, **When** the user chooses *Save and add another*, **Then** the room is saved and the
   form stays open with the name's and code's trailing number incremented (blank when there is none). (S006-5:
   20 → 8)
2. **Given** the holiday dialog, **When** the user chooses *Save and add another*, **Then** the holiday is saved and
   the form stays open, cleared, with *Repeats yearly* kept. (S006-4a: 49 → 39)
3. **Given** the procedure dialog in a visit, **When** the user chooses *Save and add another*, **Then** the
   procedure is saved, the table refreshes in place and the form reopens empty. (S009-4: 14 → 11)
4. **Given** a new plan, **When** it is created, **Then** it has its first phase; *Add phase* works inline on the
   plan page; the planned-procedure dialog offers *Save and add another*. (S011-1: 34 → 28)
5. **Given** the provider schedule dialog, **When** the user chooses *Copy to other open days* on a day, **Then** the
   chosen open days get the same ranges (nothing is saved until *Save*); a new range starts from the branch's hours
   for that day. (S007-9: 23 → 8)

---

### Edge Cases

- Header search: fewer than 2 characters → no request; a phone fragment under 6 digits matches names and numbers
  only (013 rule); no result → "No patients found"; keyboard: arrows move, Enter opens, Escape closes; like the
  existing quick search it lists the active patients of the user's branch, at most 10.
- Section bar: with no chart, plans or documents access, those entries are absent; the bar mirrors in Arabic.
- Choice buttons are keyboard operable (arrow keys within the group, one tab stop) and announce their state.
- Tooth status on click: while saving, the buttons are disabled; a double click sends one request.
- Defaults never override a value the user already changed or one passed in by the caller.
- "Last source" is remembered per user account; an unknown stored value falls back to Walk-in; if preferences
  cannot be loaded or saved, the form uses the normal default and booking is never blocked.
- A user signed in on two computers who changes the chart notation on one sees it on the other after the next
  sign-in or page load (no live push).
- Two users sharing one computer each get their own notation after signing in: an account with no value adopts the
  browser's old value the first time it signs in there, and from then on the account's value wins.
- In-progress visit / draft plan preselection only when there is exactly one; otherwise the old default.
- Session-expiry return: only to in-app paths; a page the user can no longer open goes to the dashboard.
- Check in on a block: a server refusal shows the reason and leaves the block unchanged; a second click while the
  first is pending does nothing.
- *Record* on a planned item: items already done or cancelled show no *Record*; a doctor sees it only for plans
  they may link procedures to.
- *Save and add another*: a failed save keeps the dialog and values with the field errors; the counter increment
  handles `Chair 9` → `Chair 10` and `R-09` → `R-10`.
- *Copy to other open days*: closed days are not offered; copying replaces the target days' ranges in the form.
- Viewer navigation skips private documents the user cannot see (they are not in the list).
- Shift-click without a previous click selects just the tooth.

## Requirements *(mandatory)*

### Functional Requirements

**Shared (§3)**

- **FR-001** (P2): The design system MUST provide a single-choice control for 2–7 options (optional "none" state,
  keyboard operable, RTL-mirrored, token-styled, in the gallery) and a toggle chip for independent on/off filters;
  every choice in User Story 2 MUST use one of them.
- **FR-002** (S001-1, 6 → 5): After a save returns field errors, the first invalid field MUST receive focus and be
  scrolled into view, on every form that shows field errors.

**Start anywhere (P1 — §7)**

- **FR-003** (S002-1, S008-4, 4 → 2): A header patient search MUST be available on every signed-in page to users
  with patient read access, matching name, patient number and phone in any format as the user types (from 2
  characters), and opening the chosen profile.
- **FR-004** (S008-9, 2 → 1): The patient profile MUST show a section bar that stays in view and jumps to each
  visible section; the placeholder financial cards MUST NOT take the first row.
- **FR-005** (S002-3, 6 → 5): The dashboard MUST offer *New patient* to users who may register patients.
- **FR-006** (S008-1, 11 → 8): Registration MUST offer *Register and book* to users who may also book, opening the
  booking dialog for the new patient.
- **FR-007** (S008-3, 3 → 1): Each possible-duplicate match MUST offer *Book for this patient*, opening the booking
  dialog for that patient in the same tab.

**One click for short choices (P2)**

- **FR-008** (S001-2, 2 → 1): Gender MUST be chosen with buttons, none preselected.
- **FR-009** (S003-2, 4 → 3): The Roles page MUST show roles as pills.
- **FR-010** (S008-7, 2 → 1): The timeline type filter MUST be chips.
- **FR-011** (S010-1, 8 → 7): Condition severity MUST be buttons.
- **FR-012** (S010-2a, 17 → 9): Tooth status MUST be buttons that save on click, without a confirmation step, for
  users with chart write access, confirming each save with a toast naming the tooth and status, keeping the tooth
  selected and showing the server's reason on refusal.
- **FR-013** (S012-1 part): Document category MUST be chips in the upload and edit dialogs.
- **FR-014** (S009-8, 6 → 2): The Visits list MUST offer *Today* and *In progress* chips, on by default for
  providers.
- **FR-015** (S008-8, 3 → 2): Patients-list gender and status filters MUST apply on change.

**Right defaults (P3)**

- **FR-016** (S003-1, 9 → 7): Ticking the Doctor role MUST turn *Provider* on (changeable).
- **FR-017** (S003-3a, 13 → 12): A new role's slug MUST follow its name until the slug is edited.
- **FR-018** (S007-1a, 12 → 10): The booking type MUST start as Follow-up for a patient with a previous completed
  appointment or visit, and the source as the last source this user chose; caller-provided values win.
- **FR-019** (S009-3, 5 → 3): A diagnosis MUST start as Primary when the visit has no active primary diagnosis.
- **FR-020** (S012-2, 12 → 7): Uploads MUST preselect the patient's single in-progress visit of today.
- **FR-021** (S011-5, 10 → 6): Planning teeth MUST preselect the patient's single draft plan and its last phase.

**Carry the context (P4 — §6, §8, §9)**

- **FR-022** (S005-1, 3 → 2): Sign-in fields MUST carry username/current-password autofill hints; reset fields
  new-password hints.
- **FR-023** (S005-2, 7 → 2): After a session expiry, signing in MUST return to the in-app page the user was on with
  the email pre-filled; an explicit sign-out MUST NOT pre-fill.
- **FR-024** (S005-3a, 11 → 9): *Forgot your password?* MUST carry the typed email.
- **FR-025** (S005-4, 4 → 3): An expired or invalid reset link MUST offer requesting a new link in place.
- **FR-026** (S009-7, 5 → 4): The follow-up date MUST offer +1 week, +2 weeks, +1 month and +6 months chips.
- **FR-027** (S007-7, 12 → 4): The booking dialog MUST offer *Add to waitlist* pre-filled with patient, doctor and
  date, to users who may manage the waitlist.
- **FR-028** (S008-5, 5 → 1): The appointment dialog MUST show the patient's allergy, chronic-condition and
  medication alerts and a profile link (for users who may read patients).

**Act on the row (P5 — §5, §8, §9, §10, §11, §16)**

- **FR-029** (S007-4, 3 → 1): Today's Scheduled and Confirmed calendar blocks MUST offer one-click *Check in* to users
  who may check in.
- **FR-030** (S011-3, 4 → 2): Each open planned item in the visit's plans card MUST offer *Record*, opening the
  procedure form pre-filled and linked, where the user may link procedures.
- **FR-031** (S012-4, 4 → 2; S012-7, 8 → 5): Document rows MUST offer *Download*, and *Edit* where permitted.
- **FR-032** (S012-5, 11 → 7): The document viewer MUST offer *Previous* / *Next* and arrow keys across the list it
  was opened from.
- **FR-033** (S012-1, 11 → 7; S012-13, 8 → 6): *Upload document* on the profile and on the tooth card MUST open the
  file picker directly; the tooth card MUST list documents above its upload action; the teeth picker MUST support
  Shift-click ranges.
- **FR-034** (S012-10, 11 → 7): The visit header MUST offer *Attach document*.
- **FR-035** (S009-5, 3 → 2): *Complete visit* MUST stay visible in the visit's header, keeping its confirmation.
- **FR-036** (S010-4, 7 → 6): The selection card MUST scroll into view after a region filter selects teeth.
- **FR-037** (S006-6, 3 → 1): Clicking a branch row MUST make it the managed branch; card titles MUST name it.

**Enter a series once (P6 — §5, §8, §9, §11)**

- **FR-038** (S006-5, 20 → 8): The room dialog MUST offer *Save and add another*, incrementing the trailing number
  of name and code.
- **FR-039** (S006-4a, 49 → 39): The holiday dialog MUST offer *Save and add another*.
- **FR-040** (S009-4, 14 → 11): The procedure dialog MUST offer *Save and add another*.
- **FR-041** (S011-1, 34 → 28): A new plan MUST be created with its first phase; phases MUST be addable inline; the
  planned-procedure dialog MUST offer *Save and add another*.
- **FR-042** (S007-9, 23 → 8): The provider schedule dialog MUST offer *Copy to other open days*, and a new range
  MUST start from the branch hours of that day.

**Cross-cutting (§20, i18n, design system)**

- **FR-043**: Every shortcut MUST be offered only to roles whose §20 grants allow the action it replaces, and MUST
  change no server rule, permission or stored default.
- **FR-044**: Every new text MUST exist in English and Arabic, and every new control MUST use design tokens and
  mirror in Arabic.

**Per-user preferences (§6, MVP v1.6)**

- **FR-045**: Each user MUST have a preferences record that only they can read and change, holding the remembered
  choices: last booking source, dental chart notation (Universal / FDI / Palmer) and chart work view (Existing /
  Planned / Both). Values MUST be validated against these keys and their allowed values; a missing or invalid value
  MUST fall back to the normal default. Changes are audited like any other write.
- **FR-046**: The chart notation and chart work view MUST follow the signed-in user on any computer. When the account
  has no value yet and the browser has one from before this feature, the browser value MUST be copied to the account
  once. A change made in one open view MUST apply to the other views of the same session at once (as 013's shared
  notation does).
- **FR-047**: If preferences cannot be loaded or saved, every screen MUST keep working with the current or default
  value, and a save failure MUST NOT block the action that triggered it.

### Key Entities

- **User preferences** (new, per user account): a small set of named remembered choices — last booking source,
  chart notation, chart work view — owned by and visible only to that user.
- The page and email to return to after a session expiry are kept only in the browser until the next sign-in
  (they exist before the user is signed in, so they cannot live in the account).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For each of the 43 step items owned by 014, a recount of the task meets or beats the audit's *Next*
  step count (43 of 43).
- **SC-002**: A patient's profile is reachable from any page in 2 steps by name, number or any phone format.
- **SC-003**: A typical visit (checked-in appointment → notes, 1 diagnosis, 2 procedures → Complete) takes at most
  21 steps, down from 28.
- **SC-004**: Setting up 5 rooms takes at most 8 steps and 12 holidays at most 39.
- **SC-005**: No shortcut is shown to a role or in a state where the server refuses the action (0
  offered-then-refused actions across the tested flows), and the existing server test suite passes unchanged.
- **SC-006**: Every choice listed in User Story 2 is a one-click choice, operable by keyboard and mirrored in Arabic.
- **SC-007**: All new text is available in English and Arabic, and the design-system guards (tokens, gallery,
  locale parity) pass.

## Assumptions

- "Returning patient" means at least one earlier appointment or visit with status completed.
- Remembered values (last booking source, chart notation, chart work view) are per user account (clarified); the
  session-expiry return page and email stay in the browser because the user is not signed in at that point. The
  interface language also stays per browser: it is chosen before signing in, on the sign-in card.
- The header search reuses the existing patient quick search and its permission; every role with patient read
  access sees it (clarified), including the accountant.
- Tooth status saves on click with no confirmation step (clarified); the previous status is one click away and every
  change is audited.
- *Record* opens the procedure form (it does not record silently) so the price, tooth and surfaces are confirmed.
- Chips replace dropdowns where the options are fixed and 2–7 long, plus the short data-driven lists the audit names
  (role pills, timeline types), which wrap onto more lines when needed; other long or data-driven lists stay
  dropdowns.
- The step counts and start screens are the audit's; recounts use its method.
