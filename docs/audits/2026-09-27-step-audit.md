# Clinic Step Audit — features 001–012 (2026-09-27)

> Transcribed from the published artifact *Clinic Step Audit*, 27 Sep 2026. It is the source that features
> **013-audit-bug-fixes**, **014-workflow-shortcuts** and **015-workflow-power-tools** implement. The IDs are
> stable: specs, tasks and `/speckit-analyze` cite them. Each bug and step item has **exactly one owning
> feature** in the *Owner* column.

## Method

- **1 step** is one click, key press, drag or typed field. Scrolling past a whole section counts as one step,
  and a file dialog counts as two (pick the file, then Open).
- Reaching a patient's profile costs **4 steps** (Patients → type → Enter → View profile) and is not counted
  per task.
- Items marked **◇** depend on screen size and were not measured in a browser.
- Counts were derived from the code and nothing was timed. File references are relative to `client/src`
  unless they name a server module. Story codes such as `US1-6` mean scenario 6 of user story 1 in that
  feature's `spec.md`.
- One subagent traced each feature, and the main agent re-checked every bug against the code. Totals: 84
  tasks, **50 confirmed bugs (7 high)**, and 7 cross-cutting patterns.

## Recommended order (from the audit)

1. Fix the high-severity bugs. They break a daily task or lose or corrupt data (→ 013).
2. Apply patterns 1–3: one place to start, one click for short choices, and right defaults. They are
   client-only and cut steps almost everywhere (→ 014).
3. Fix the medium bugs of each feature (→ 013).
4. Take the larger step reductions as their own feature: drag to reschedule, bulk tooth status and inline
   registration (→ 015).

## Bugs (50)

Severity: **H** high · **M** medium · **L** low.

### 001 Foundation hardening

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B001-1 | M | Arabic users see raw English browser text on the crash screen | It prints the runtime message; the translated text appears only when that message is empty | `components/ErrorBoundary.tsx:36` | 001 US4-2 | 013 |
| B001-2 | L | Skipping gender saves the patient as male | The form starts with Male selected | `pages/AddPatient.tsx:31` | Data quality | 013 |
| B001-3 | L | The crash screen uses raw colour classes | `bg-white`/`shadow` instead of design tokens; the token test doesn't scan this file | `components/ErrorBoundary.tsx:33` | Constitution IV | 013 |

### 002 Design system adoption

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B002-1 | M | No language switch on the sign-in, forgot-password or reset pages | A first-time user whose browser reports English can't switch these pages to Arabic | `layout/AuthLayout.tsx` | 001 US4 | 013 |

### 003 Users, roles and permissions

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B003-1 | M | Unsaved permission edits are dropped without warning | Edits are kept for one role at a time. Editing role A, switching to B and changing a cell silently discards A's changes; leaving the page does the same | `pages/AdminRoles.tsx:58`, `:102-106` | Usability | 013 |

### 004 Audit log

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B004-1 | M | No Description column | Each entry's description is fetched but never shown, so an admin can't tell which patient or user an entry is about | `pages/AdminAuditLog.tsx:172-227`, `api/audit-logs.ts:20` | 004 US2-1 | 013 |
| B004-2 | M | No way to open an entity's history | `forEntity`/`forUser` exist in the API client but no page calls them | `api/audit-logs.ts:48-52` | 004 US2 | 013 |
| B004-3 | L | Old results stay on screen until Apply | Draft and applied filters are separate, so the table can show results that don't match the visible filters | `pages/AdminAuditLog.tsx:59-60` | Usability | 013 |

### 005 Sign-in and sessions

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B005-1 | M | *Sign out of all devices* has no button | The auth context supports it, but its only caller signs out of this device only | `layout/Sidebar.tsx:17-20`, `context/AuthContext.tsx:46` | 005 US1 | 013 |

### 006 Branches, rooms, hours, holidays

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B006-1 | M | A failed delete shows no error | The page copies the error banner before React has updated it, so the alert stays empty and the dialog closes as if nothing happened | `pages/AdminBranchSettings.tsx:205-208` | Error handling | 013 |
| B006-2 | M | Holidays list past dates first | The client loads every holiday and the server sorts oldest first | `pages/AdminBranchSettings.tsx:88`, `holiday.repository.ts:7` | 006 edge case (upcoming first) | 013 |
| B006-3 | M | A deleted room is a dead end | Inactive rooms are hidden with no way to show them, and re-adding the same code fails because the check includes inactive rooms | `pages/AdminBranchSettings.tsx:88`, `room.repository.ts:17-18` | Usability | 013 |
| B006-4 | L | The main-branch box can be unticked on the main branch | The server correctly refuses, but the form offers an action that always fails | `pages/AdminBranchSettings.tsx:477` | 006 US2-2 | 013 |
| B006-5 | L | The branch selector shows the English name in Arabic | The table uses the Arabic name; the selector doesn't | `pages/AdminBranchSettings.tsx:302`, `:268` | Translation | 013 |

