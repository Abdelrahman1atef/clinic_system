# Feature Specification: Registration Polish (gender figure, birth date, waiting-list label)

**Feature Branch**: `048-registration-polish` | **Created**: 2026-10-28 | **Status**: Spec. Lane 3 (H1: the §7 rule 12
amendment); the owner's D1–D4 answers of 2026-10-28 are final, so it is built as a Lane 2 feature and merges on "merge".

**Input**: the clinic's feedback of 2026-10-27, brief `feedback-briefs-2026-10-28/g1-registration-labels.md` (points 1–3).

**Implements**: MVP spec **v1.46** (046 = v1.44, 047 = v1.45): §7 Module 3 (`gender` and `date_of_birth` rows, rule 12
*Photo*, rule 15 *Importing patients*), §8 rule 18 (Arabic names only), §21 Patient 6–7; the exact text is in
[mvp-amendment.md](./mvp-amendment.md). **phases.md**: new Phase 6 item *Registration polish (clinic feedback
2026-10-27, G1)*, after *Branch access*.

## Owner decisions (2026-10-28, final)

- **D1 = B (gender figure)**: a man / woman figure on the Male / Female buttons, and the same figure as the picture of a
  patient without a photo (hub header, search results, pre-visit card, form photo box). Amends §7 rule 12.
- **D2 = C (date of birth)**: keep the browser calendar; `max` = the clinic's today on every birth-date field; the server
  check uses the clinic's own day. **D3 = none**: no oldest-year limit.
- **D4 = A (Arabic only)**: the day's queue «غرفة الانتظار» → «قائمة الانتظار»; the appointment waitlist «قائمة انتظار
  الحجز» everywhere, server messages included; English keeps *Waiting room* / *Waitlist*. **Also**: the quick
  registration (booking dialog) shows gender as required and no longer lets it be cleared.

## User Scenarios & Testing

### User Story 1 — A patient without a photo is recognised at a glance (Priority: P1)
The receptionist registers Omar and picks *Male*: the button shows a man figure beside the word, and the form's photo
box turns from initials into the same figure. Omar has no photo, so his hub header, the header search, the patients
search page and the pre-visit card show the man figure, where they showed his initials before.

**Why this priority**: the clinic's words; it also repairs the 021 hub, which dropped the figure shown since `1a9d0da`.
**Independent Test**: render each card with `photo_url: null`, `gender: 'male'` → an SVG figure, no initials.

**Acceptance Scenarios**:
1. **Given** the registration form (Add, Edit, *Register and book*, *Register and check in*) or the quick registration,
   **When** it opens, **Then** each gender button shows a figure before its label, the accessible names stay "Male" /
   "Female" and «ذكر» / «أنثى», and nothing is preselected.
2. **Given** the form's photo box without a photo, **When** *Female* is picked, **Then** the box shows the woman figure;
   **When** a photo file is then chosen, **Then** its preview replaces the figure.
3. **Given** a patient with no photo and gender `female`, **When** the hub header (full and condensed), header search,
   search page result or pre-visit card shows them, **Then** the woman figure is shown and the image's accessible name
   is still the patient's name.
4. **Given** gender `other` or not recorded (an incomplete import), **Then** the initials are shown, as today.
5. **Given** a photo that is loading or unreadable, **Then** the figure is shown for a male or female patient (initials
   otherwise), and the photo replaces it once it loads.
6. **Given** a staff member (user menu, *My card*, doctor card, users list), **Then** the initials are shown.

### User Story 2 — A birth date is never in the future, and today works at any hour (Priority: P1)
The calendar offers no day after today. A date typed past it is refused on *Save* under the field, and nothing is sent.
At 00:30 in Riyadh a newborn born today is registered and the server accepts it. On `master` it is refused until 03:00,
because the date is compared with UTC midnight.

