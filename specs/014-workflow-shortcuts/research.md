# Research — 014 Workflow Shortcuts

Current behaviour was mapped file by file (three read-only sweeps, re-checked by hand). Each decision gives the
choice, the reason and the alternatives rejected. File references are relative to `client/src` unless they name
`server/`.

## R1 — Choice primitives: `SegmentedControl` and `Chip` (FR-001, P2)

- **Decision**: two new kit primitives in `components/ui/`:
  - `SegmentedControl` — single choice of 2–7 fixed options. `role="radiogroup"` with button children
    (`role="radio"`, `aria-checked`), one tab stop (roving `tabIndex`), Arrow keys move and select (reading
    direction aware: in RTL ArrowRight moves to the previous option), Home/End, optional `allowDeselect` (click the
    selected option again → `null`), `wrap` for longer lists (roles, document categories), `disabled`, and FormField
    label / hint / error wiring. Token classes only.
  - `Chip` — a toggle button (`aria-pressed`) or, without `pressed`, a plain action chip (follow-up date shortcuts).
  - Both join the gallery (the gallery test lists every kit export) and the barrel.
- **Why**: the kit has only Select/Toggle/Checkbox; the existing pressed-button groups (chart work view, region
  filters) are ad-hoc Buttons without a keyboard pattern. One primitive gives every P2 place the same behaviour.
- **Rejected**: styled native radios (more markup, harder token styling, same semantics); per-screen button groups
  (inconsistent keyboard support).

## R2 — Header patient search (FR-003, S002-1, S008-4)

- **Decision**: new `layout/HeaderPatientSearch.tsx` in `TopHeader` (start side, `flex-1 max-w-[360px]`), shown when
  `can('patients','read')`. Kit `Input` (`type="search"`) as an ARIA combobox (`aria-expanded`, `aria-controls`,
  `aria-activedescendant`) over a popover listbox of result Buttons (`role="option"`). Debounced 250 ms, from 2
  characters, stale responses dropped (request sequence number). Arrow keys move, Enter opens the highlighted (or
  first) result, Escape closes, click outside closes. Each result: Arabic-aware name, patient number, phone
  (`dir="ltr"`), no-show badge. Choosing navigates to `/patients/:id` and clears the box.
- **Data**: existing `patientsApi.search` → `GET /patients/search?q=` (guard `patients:read`, not audited,
  `take 10`, active patients of the caller's branch, name/Arabic name/phone incl. 013 canonical phone/national
  id/patient number). No server change.