### 007 Appointments and waitlist

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B007-1 | **H** | Booking from a patient's profile never loads slots | The dialog opens before the doctor list has loaded and never picks it up afterwards. A doctor appears selected, but nothing is, so no slots appear and Book stays disabled until the user picks another doctor and switches back. *Book follow-up* on the visit uses the same path | `pages/Appointments.tsx:45-49`, `components/appointments/BookAppointmentDialog.tsx:50-56`, `:182-189` | 007 US1, FR-009 | 013 |
| B007-2 | **H** | *Check in* is offered on unconfirmed appointments and always fails | The dialog shows Check in for Scheduled appointments, but §8 allowed only Scheduled → Confirmed/Cancelled/No-show, so the server answers 409. The client test mocks the call, so it passes. **Owner decision 2026-09-27: amend §8 to allow Scheduled → Checked-in (MVP v1.5)** | `components/appointments/AppointmentDialog.tsx:117`, `appointment.constants.ts:11` | 007 FR-004, US2-1 | 013 |
| B007-3 | M | No list view | The spec requires a list filtered by date, doctor, room, patient and status. Only the day and week grids exist, and the list API is unused | `pages/Appointments.tsx`, `api/appointments.ts:99` | 007 US3, FR-009 | 013 |
| B007-4 | M | Doctors can't set their own schedule | The only entry point is Admin → Users, which doctors can't open. The server lets providers edit their own schedule | `pages/AdminUsers.tsx:266-270`, `provider.routes.ts:16` | 007 US5 | 013 |
| B007-5 | M | The follow-up date is dropped | *Book follow-up* passes the date, but the Appointments page reads only the patient | `pages/Encounter.tsx:188`, `pages/Appointments.tsx:46` | 009 follow-up | 013 |
| B007-6 | L | "Today" is wrong between midnight and 03:00 | `today()` uses the UTC date, so at UTC+3 the calendar opens on yesterday just after midnight | `pages/Appointments.tsx:17`, `components/appointments/BookAppointmentDialog.tsx:23` | Time zones | 013 |

### 008 Patients and profile

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B008-1 | **H** | Phone search misses local vs international formats | Search does a plain *contains* match and the duplicate check strips punctuation only, so `0501234567` and `+966501234567` never match, although the code comment says they do | `patient.service.ts:57-62`, `patient.repository.ts:75` | 008 US2-1, edge case 1 | 013 |
| B008-2 | **H** | No way to edit a patient | The API client's update call is unused and there is no edit route, so allergies captured at registration can never be corrected in the app | `api/patients.ts:159`, `App.tsx:50-52` | §7 patient CRUD | 013 |
| B008-3 | M | The duplicate warning doesn't flag inactive patients | The server returns each match's status; the warning shows name, number and phone only | `pages/AddPatient.tsx:121-127` | 008 edge case | 013 |
| B008-4 | M | Status filter *All* shows active patients only | *All* sends no status and the server then defaults to active | `pages/PatientsList.tsx:145`, `patient.repository.ts:60` | 008 US2 | 013 |
| B008-5 | L | Alert icons are built but never shown | — | `pages/PatientProfile.tsx:110-113`, `:143-148` | Cosmetic | 013 |