**Why this priority**: future dates are illogical (the clinic's words); refusing today at night is a defect against §7.
**Independent Test**: client form tests (`max`, refusal before any request); a server service test with `now` =
2026-10-27T21:30Z (00:30 on 28 October in Riyadh): `2026-10-28` accepted, `2026-10-29` refused.

**Acceptance Scenarios**:
1. **Given** either birth-date field (PatientForm, QuickPatientDialog), **Then** its `max` is the clinic's today, and the
   browser calendar stays (no new control).
2. **Given** a typed date after today, **When** the user saves, **Then** no request is sent, the field shows
   `add_patient.dob_future` and focus moves to it.
3. **Given** a clinic in Asia/Riyadh at 00:30, **When** a patient is created or updated with today's date, **Then** it is
   accepted; tomorrow's date → 400 `validation.future_date` on `date_of_birth`.
4. **Given** an import preview at 00:30 in Riyadh, **When** a row's date of birth or registration date is today, **Then**
   the row is ready; tomorrow → refused with `validation.future_date`.
5. **Given** a very old date (e.g. 1890-01-01), **Then** it is accepted as today (no lower limit, D3).

### User Story 3 — "Waiting list" in Arabic, never confused with the booking waitlist (Priority: P2)
In Arabic the day's queue reads «قائمة الانتظار» on the dashboard card, the top-bar button (dialog title «قائمة انتظار
اليوم»), the table, the billing setting and every message about it. The appointment waitlist reads «قائمة انتظار الحجز»
on its tab, its page and the server's messages. English is unchanged.

**Why this priority**: wording only, but the 2026-10-19 clash (N2) must not return — server waitlist messages change too.
**Independent Test**: guard tests on the client and server Arabic locale files.

**Acceptance Scenarios**:
1. **Given** the Arabic interface, **Then** no client or server Arabic string contains «غرفة الانتظار».
2. **Given** an Arabic waitlist action (add, update, remove, not found, not bookable), **Then** the server message says
   «قائمة انتظار الحجز».
3. **Given** English, the waiting-hall screen («صالة الانتظار») or the console's export queue, **Then** nothing changes.
4. **Given** the billing settings in Arabic, **Then** the checkbox is named «الدفع قبل الدخول إلى قائمة الانتظار».

### User Story 4 — Quick registration asks for gender up front (Priority: P2)
In the booking dialog's *New patient*, Gender carries the required mark, and clicking the chosen option again keeps it.
The server already requires gender on create (`patient.validator.ts:67`).

**Acceptance Scenarios**:
1. **Given** the quick registration, **Then** the Gender group is marked required; *Male* clicked twice stays selected.
2. **Given** no gender chosen, **When** the user saves, **Then** the server's field error shows under Gender (unchanged).

### Edge Cases
- Wrong device clock or time zone: the client `max` follows the device day, as every date field does
  (`utils/date.ts:1-17`); the server is the authority, in the organisation's time zone (UAE / Oman, UTC+4, refused
  today until 04:00 — the same fix). A timestamp from an API caller is read as its calendar date, as stored.
- Editing an incomplete patient: the date is not required (`EditPatient.tsx:106`); `max` still applies, empty is allowed.
- Gender changed on Edit: the photo box follows at once, the stored figure after *Save*. Dark mode / RTL: the figure is
  `currentColor` on the primary gradient (token-only), the icon before the label in reading order.
- The visits (`Encounters.tsx:176`), plans (`TreatmentPlans.tsx:177`) and waitlist (`Waitlist.tsx:159`) tables keep
  initials (no gender in their payload — Out of scope).

## Requirements

### Functional Requirements
- **FR-001** The kit exports `PersonFigure({ gender: 'male' | 'female', className })` (the two figures of
  `packages/ui/src/Avatar.tsx:14-27`), `aria-hidden`, in `currentColor`; `Avatar` uses it.
- **FR-002** One client helper `genderOptions(t)` gives the Male / Female options with a `PersonFigure` icon, used by
  `PatientForm.tsx:159` and `QuickPatientDialog.tsx:135`; labels stay `add_patient.male` / `.female` (no new key).