- **Rejected**: extending `PatientPicker` (inline list pushes the 64 px header; it is a controlled "select a
  patient" widget with no arrow keys); a separate search page (does not save steps).

## R3 — Profile section bar and first row (FR-004, S008-9)

- **Decision**: `components/patients/ProfileSectionBar.tsx`, sticky at the top of the scrolling `<main>` (AppShell's
  scroller) with `bg-surface` and a bottom border. Entries: Overview, Timeline, Plans, Chart, Documents — only those
  the user may see (same gates the sections use). Click → `scrollIntoView({ block: 'start' })` (smooth unless
  `prefers-reduced-motion`) on sections with `scroll-mt-*` equal to the bar height; the active entry follows an
  `IntersectionObserver` (`aria-current="true"`). The four financial StatCards leave the first row: *Last visit*
  becomes a row of the info card, and the three billing placeholders move to a compact card at the end of the page
  until billing (016).
- **Rejected**: tabs (hide content; the audit asks for fewer scrolls, not fewer sections on screen); anchor links in
  the URL hash (fight the router, add history entries).

## R4 — Per-user preferences on the server (FR-045, MVP v1.6 §6 rule 9)

- **Decision**:
  - `users.preferences JSONB NOT NULL DEFAULT '{}'` (hand-written migration, data-preserving).
  - Routes in the user module, registered **before** `/:id`: `GET /users/me/preferences`, `PATCH /users/me/preferences`.
    Authentication only (`router.use(authenticate)`), no `requirePermission` — self-service by definition (§20 v1.6
    note). The user id is always `req.user.id`; there is no route for another user's preferences.
  - `user.constants.ts` `PREFERENCE_VALUES` maps each key to its allowed values (`last_booking_source` from the
    `AppointmentSource` enum, `tooth_label_mode`, `chart_work_view`). `cleanPreferences(json)` keeps only known keys
    with allowed values.
  - Validator: body must be an object with at least one key; each key known; value `null` or allowed → 400 validation
    envelope with a field error per key otherwise (`validation.invalid_value`).
  - Service merges (null removes), writes, returns the cleaned object, and records **one** audit entry itself
    (`auditService.record`, `entity_type user`, `action update`, `changes` keyed `preferences.<key>`, skipped when
    nothing changed). The generic middleware cannot audit it: it resolves ids from the URL before authentication
    and `RESOURCE_PATH` only accepts UUIDs, so `/users/me/…` is never matched (verified in
    `server/src/modules/audit/audit.constants.ts`). Precedent: `tooth_procedure` entries are recorded by the dental
    service.
  - Login payload: `auth.service` adds `preferences: cleanPreferences(user.preferences)` to the user it returns.
    `USER_PUBLIC_SELECT` (admin views) does not select the column, and the users audit diff only compares keys of the
    API response, so preferences never appear in admin payloads or in user-update diffs.
- **Rejected**: a `user_preferences` key/value table (three keys, always read together — a column is simpler);
  `/auth/me/preferences` (MVP v1.6 names `/users/me/preferences`); letting the middleware learn `me` (it runs before
  `authenticate`, so the before-snapshot cannot know the user).

## R5 — Client preferences store and migration (FR-018, FR-046, FR-047)

- **Decision**: `preferences/store.ts` (module-level store, same pattern as 013's `useToothLabelMode`):
  `hydratePreferences(prefs)` on login and on session restore, `usePreference(key)` via `useSyncExternalStore`,
  `setPreference(key, value)` → updates memory at once (every view re-renders), updates the stored `user` in
  `localStorage` (so a reload keeps it), and sends `PATCH /users/me/preferences` (coalesced over 300 ms). Failures
  are swallowed (logged to the console in dev) — the in-memory value stays (FR-047). On session restore the store
  also refreshes from `GET /users/me/preferences` so another computer's change shows after a page load.
  `useToothLabelMode` and the chart work view read/write through it; `api/users.ts` gains the two helpers.
- **Migration**: after hydrate, for `dental.labelMode` → `tooth_label_mode` and `dental.workView` →
  `chart_work_view`: if the account has no value and the browser has a valid one, `setPreference` it; then remove the
  browser key either way.
- **Signed out / tests**: without hydration the store serves defaults (`universal`, `both`, `walk_in`); component
  tests set values with `hydratePreferences` instead of `localStorage`.
- **Rejected**: React context only (the chart and dialogs render in portals and tests without providers; 013 chose
  an external store for the same reason); keeping localStorage as the source (clarified: per user account).

## R6 — Return to the page after a session expiry (FR-023, S005-2)

- **Decision**: `AuthContext`'s `auth:session-expired` handler stores, in `sessionStorage`, `auth.returnTo` (current
  `pathname + search`, only if it starts with `/` and is not an auth page) and `auth.lastEmail` (the user's email)
  before clearing the user. `ProtectedRoute` also passes `state={{ from: location }}` for signed-out deep links.
  Login pre-fills the email from `auth.lastEmail`, and after sign-in navigates (`replace`) to `returnTo ??
  state.from ?? '/dashboard'`, then removes both keys. Explicit sign-out (`logout`) removes both. A page the user may
  no longer open is handled by the existing `RequirePermission` redirect.
- **Why sessionStorage**: closing the tab forgets the email on a shared front-desk computer.
- **Rejected**: URL `?next=` (visible in history; privacy rule against personal data in URLs does not apply to paths
  but the email would); localStorage (survives tab close).

## R7 — Sign-in hints, email carry-over, new link (FR-022, FR-024, FR-025)

- **Decision**: `autoComplete="username"` on the sign-in and forgot-password email inputs, `"current-password"` on
  the sign-in password, `"new-password"` on both reset fields (`Input` already spreads props). *Forgot your
  password?* passes `state: { email }` (never the URL); ForgotPassword initialises from it. ResetPassword shows a
  *Request a new link* link to `/forgot-password` inside the invalid-link alert (missing token) and under the error
  banner when the server refuses the token (`errors.invalid_reset_token`, surfaced as a 400 without field errors).
- **Rejected**: sending the reset email from the reset page itself (needs the email, which the reset link does not
  carry; the audit's 4 → 3 is met by the direct link).

## R8 — Focus the first invalid field (FR-002, S001-1)

- **Decision**: `useFieldErrors` increments a focus token whenever `setFromError` (or a new `setFieldErrors`) sets
  one or more field errors; an effect then focuses the first `[aria-invalid="true"]` element in DOM order inside the
  top-most open dialog (else `main`) and scrolls it into view (`block: 'center'`). All 26 callers get it without
  changes. The kit controls already set `aria-invalid` when they have an error (verified in implementation; added
  where missing).
- **Rejected**: a ref per form (26 call sites to change); focusing by field name (nested names such as
  `entries[0].start_time` do not map to inputs).

## R9 — Returning patient and remembered source (FR-018, S007-1a)

- **Decision**: `BookAppointmentDialog` `initial` gains `type?` and `source?`. On open and whenever the patient
  changes (unless the user already changed the type): `type = initial.type ?? (returning ? 'follow_up' : 'new')`;
  `source = initial.source ?? usePreference('last_booking_source') ?? 'walk_in'`. *Returning* = the patient has a
  `last_visit_date` (set when a visit is completed — `server/src/modules/encounter/encounter.service.ts`) or, when it
  is empty or absent, one call to `GET /patients/:id/appointments?take=50` (not audited) finds a `completed`
  appointment. After a successful booking, `setPreference('last_booking_source', source)`. *Book follow-up* passes
  `type: 'follow_up'`. The open-reset effect now also resets type/priority/source/complaint (today they leak between
  openings).
- **Rejected**: a server "is returning" flag (extra endpoint for a preset); counting any appointment (a no-show is
  not a returning patient).

## R10 — Diagnosis, severity, status, category, timeline, roles, visits, patients filters (FR-008…FR-015, FR-019)

- Gender (`PatientForm`): `SegmentedControl` Male/Female/Other, `allowDeselect`, `null` = not specified.
- Roles page: role `Select` → `SegmentedControl wrap` of role pills; the 013 "(unsaved)" marker becomes a dot + the
  same accessible name suffix.
- Timeline type: `Select` → `SegmentedControl wrap` with *All* + the server's types.
- Condition severity: `SegmentedControl` (mild/moderate/severe, default mild unchanged).
- Tooth status (`ToothPanel`): `SegmentedControl` over the 5 statuses; `onChange` saves at once through the existing
  `dentalApi.updateTooth(id, { status })`, one request in flight (control disabled while saving), toast
  `dental.tooth_panel.status_saved` naming tooth and status, on refusal restores the previous status and shows the
  013 reason banner. The notes field keeps its own *Save notes* button. Readers see the control disabled.
- Diagnosis: `DiagnosisDialog` gets `hasPrimary`; a new diagnosis starts `primary` when false; the type becomes a
  2-option `SegmentedControl`.
- Document category: `SegmentedControl wrap` in the upload and edit dialogs.
- Visits list: two `Chip`s *Today* (from = to = `localToday()`) and *In progress* (status) driving the existing
  filter state; both on at first for providers (`isProvider`).
- Patients list: gender and status changes apply immediately (`applied` updated with the draft); text and tags still
  apply on *Search*.

## R11 — Other defaults (FR-016, FR-017, FR-020, FR-021)

- *Provider* (`AdminUsers` create form): the Yes/No `Select` becomes a kit `Toggle`; ticking the role whose slug is
  `doctor` turns it on unless the user already toggled it; unticking never turns it off.
- Role slug: follows `slugify(name)` (NFKD, strip marks, lowercase, runs of non `[a-z0-9]` → `_`, trim `_`, max 50)
  until the slug field is edited; an Arabic-only name yields an empty slug, and the existing hint asks for one.
- Upload visit: `DocumentUploadDialog` (no `encounterId` prop) preselects the patient's only non-cancelled
  `in_progress` visit dated `localToday()` from the list it already loads.
- Plan teeth: `PlanTeethDialog` preselects the only draft plan, loads it, and preselects its last phase by
  `sort_order` (`NEW` when it has none); with 0 or ≥ 2 drafts it keeps `NEW`.

## R12 — Follow-up chips and waitlist from booking (FR-026, FR-027)

- `utils/date.ts` gains `addMonths(date, n)` (clamps to the month's last day: 31 Jan + 1 month = 28/29 Feb). The
  follow-up card shows `Chip`s +1 week, +2 weeks, +1 month, +6 months (from `localToday()`) under the date input.
- The inline waitlist modal of `pages/Waitlist.tsx` is extracted to `components/appointments/WaitlistEntryDialog.tsx`
  (`initial?: { patient, provider_id, preferred_date }`), used by the Waitlist page and the Appointments page.
  `BookAppointmentDialog` gets `onAddToWaitlist?(prefill)`: an *Add to waitlist* button in the no-slots and holiday
  states and in the footer (when a patient is chosen), shown with `can('appointments','create')` (the waitlist's
  guard). The Appointments page closes the booking dialog and opens the waitlist dialog pre-filled.

## R13 — Appointment alerts (FR-028, S008-5)

- **Decision**: `server/src/modules/appointment/appointment.repository.ts` adds `allergies`, `chronic_conditions`,
  `current_medications` to the patient select (additive payload change; every role that reads appointments also
  reads patients per §20). `AppointmentDialog` shows them as compact error alerts, the patient number, and an *Open
  profile* link (`can('patients','read')`).
- **Rejected**: fetching `GET /patients/:id` from the dialog (records a sensitive-read audit entry for every
  calendar click).

## R14 — Row and block actions (FR-029…FR-037)

- **Check in on blocks**: `CalendarGrid` gets `canCheckIn?(appt)` and `onCheckIn?(appt)`. A block becomes a
  positioned container with the existing block Button (opens the dialog) and, when allowed, a small *Check in* Button
  at the end (no nested buttons). Allowed = the block's date is `localToday()`, status `scheduled`/`confirmed`,
  `can('appointments','update')` and, for own-scope users, their own appointment. The page tracks pending ids (no
  double request), toasts, and reloads; refusals show the server reason.
- **Record on planned items**: `EncounterPlansCard` gets `patientId`, `canRecord`, `onRecord(item)`, `version`; when
  `canRecord` it loads `listForPatient(patientId, { linkable: true })` and lists each plan's open items with
  *Record*. `ProcedureDialog` gets `initialPlannedItem?`: on open for a new procedure it runs its existing
  `pickPlannedItem`. `canRecord` = visit open, `can('encounters','update')`, `can('treatment_plans','write')`.
- **Document rows**: `PatientDocumentsSection` gains an actions column: *Download* (icon, `aria-label` names the
  file) and *Edit* (same rule as the viewer: may edit and not archived). The download helper moves from
  `DocumentViewer` to `documents.ts` `downloadDocument(doc)`. Row click still opens the viewer; action clicks stop
  propagation.
- **Viewer navigation**: `DocumentViewer` gets `siblings?: string[]` (ids in list order — the list's current page)
  and `onNavigate(id)`; *Previous* / *Next* buttons and ArrowLeft/ArrowRight (mirrored in RTL, ignored while typing or
  while the edit dialog is open).
- **Open the picker directly**: new kit `FileTrigger` (Button + hidden file input, the only other raw file input,
  inside `components/ui`) → `onFiles(files)`. `DocumentUploadDialog` gains `initialFiles?: File[]` (run through its
  existing `addFiles` after the open reset). Used by a new profile quick action *Upload document*
  (`can('documents','upload')`), the tooth card, the visit documents card and the visit header. The tooth card lists
  documents above its upload button.
- **Shift-click**: `TeethPicker` remembers the last clicked tooth; Shift+click adds every tooth between the two in
  the picker's display order (row by row), never removes.
- **Visit header**: `Encounter` wraps `PageHeader` in a sticky bar; *Complete visit* (provider, open visit) and
  *Attach document* (`FileTrigger`, `can('documents','upload')`, visit not cancelled) move there; the confirmation
  modal is unchanged. The Actions card keeps Cancel / Reopen / New plan.
- **Selection card**: after a region filter selects more than one tooth, `DentalChartSection` scrolls the
  `SelectionCard` into view (`block: 'nearest'`, reduced-motion aware).
- **Branch rows**: rows of the branches table select the managed branch (click or Enter/Space; `aria-selected`,
  a *Managing* badge); the separate selector card is removed; Rooms / Working hours / Holidays titles name the branch
  (`… — {{branch}}`).

## R15 — Series entry (FR-038…FR-042)

- `utils/series.ts` `nextInSeries(value)`: increments the last run of digits keeping its zero padding (`Chair 9` →
  `Chair 10`, `R-09` → `R-10`, `007` → `008`); no digits → `''`.
- Room dialog (create only): *Save and add another* keeps the dialog open with `name`/`code` advanced and the other
  fields kept, focus on name. Holiday dialog: stays open cleared, *Repeats yearly* kept.
- `ProcedureDialog` / `PlannedProcedureDialog` (create only): *Save and add another* → the caller receives
  `onSaved(saved, { again: true })`, updates its table (visit: in place; plan: `load()`), and the dialog resets to a
  fresh draft (a `resetKey` bump) instead of closing.
- Plan with first phase: `PlanFormDialog` create → `addPhase(plan.id, { name: t('treatment_plan.default_phase_name',
  { n: 1 }) })` before navigating (as `PlanTeethDialog` already chains calls); if the phase call fails the plan still
  opens and a warning toast says the phase was not added. Inline *Add phase*: an `Input` + *Add* row after the phase
  list on the plan page (Enter submits) for users who may add phases.
- Provider schedule: loads `branchesApi.listWorkingHours(user.branch_id)` (`branches:read` — every role has it).
  Closed days show *Closed* without *Add*. A new range starts at that day's first branch range (else 09:00–13:00).
  *Copy to other open days* on a day with ranges opens an inline chooser of the other open days (all preselected);
  *Apply* replaces those days' ranges in the form; nothing is saved until *Save*.

## R16 — Tests, guards and no business-rule change (FR-043, FR-044, SC-005)

- Server: new `tests/users/preferences.test.ts` (read/patch own, merge and null removal, unknown key and bad value →
  400, cleaned reads, audit entry per change and none for a no-op, login payload, admin views exclude it, every role
  may use it); `tests/architecture/auth-matrix.test.ts` CONTRACT gains the two routes (401 without a token);
  appointment payload test asserts the three alert fields. The §20 matrix replay is unchanged (no guarded route
  added).
- Client: tests per story for the scenario each FR describes; kit tests for `SegmentedControl` (keyboard, RTL,
  deselect), `Chip`, `FileTrigger`; gallery + tokens + locale parity guards stay green.
- Every shortcut calls an existing endpoint with the same payload the long path sends, so no server rule changes;
  the full server suite runs unchanged except for the new tests.