### 009 Visits (encounters)

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B009-1 | **H** | Unsaved clinical notes are silently lost | Saving a diagnosis or procedure reloads the visit and overwrites the notes with the server copy. Complete never sends pending notes, so unsaved text stays on screen read-only and is gone after a reload. *Book follow-up* leaves without saving the follow-up | `pages/Encounter.tsx:57-58`, `:130-143`, `:188` | 009 US1-4, US1-5 | 013 |
| B009-2 | M | Doctors see *Reopen* | Reopen shows for anyone who can update visits, which includes doctors for their own; they get a 403 after confirming | `pages/Encounter.tsx:255`, server `config/permissions.ts:66` | 009 US1-7 | 013 |
| B009-3 | M | Every diagnosis or procedure save swaps the page for a skeleton | The layout jumps and the scroll position is lost | `pages/Encounter.tsx:52`, `:80-89` | Usability | 013 |
| B009-4 | M | *Start visit* on an appointment that already has a visit shows only an error | The server returns the existing visit's id, but the client doesn't open it | `components/appointments/AppointmentDialog.tsx:96-98` | 009 US1-3 | 013 |
| B009-5 | M | No way to cancel a procedure | The procedure dialog never sends a status, and the row only offers Edit | `components/encounters/ProcedureDialog.tsx`, `pages/Encounter.tsx:402` | 009 US2-7 | 013 |
| B009-6 | M | Owners and admins who aren't providers are offered visit actions they can't use | They see Start visit, New encounter and Complete visit, then get "providers only". The seeded owner isn't a provider | `components/appointments/AppointmentDialog.tsx:105`, `pages/PatientProfile.tsx:202`, `encounter.service.ts:86` | 009 US1-6 | 013 |
| B009-7 | M | *New encounter* on the profile always creates a walk-in | For a patient with a checked-in appointment, that appointment is never completed | `pages/PatientProfile.tsx:212` | 009 US1 | 013 |
| B009-8 | L | *Start* and *Start visit* both appear on checked-in appointments | The two buttons are easy to confuse, and saving a follow-up shows no confirmation | `components/appointments/AppointmentDialog.tsx:106`, `:124`, `pages/Encounter.tsx:113-128` | Wording | 013 |

### 010 Dental chart

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B010-1 | **H** | The procedure's tooth field ignores the chart's notation | It always takes Universal numbers. A dentist working in FDI who types 24 (upper-left first premolar) records Universal 24, a lower incisor | `components/encounters/ProcedureDialog.tsx:246` | Patient safety; FR-026 covers the chart only | 013 |
| B010-2 | M | Saving one condition closes the tooth panel and blanks the chart | The reload clears the selection and swaps the chart for a skeleton, taking the tooth's documents card with it. The spec clears the selection only after bulk adds | `components/dental/DentalChartSection.tsx:106-112`, `:306` | 010 FR-029 | 013 |
| B010-3 | L | The chart type can't be chosen when starting a chart | The client sends no body, although the API accepts a chart type | `components/dental/DentalChartSection.tsx:135`, `api/dental.ts:142` | 010 US1-4 | 013 |
| B010-4 | L | A refused status change shows "unexpected error" | The server's translated reason is discarded | `components/dental/ToothPanel.tsx:68-69` | Error messages | 013 |

### 011 Treatment plans

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B011-1 | M | Items can't be cancelled outside draft | Rows offer Complete, Edit and Remove (draft only); *Cancel item* appears only in the superseded-items alert | `pages/TreatmentPlan.tsx:340-352` | 011 US2-5, FR-011, FR-028 | 013 |
| B011-2 | M | No way to set the plan discount | The API accepts it, but the plan form has no field, so the Discount card always shows 0 | `components/treatment-plans/PlanFormDialog.tsx:92-102` | 011 FR-010, US1-6 | 013 |
| B011-3 | M | Phases can't be reordered | The server accepts a sort order; the plan page has no control for it | `pages/TreatmentPlan.tsx` | 011 US1-3, FR-010 | 013 |
| B011-4 | M | The plans list has no patient filter | The page reads `?patient_id=` from the URL, but nothing links there and there is no control | `pages/TreatmentPlans.tsx:24` | 011 US4-2, FR-021 | 013 |
| B011-5 | L | The UI offers edits that the server refuses | Phase Edit shows on presented and accepted plans for users who need approval; the server refuses after the form is filled | `pages/TreatmentPlan.tsx:284`, `treatment-plan.service.ts:614` | 011 edit policy | 013 |
| B011-6 | L | Accept and Complete dialogs submit with *Save* | — | `components/treatment-plans/AcceptPlanDialog.tsx:52`, `CompleteItemDialog.tsx:52` | Wording | 013 |

### 012 Patient documents