- **FR-003** `ImageAvatar` accepts `gender` and passes it to `Avatar`; the figure shows whenever no photo is shown (none,
  loading, unreadable). Patient call sites pass `patient.gender`: `PatientHubHeader.tsx:283,309`, `PatientCard.tsx:42`,
  `PatientSearchBox.tsx:204`, `HeaderPatientSearch.tsx:132`. Staff call sites pass nothing.
- **FR-004** `PhotoPicker` accepts `gender`; `PatientForm` passes `values.gender` (the box follows live); a chosen
  file's preview wins.
- **FR-005** `QuickPatientDialog`: Gender is `required`, without `allowDeselect` (`QuickPatientDialog.tsx:128-136`).
- **FR-006** `max={localToday()}` on both birth-date inputs (`PatientForm.tsx:139-148`, `QuickPatientDialog.tsx:127`).
  A value after `localToday()` is refused before any request with the field error `add_patient.dob_future` (new, en +
  ar), through the `setFromError(new ApiError(…))` pattern (`ProcedureDialog.tsx:292`).
- **FR-007** Create and update refuse a `date_of_birth` after the **organisation's** today (`organizations.timezone`,
  as `data-request.service.ts:104-106`): 400 `validation.future_date` on the field. Today is accepted at any hour.
- **FR-008** The import preview applies the same rule to `date_of_birth` and `registration_date`
  (`patient-import.rows.ts:155,159`), with the clinic's today computed once per preview.
- **FR-009** No lower limit; `isISO8601` stays the only format check.
- **FR-010** Arabic labels: «غرفة الانتظار» → «قائمة الانتظار» (14 client, 6 server values; «قبل غرفة الانتظار» →
  «قبل الدخول إلى قائمة الانتظار»; `topbar.queue_title` → «قائمة انتظار اليوم»); 5 server waitlist values → «قائمة
  انتظار الحجز». English, «صالة الانتظار» and the console's job-queue string are unchanged. Value table: plan.md.
- **FR-011** Docs (AGENTS.md §7): Help topic `register_patient` step 2, en + ar (date of birth and gender required, the
  date not after today, the figure as the picture until a photo); user stories EN + AR (AR rename, booking-waitlist).

### Key Entities
- None changed (no migration, endpoint or permission); `Patient.gender` / `date_of_birth` are read as stored.

## Success Criteria
- **SC-001** A male or female patient without a photo shows the figure in all five places (FR-003, FR-004), initials in
  none (component tests).
- **SC-002** A test at 00:30 Riyadh accepts today's date on create, update and import, refuses tomorrow's; red on `master`.
- **SC-003** 0 occurrences of «غرفة الانتظار» in the client and server Arabic locale files, and all 5 server waitlist
  messages contain «قائمة انتظار الحجز» (guard tests).
- **SC-004** A future birth date reaches the server 0 times from the two forms.
- **SC-005** The full local gate is green for every workspace touched (server, client, admin, kit).

## Assumptions
- "The clinic's today" = the device date `localToday()` on the client (like the eight other `max` date fields, e.g.
  `ObservationDialog.tsx:69`, `DataRequests.tsx:241`) and the organisation's time zone on the server (schema
  `timezone`, default `Asia/Riyadh`; branches have none of their own).
- Gender `other` (API-only since v1.13) and a missing gender keep the initials.
- Built after 046 and 047 merge (shared `patient.service.ts` and locale files), stacked on `047-branch-access` until then.
  Every file:line is from the `clinic_system-047` worktree at `ce8f70d`; MVP v1.46 assumes v1.45 (047) is on `master`.

## Out of scope
- A day/month/year control and the native picker's order (browser locale, D2 = C); an oldest year (D3); English wording;
  the 47 other date fields; figures in the visits, plans and waitlist tables and the Today board (no gender in those
  payloads; noted in todo-later).