| ID | Sev | Bug | Details | Where | Against | Owner |
|---|---|---|---|---|---|---|
| B012-1 | **H** | The upload dialog hides failed files and confirms nothing | It closes as soon as one file succeeds. A file the server refuses, such as a renamed `.exe`, is never shown; *Retry failed* can't be reached; receptionists get no confirmation | `components/documents/DocumentUploadDialog.tsx:149`, `PatientDocumentsSection.tsx:155-159`, `EncounterDocumentsCard.tsx:73-76`, `ToothDocumentsCard.tsx:75-78` | 012 US1-6, US1-9, FR-006a | 013 |
| B012-2 | M | X-rays uploaded from the chart during a visit aren't linked to it | The chart knows the visit, but the tooth card doesn't receive it | `components/dental/DentalChartSection.tsx:274` | 012 US4, §22 step 15 | 013 |
| B012-3 | M | The documents list has no Type or Teeth column | — | `components/documents/PatientDocumentsSection.tsx:118-139` | 012 US2-1 | 013 |
| B012-4 | L | Archive and Restore toasts show the button label | They say *Archive*/*Restore* instead of *Document archived*/*Document restored* | `components/documents/DocumentViewer.tsx:91`, `:103` | Wording | 013 |
| B012-5 | L | *Retry failed* re-sends files that can never succeed | It compares a translated message with a key prefix, so files rejected by the local size or type check are retried too | `components/documents/DocumentUploadDialog.tsx:153` | Upload queue | 013 |
| B012-6 | L | Teeth are shown in Universal even when the chart uses FDI or Palmer | The profile's documents list and timeline viewer aren't given the chart's notation | `pages/PatientProfile.tsx:312`, `:316-320` | 012 US6-4 | 013 |
| B012-7 | L | Changes in one documents view don't refresh the others | Archiving from the timeline's viewer leaves the Documents list stale; uploads from the tooth card don't refresh the list or the timeline | `pages/PatientProfile.tsx:316-320`, `components/documents/ToothDocumentsCard.tsx:75-78` | 012 US5-4 | 013 |

## Known issues folded into 013 (from `docs/status-report.md` §5, not in the audit)

| ID | Issue | Owner |
|---|---|---|
| K1 | `POST /patients/search` is recorded in the audit log as *create patient*, with the caller's user id as `entity_id` | 013 |
| K2 | Success toasts raised from inside a modal render under the native `<dialog>` backdrop, dimmed and not clickable until the modal closes | 013 |
| K3 | The Arabic label for `periodontitis` is «التهاب اللثة» (gingivitis); the precise term is «التهاب دواعم السن» | 013 |
| K4 | `Appointments.test.tsx` "locks a doctor to their own calendar" is timing-sensitive under CPU load | 013 |

## Patterns

| ID | Pattern | From | To | Where | Owner |
|---|---|---|---|---|---|
| P1 | One place to start | Long pages scrolled from the top; patient search only on the Patients page | Patient search in the header on every page, and a sticky section bar on the profile | 002, 008, 010, 011, 012 | 014 |
| P2 | One click for short choices | Dropdowns for 2–7 options: open, then pick | Buttons or chips | 001 gender · 003 roles · 008 timeline filter · 010 severity and status · 012 category | 014 |
| P3 | Right defaults instead of silent wrong ones | Gender Male, provider No, diagnosis Secondary, appointment New and Walk-in, document Other, plan New, no visit | Presets from context: returning patient, Doctor role, first diagnosis, today's open visit, the draft plan | 001, 003, 007, 009, 011, 012 | 014 |
| P4 | Carry the context forward | Retyping what the screen already knows | Pre-fill from where the user came from | 005, 007, 009, 010, 011, 012 | 014 (small items) / 015 (S010-3, S011-2) |
| P5 | Act on the row | Open a dialog, act, close it | Row and calendar-block actions | 004, 007, 011, 012 | 014 |
| P6 | Enter a series once | Reopen the dialog for every day, room, holiday or item | *Copy to…*, *Save and add another*, date ranges | 006, 007, 009, 011 | 014 (small) / 015 (hours, holiday ranges) |
| P7 | Keep the user's place | The whole page or chart reloads after each save | Refresh only what changed | 009 visit page · 010 dental chart | 013 (B009-3, B010-2) |

## Step items (84 tasks traced)

Columns: **Now → Next** gives the step count today and the proposed count ("n/p" means not possible today).
**Spec** marks a proposal that the audit flagged as a spec change. *Minimal* rows are already optimal and have no
owner.

### 001 Foundation hardening

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S001-1 | Errors | Fix an Add-patient form rejected with 2 field errors ◇ | Add patient, after Save | 6 → 5 | Errors shown, nothing focused → focus and scroll to the first invalid field | S | 014 |
| S001-2 | US5-1 | Record a female patient's gender | Add patient | 2 → 1 | Dropdown preset to Male → three buttons, none preset (preset removed by B001-2) | S–M | 014 |
| S001-3 | US4 | Recover from an app crash | Crash screen | 1 → 1 | *Minimal* | — | — |

### 002 Design system adoption

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S002-1 | US2 | Open a patient's profile | Any page | 4 → 2 | Search only on the Patients page → patient search in the top header on every page | M | 014 |
| S002-2 | US4 | Switch to Arabic before signing in | Sign-in page | 4 → 1 | No toggle on sign-in pages → toggle on the sign-in card (= B002-1) | S | 013 |
| S002-3 | US2 | Register a patient from the dashboard | Dashboard | 6 → 5 | Placeholder dashboard → *New patient* action on the dashboard | S | 014 |
| S002-4 | US2 | Switch language while signed in | Any page | 1 → 1 | *Minimal* | — | — |

### 003 Users, roles and permissions

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S003-1 | US2 | Create a doctor who sees patients | Users | 9 → 7 | Provider Yes/No preset to No → checkbox that turns on when Doctor is ticked | S | 014 |
| S003-2 | US3-3 | Grant or revoke one permission on a role | Roles & permissions | 4 → 3 | Role dropdown → a row of role pills | S | 014 |
| S003-3a | US3-4 | Create a Lab Tech role with 8 permissions (slug) | Roles & permissions | 13 → 12 | Slug typed by hand → slug filled from the name | S | 014 |
| S003-3b | US3-4 | Create a Lab Tech role with 8 permissions (copy) | Roles & permissions | 12 → 8 | Role starts empty → optional *Copy permissions from* (empty stays the default) | M, **Spec** | 015 |
| S003-4 | US2-2 | Change a user's roles | Users | 4 → 4 | *Minimal* | — | — |

### 004 Audit log

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S004-1 | US2-2 | Show only updates to patients | Audit log | 5 → 4 | Filters wait for Apply → apply on change and stay in the URL (= B004-3) | S | 013 |
| S004-2 | US2 | Open the full history of one patient or user | An audit entry | n/p → 1 | Type + 8 id characters → *History* link (= B004-2) | S–M | 013 |
| S004-3 | US2-3 | See what changed in one entry | Audit log | 1 → 1 | *Minimal* | — | — |

### 005 Sign-in and sessions

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S005-1 | US1 | Sign in ◇ | Sign-in page | 3 → 2 | No autocomplete hints → username and current-password hints | S | 014 |
| S005-2 | US2 | Sign back in after the session expires on a profile | Sign-in page | 7 → 2 | Always lands on the dashboard → returns to the page you were on, email pre-filled | S | 014 |
| S005-3a | US3 | Reset a forgotten password (carry-over) | Sign-in page | 11 → 9 | Retype the email → email carried to *Forgot password*; new-password hints for the password manager | S | 014 |
| S005-3b | US3-3 | Reset a forgotten password (signed in after) | Reset page | 9 → 6 | Sign in again after the reset → signed in after the reset | M, **Spec** | 015 |
| S005-4 | US3 | Recover from an expired reset link | Reset page error | 4 → 3 | Back to login, then *Forgot password* → request a new link inside the error | S | 014 |
| S005-5 | US1 | Sign out of every device | Any page | n/p → 2 | Only *Sign out* → menu with *Sign out* and *Sign out of all devices* (= B005-1) | S | 013 |
| S005-6 | US1 | Sign out | Any page | 1 → 1 | *Minimal* | — | — |

### 006 Branches, rooms, hours, holidays

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S006-1 | US1 | Set a split-shift week, Sunday to Thursday ◇ | Branch settings | 46 → 16 | Every range typed for every day → *Copy to…* other days | M | 015 |
| S006-2 | US1 | Move closing time from 20:00 to 21:00 on 5 days | Branch settings | 31 → 5 | Delete and re-add each range → click a range to edit it, with *apply to all days with this range* | S–M | 015 |
| S006-3 | US2 | Add a 4-day Eid holiday | Branch settings | 17 → 6 | One dialog per day → optional *To* date that creates one row per day | S–M, **Spec** | 015 |
| S006-4a | US2 | Enter a year of holidays (12 dates) — series | Branch settings | 49 → 39 | Dialog reopened per date → *Save and add another* | S | 014 |
| S006-4b | US2 | Enter a year of holidays — copy | Branch settings | 49 → 4 | Typed per branch → copy from another branch | M, **Spec** | 015 |
| S006-5 | US1 | Add 5 chairs, Chair 1–5 | Branch settings | 20 → 8 | Dialog reopened per room → *Save and add another* with the next name and code filled in | S | 014 |
| S006-6 | US1 | Switch the branch being managed ◇ | Branch settings | 3 → 1 | Separate selector card → click the branch row; card titles name the branch | S | 014 |
| S006-7 | US1-5 | Restore a room deleted by mistake | Branch settings | n/p → 2 | Deleted rooms disappear → *Show inactive*, then *Reactivate* (= B006-3) | S | 013 |

### 007 Appointments and waitlist

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S007-1a | US1 | Book a returning patient (defaults) | Appointments | 12 → 10 | Type preset to New, source to Walk-in → Follow-up for returning patients; last source remembered | S | 014 |
| S007-1b | US1 | Book a returning patient at Dr X's next free slot | Appointments | 10 → 8 | Search day by day → *Next available* | M | 015 |
| S007-2 | US1 | Same booking from the patient's profile | Patient profile | 11 → 5 | A doctor looks chosen but no slots load → fixed (= B007-1); *Next available* via S007-1b | S | 013 |
| S007-3 | US1 | Book from an empty calendar cell | Appointments | 9 → 5 | Every cell looks bookable → cells outside the doctor's hours shaded; only real slots preselected | M | 015 |
| S007-4 | US2-1 | Check in a patient who has arrived | Appointments | 3 → 1 | Open the appointment → one-click *Check in* on today's blocks, including unconfirmed ones (transition added by 013) | S / M | 014 |
| S007-5 | US3 | Find one patient's appointment on a busy day | Appointments | scan → 1 | No search → list view with a patient filter (= B007-3) | M | 013 |
| S007-6 | US2 | Reschedule an appointment | Appointments | 6 → 2 | Dialog: date → slot → submit → close → drag the block to a new cell, then confirm | L | 015 |
| S007-7 | US4 | Waitlist a patient when no slot is free | Booking dialog | 12 → 4 | Cancel, open Waitlist, re-enter → *Add to waitlist* in the booking dialog, pre-filled | S | 014 |
| S007-8 | US4 | Book a waitlisted patient | Waitlist | 12 → 3 | Book separately, then *Mark booked* → *Book* on the entry that marks it booked when done | S–M, **Spec** | 015 |
| S007-9 | US5 | Weekly schedule for a new doctor, two ranges a day | Admin → Users | 23 → 8 | Every day built by hand from 09:00–13:00 → *Copy to other open days*; new ranges start from branch hours | S | 014 |
| S007-10 | US2 | Mark a no-show | Appointments | 3 → 3 | *Minimal* | — | — |
| S007-11 | US2 | Start a visit (doctor) | Appointments | 2 → 2 | *Minimal* | — | — |

### 008 Patients and profile

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S008-1 | US1 | Register a walk-in and book them | Dashboard (receptionist) | 11 → 8 | Register, land on profile, then book → *Register and book*; *Add patient* on the dashboard; gender as buttons | S | 014 |
| S008-2 | US1 | New walk-in discovered while booking at the calendar | Booking dialog | dead end → inline | Cancel, register, start again → register inside the booking dialog | M | 015 |
| S008-3 | US1-3 | Duplicate warning shows the patient already exists | Add patient | 3 → 1 | Link opens a new tab → *Book for this patient* on the warning, same tab | S | 014 |
| S008-4 | US2-1 | Find a returning patient by phone | Any page | 4 → 2 | Patients-page search, misses formats → header search as you type (normalisation fixed by B008-1) | M | 014 |
| S008-5 | US3 | Check allergies from the calendar | Appointments | 5 → 1 | Appointment shows name and phone only → allergy/condition/medication alerts and a profile link in the appointment | S–M | 014 |
| S008-6 | §7 | Record a newly reported allergy or fix a phone typo | Patient profile | n/p → 3 | No edit screen → *Edit patient* reusing the registration form (= B008-2) | M | 013 |
| S008-7 | US3 | Filter the timeline to one type | Patient profile | 2 → 1 | Dropdown → type chips | S | 014 |
| S008-8 | US2 | Filter the patients list by gender or status | Patients | 3 → 2 | Filters wait for Search → apply as they change (Search stays for the text box) | S | 014 |
| S008-9 | US3 | Reach plans, chart or documents on the profile ◇ | Patient profile | 2 → 1 | 1–3 scrolls → sticky section bar; placeholder billing cards off the first row | S–M | 014 |
| S008-10 | US3 | Check allergies on the profile or visit page | Profile or visit | 0 → 0 | *Minimal* | — | — |

### 009 Visits (encounters)

A typical visit today, from the checked-in appointment to Complete with notes, 1 diagnosis and 2 procedures,
takes 28 steps. The proposals bring it to 21.

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S009-1 | US1 | Start the visit from a checked-in appointment | Appointments | 2 → 2 | *Minimal* | — | — |
| S009-2 | US1-4 | Record the complaint and notes | Visit page | 4 → 3 | Unsaved text lost when anything else saves → other saves and Complete keep and save pending notes (= B009-1) | S | 013 |
| S009-3 | US2 | Add the primary diagnosis | Visit page | 5 → 3 | Type preset to Secondary → Primary when the visit has no diagnosis yet | S | 014 |
| S009-4 | US2 | Add two procedures ◇ | Visit page | 14 → 11 | Save, skeleton, scroll, reopen → *Save and add another* (table-only refresh by B009-3) | S–M | 014 |
| S009-5 | US1 | Complete the visit ◇ | Visit page | 3 → 2 | Button at the top of the left column → sticky button in the page header, confirmation kept | S | 014 |
| S009-6 | US1-3 | Resume a visit from its in-progress appointment | Appointments | 7 → 2 | Error banner → open the existing visit (= B009-4) | S | 013 |
| S009-7 | US4 | Set a follow-up and book it | Visit page | 5 → 4 | Save, then *Book follow-up* → date chips +1 wk, +2 wk, +1 mo, +6 mo (saving first is B009-1) | S | 014 |
| S009-8 | US3 | Find my open visits today | Visits | 6 → 2 | Empty filters → *Today* and *In progress* chips, preset for providers | S | 014 |
| S009-9 | US2-7 | Cancel a procedure recorded by mistake | Visit page | n/p → 3 | Only Edit → *Cancel procedure* with confirmation (= B009-5) | S–M | 013 |

### 010 Dental chart

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S010-1 | US2-2 | Record moderate caries on surfaces O and M of tooth 30 | Patient profile | 8 → 7 | Severity dropdown → three severity buttons (tooth staying selected is B010-2) | S | 014 |
| S010-2a | US2-1 | Mark 4 teeth as missing — per tooth ◇ | Patient profile | 17 → 9 | Status list, then Save → status buttons that save on click | S | 014 |
| S010-2b | US2-1 | Mark 4 teeth as missing — bulk | Patient profile | 9 → 7 | Per tooth → *Set status* for all selected teeth | M, **Spec** | 015 |
| S010-3 | US7-2 | Record a filling on tooth 14 during a visit | Visit page | 8 → 6 | Add procedure, retype the tooth → *Treat* on the condition opens a pre-filled procedure | M, **Spec** | 015 |
| S010-4 | US5 | Record calculus on the 6 lower front teeth ◇ | Profile, chart visible | 7 → 6 | Region filter, then scroll → selection card scrolls into view after a region filter | S | 014 |
| S010-5 | US1-4 | Start a chart with a non-default type | Profile, no chart | 6 → 4 | Initialise, then Settings → type picker next to *Initialise*, preset by age (= B010-3) | S | 013 |
| S010-6 | US2-5 | Mark a condition treated | Profile, chart visible | 3 → 3 | *Minimal* | — | — |

### 011 Treatment plans

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S011-1 | US1 | Build a 2-phase plan with 4 procedures and present it | Patient profile | 34 → 28 | Plan, then first phase separately; one dialog per item → first phase created with the plan; inline *Add phase*; *Save and add another* | S | 014 |
| S011-2 | US2 | Patient accepts in writing and the signed form is filed | Plan page | 13 → 6 | Accept, then upload on the profile → choosing *Signed* shows a file picker that uploads a consent form | M, **Spec** | 015 |
| S011-3 | US3 | Complete a planned procedure during a visit | Visit page | 4 → 2 | Add procedure → *From treatment plan* → pick → *Record* on each open item in the visit's plans card | S–M | 014 |
| S011-4 | US7 | Plan one procedure on a single tooth from the chart | Patient profile | 7 → 5 | *Plan procedure* only for multi-select → *Plan* on the single-tooth panel | M, **Spec** | 015 |
| S011-5 | US7 | Add one service on several teeth to the existing draft plan | Patient profile | 10 → 6 | Plan and phase preset to New → preset to the only draft plan and its last phase | S | 014 |
| S011-6 | US2-5 | Cancel one item after acceptance (owner or admin) | Plan page | n/p → 2 | No Cancel action → *Cancel item* row action, with confirmation (= B011-1) | S | 013 |
| S011-7 | US2 | Patient accepts verbally | Plan page | 2 → 2 | *Minimal* | — | — |

### 012 Patient documents

| ID | Story | Task | Start | Now → Next | From → To | Effort | Owner |
|---|---|---|---|---|---|---|---|
| S012-1 | US1 | Upload one X-ray tagged with teeth 13–15 | Patient profile (doctor) | 11 → 7 | Scroll, Upload, Choose files, category dropdown, one click per tooth → *Upload document* quick action opens the picker; category chips; Shift-click for a range of teeth | S–M | 014 |
| S012-2 | US1-8 | Upload 8 intraoral photos, teeth 8 and 9, linked to today's visit | Patient profile | 12 → 7 | Visit list starts on *No visit* → today's in-progress visit preselected | S | 014 |
| S012-3 | US1-6 | Receptionist uploads a signed consent form | Patient profile (receptionist) | 8 → 5 | Dialog closes silently → toast names the file and category (= B012-1) | S | 013 |
| S012-4 | US2 | Download a DICOM file | Patient profile | 4 → 2 | Download only inside the viewer → download icon on each row | S | 014 |
| S012-5 | US2 | Look through 5 X-rays one after another | Patient profile | 11 → 7 | Open and close each → *Previous*/*Next* in the viewer plus arrow keys | S | 014 |
| S012-6 | US2-1 | See which teeth each of 5 X-rays shows | Patient profile | 11 → 1 | Teeth shown only in the viewer → Teeth and Type columns (= B012-3) | S | 013 |
| S012-7 | US3 | Correct a document's category and title | Patient profile | 8 → 5 | Viewer → Edit → close viewer → *Edit* on the row | S | 014 |
| S012-8 | US3-4 | Archive a duplicate upload | Patient profile | 5 → 2 | Confirmation step → *Undo* toast | M, **Spec** | 015 |
| S012-9 | US3-7 | Restore a document archived by mistake | Patient profile | 5 → 1 | Viewer round-trip → *Undo*, or *Restore* on the row | M, **Spec** | 015 |
| S012-10 | US4 | Attach an X-ray (teeth 13–15) from the visit page | Visit page | 11 → 7 | Card below everything → *Attach document* in the visit header | S | 014 |
| S012-11 | US4 | Attach an X-ray for tooth 14 from the chart during a visit ◇ | Visit page | 10 → 6 | Visit picked by hand → visit passed through the chart and pre-linked (= B012-2) | S | 013 |
| S012-12 | US6 | Find the X-rays of tooth 30 ◇ | Patient profile (doctor) | 4 → 3 | Click teeth until one has images → marker on teeth with X-rays/photos, list at the top of the tooth panel | M | 015 |
| S012-13 | US6 | Upload an X-ray for tooth 3 from the chart ◇ | Patient profile | 8 → 6 | *Choose files* step; list below the panel → picker opens directly; list moved up | S | 014 |
| S012-14 | US5 | Open a document from the timeline | Patient profile | 1 → 1 | *Minimal* | — | — |

## Ownership summary

| Feature | Bugs | Known issues | Step items | Patterns |
|---|---|---|---|---|
| 013-audit-bug-fixes | all 50 | K1–K4 | S002-2, S004-1, S004-2, S005-5, S006-7, S007-2, S007-5, S008-6, S009-2, S009-6, S009-9, S010-5, S011-6, S012-3, S012-6, S012-11 (each the same fix as a bug) | P7 |
| 014-workflow-shortcuts | — | — | S001-1, S001-2, S002-1, S002-3, S003-1, S003-2, S003-3a, S005-1, S005-2, S005-3a, S005-4, S006-4a, S006-5, S006-6, S007-1a, S007-4, S007-7, S007-9, S008-1, S008-3, S008-4, S008-5, S008-7, S008-8, S008-9, S009-3, S009-4, S009-5, S009-7, S009-8, S010-1, S010-2a, S010-4, S011-1, S011-3, S011-5, S012-1, S012-2, S012-4, S012-5, S012-7, S012-10, S012-13 | P1–P6 (small) |
| 015-workflow-power-tools | — | — | S003-3b, S005-3b, S006-1, S006-2, S006-3, S006-4b, S007-1b, S007-3, S007-6, S007-8, S008-2, S010-2b, S010-3, S011-2, S011-4, S012-8, S012-9, S012-12 | P4/P6 (large) |
