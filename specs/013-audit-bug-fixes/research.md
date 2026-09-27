# Research: Audit Bug Fixes (013)

Five research agents traced every audit ID in the current code, one per module group (001–005 + K2/K3,
006–007 + K4, 008 + K1, 009–010, 011–012). The main agent then re-checked the key claims at the cited lines. All
the file:line evidence below was confirmed on `013-audit-bug-fixes` at `7ae0a08`. Decisions are numbered
R1–R24; each lists the audit IDs it serves.

## Cross-cutting decisions

### R1 — Data router for "leave with unsaved changes" (B003-1, B009-1)

- **Decision**: switch `App.tsx` from `<BrowserRouter>` to `createBrowserRouter([{ path: '*', element:
  <AppRoutes />, errorElement: <RouteCrashScreen /> }])` + `<RouterProvider>`. The existing `<Routes>` stay as
  descendant routes. A shared `hooks/useUnsavedChangesGuard.ts(when, bypassRef?)` adds a `beforeunload`
  listener and a `useBlocker` predicate. A shared `components/UnsavedChangesPrompt.tsx` renders the
  Stay/Leave `Modal` when the blocker is `blocked`. Navigation to `/login` is never blocked, so sign-out and
  session expiry pass through. `test/render.tsx` `renderPage` builds a `createMemoryRouter` with the same
  catch-all shape, so every page test runs under a data router.
- **Rationale**: `useBlocker` throws outside a data router (react-router 7.18.4). The catch-all route keeps
  the route table untouched. `errorElement` is mandatory: without it a render error shows React Router's
  default English screen and would regress B001-1.
- **Alternatives**: `beforeunload` only (misses in-app navigation); intercepting sidebar links by hand
  (fragile, misses Back); a full route-object migration (large diff, no benefit here).

### R2 — Shared crash screen (B001-1, B001-3)

- **Decision**: extract `CrashScreen({ error })` from `ErrorBoundary.tsx`. It always shows the translated
  message, and the raw `error.message` goes into a native `<details>` block labelled "Technical details". It is
  built on `Card` with token classes only. `ErrorBoundary` (class) and `RouteCrashScreen` (reads
  `useRouteError()`) both render it.
- **Rationale**: one screen for both error paths. `<details>/<summary>` are not banned by the design-system
  guard.

### R3 — Token guard gap (B001-3)

- **Finding**: the audit said the token test does not scan `ErrorBoundary.tsx`. That is wrong:
  `tokens.test.ts:10-14` already walks `components/`, `layout/` and `pages/`. The real gap is in the rules.
  `bg-white` and a bare `shadow` pass today.
- **Decision**: add two rules, `\bbg-(white|black)\b` and a bare `shadow` (word-bounded by quotes/space). Fix
  `ErrorBoundary.tsx:33` and `ui/Toggle.tsx:35` (`after:bg-white` → `after:bg-surface`, the same #fff token).
  `text-white` stays allowed (Button, Avatar and Pagination use it on primary backgrounds), and so does a bare
  `rounded`.

### R4 — Toasts above modal dialogs (K2; needed by B012-1)

- **Decision**: portal the toast region into the top-most open `<dialog>`. A tiny module store
  `components/ui/topLayer.ts` (`pushLayer(el)` → unregister; `useTopLayerHost()` via
  `useSyncExternalStore`) is fed by `Modal` while open. `ToastProvider` renders
  `createPortal(region, host)` when a host exists, otherwise inline as today.
- **Rationale**: `showModal()` places the dialog in the top layer, and everything outside it is inert, so no
  z-index fixes it. A `popover` would paint above but stays inert (whatwg/html#11195) and hides `aria-live`.
  A portalled region is a DOM descendant of the dialog, so it paints above `::backdrop` and stays interactive.
  jsdom needs no new polyfill; `setup.ts` already polyfills `showModal`.
- **Alternatives**: popover API (inert, and needs jsdom stubs); closing the modal before toasting (changes
  flows).

### R5 — `ApiError.details` (B009-4, B009-7)

- **Decision**: `ApiError` gains `readonly details?: unknown`. `api/client.ts` passes `body.error` when it is
  not a field-error array. A small `components/encounters/startVisit.ts` wraps `encountersApi.create({
  appointment_id })`: on a 409 whose `details.encounter_id` is a string, it returns that id instead of
  throwing.
- **Rationale**: the server already sends `{ encounter_id }` (`encounter.service.ts:139`), and the client
  dropped it (`client.ts:183`). Keeping the helper outside `api/encounters.ts` keeps `vi.mock` effective.

### R6 — Permissions hook extensions (B009-2, B009-6, B011-1, B011-5, B007-4)

- **Decision**:
  - `usePermissions` returns `isProvider` (`user.is_provider`), `isApprover` (role slugs owner/admin; this
    replaces the copies in `TreatmentPlan.tsx:20` and `documents.ts:11`) and `canFully(resource, action)`.
  - The login payload gains `scopes: Record<"resource:action", "all" | "own" | "summary" | "financial">`,
    built from the same effective grants in `auth.service.ts:80` with a new
    `permissionService.permissionScopes()`.
  - `canFully` checks `scopes[key] === 'all'`. When a stored session predates the change, it falls back to
    the owner/admin roles.
- **Rationale**: *Reopen* is refused for own-scope grants (`encounter.service.ts:283`), and the client could
  not see scope. A role check alone is wrong for custom roles.
- **Alternatives**: a role check only (wrong for custom roles); a `/me` endpoint (a new route, not needed).

### R7 — Clinic-local "today" (B007-6, B006-2, B009-7, B010-3)

- **Decision**: new `client/src/utils/date.ts` with `localToday(now = new Date())` (YYYY-MM-DD from local
  getters) and `addDays(date, n)` (UTC arithmetic on YYYY-MM-DD). It replaces `new Date().toISOString()
  .slice(0,10)` in `Appointments.tsx:17`, `BookAppointmentDialog.tsx:23` and `CompleteItemDialog.tsx:14`,
  plus any other copies found during implementation.
- **Rationale**: the device clock is the clinic's wall clock. The organisation's timezone is not in the
  session.

### R8 — Tooth notation: parse, share, input (B010-1, B012-6)

- **Decision**:
  - `components/dental/teeth.ts` gains `parseToothLabel(raw, mode)` and `toothNameParts(n)`.
    `parseToothLabel` turns Universal 1–32/A–T, FDI 11–48/51–85, or Palmer `UR|UL|LL|LR` + 1–8/A–E or the
    bracket forms `6┘ └6 ┌6 6┐` into the stored §10 number. It normalises Arabic-Indic digits, case and
    separators.
  - A new `hooks/useToothLabelMode.ts` (`useSyncExternalStore` over localStorage `dental.labelMode`, plus a
    same-tab custom event and the cross-tab `storage` event) replaces `DentalChartSection`'s private
    read/write.
  - A new `components/dental/ToothNumberInput.tsx` (text input, `dir="ltr"`) shows the resolved tooth name or
    the notation hint and flags unparseable input. It re-labels on a mode change without reinterpreting the
    number. `ProcedureDialog` and `PlannedProcedureDialog` both use it; the latter has the same typed-number
    bug at `:134`.
- **Rationale**: the chart displays three notations, but typed fields only ever read Universal. The mode lived
  in one component's local state, so other views could not follow it.
- **Test oracle**: round trip `parseToothLabel(toothLabel(t, m), m) === t.number` for all 52 teeth × 3 modes
  (SC-005).

### R9 — Documents refresh signal (B012-7, B012-2)

- **Decision**: `components/documents/DocumentsRefresh.tsx` provides a context `{ version, bump }`, with a
  local fallback when no provider is mounted. `PatientDocumentsSection`, `ToothDocumentsCard` and
  `EncounterDocumentsCard` reload on `version` and call `bump()` after upload, edit, archive and restore.
  `PatientProfile` (and `Encounter`) provide it; the profile's timeline reloads on `version`.
- **Rationale**: the three views sit in different subtrees (the tooth card is inside `DentalChartSection`,
  which is also used by the encounter modal). A context avoids threading props.

### R10 — Shared patient picker (B007-3, B011-4)

- **Decision**: extract `components/patients/PatientPicker.tsx` (`value`, `onChange`, `label`, `onError`) from
  the duplicated inline search in `BookAppointmentDialog.tsx:147-178` and `Waitlist.tsx:~199-223`. Reuse it
  there and in the new appointment list filter and the plans list filter.
- **Rationale**: two new consumers. Constitution VI treats duplication as a defect, and the same applies on the
  client.

## Per-module decisions

### R11 — Phone matching (B008-1; MVP v1.5 §7 rule 3; clarification: branch country)

- **Decision**:
  1. `server/src/shared/phone.ts`: a `COUNTRY_PHONE` map (SA 966/9, AE 971/8–9, KW 965/8, QA 974/8, BH 973/8,
     OM 968/8, EG 20/8–10, JO 962/8–9, each with a trunk-0 flag), plus two functions.
     - `canonicalPhone(raw, iso)`:
       - `+…` keeps its code, and `00…` becomes `+…`.
       - A trunk `0` with national length becomes `+code…`.
       - `code…` at national length gains a `+`, and a bare national number becomes `+code…`.
       - Anything else, or an unknown country, stays as plain digits.
     - `phoneSearchNeedle(q, iso)` returns `null` below 6 digits. `+`/`00`/a trunk-0 prefix map to the
       canonical prefix; other input stays as bare digits for a *contains* match.
  2. The migration `…_patient_phone_normalized` adds `patients.phone_normalized TEXT` and
     `patients_phone_normalized_idx`, and creates `canonical_phone(raw, country)` (plpgsql, IMMUTABLE, the
     same map). It backfills every row through `branches.country`. A parity test asserts that SQL and TS
     agree on every case.
  3. `createPatient` and `updatePatient` (when `phone` changes) set `phone_normalized` from the branch
     country. `findOrganizationOfBranch` also selects `country`.
  4. Quick search, advanced search and duplicates add `phone_normalized` arms (contains / equality), using the
     search's effective branch country. They keep the raw-`phone` arm as a fallback for rows written
     directly (test fixtures).
  5. `serialize` strips `phone_normalized`, which keeps it out of API payloads and audit diffs.
  6. `shared/validation.ts` `phone()` accepts `+966 50 123 4567` (spaces, dashes, dots and brackets are
     ignored for the pattern). The number is stored as typed.
  7. `normalisePhone` (`patient.service.ts:58-62`) is removed.
- **Rationale**: the stored display value is unchanged (FR-008). An SQL function allows an honest backfill
  inside the migration (Prisma cannot run TS in migrations) and can be re-run if the map changes.
  - `patients` has no `organization_id` column, so the index is single-column, mirroring §19's
    `patients_phone_idx`.
  - Secondary, WhatsApp and emergency phones are not searched today and stay as they are.
- **Deferred**: re-normalising when a branch's `country` changes. No UI edits it, so it is recorded as a
  follow-up.

### R12 — Patient edit (B008-2)

- **Decision**:
  - Extract `components/patients/PatientForm.tsx` from `AddPatient.tsx` with `EMPTY_PATIENT_FORM`,
    `toFormValues(patient)` and `changedFields(initial, next)`: only edited fields are sent, an emptied
    optional field becomes `null`, and a cleared list becomes `[]`.
  - `AddPatient` keeps the page header and the duplicate check.
  - A new `pages/EditPatient.tsx` is added at route `patients/:id/edit`, guarded by `patients:update`. The
    profile shows *Edit patient* for `can('patients','update')`.
  - Server hardening found while tracing:
    - The update validator makes `first_name`, `last_name` and `phone` "required when present". Today
      `phone: null` reaches Prisma and returns 500, and an empty first name returns a max-length message.
    - `assertEmergencyContactForMinor` uses `in` checks, so clearing a minor's contact with `null` can no
      longer slip through `??`.
- **Rationale**: the server endpoint, audit (`PUT` → update with diff) and cache invalidation already exist.

### R13 — Patients list *All* (B008-4)

- **Decision**: the server accepts `status=all` (`PATIENT_STATUS_FILTERS`). `advancedWhere` skips the status
  filter for `all`, and an omitted status still defaults to active. The client's initial filter becomes
  `active` and *All* sends `all`.

### R14 — Small patient fixes (B008-3, B008-5, B001-2, K1)

- **Decision**:
  - B008-3: a status `Badge` on non-active duplicate matches. The data is already returned.
  - B008-5: `Alert` gains an optional `icon` prop, and the profile passes its prepared icons.
  - B001-2: the gender starts as `''` with a selectable "Not specified" option. Create omits the field, and
    edit sends `null`. The server already accepts a missing gender (`Gender?`).
  - K1: the audit registry gains `unaudited?: string[]` per resource, with `patients: ['search']`, and
    `resolveRoute` returns `null` for those sub-paths. `POST /documents/upload` (a real create) is
    unaffected.

### R15 — Appointments (B007-1…B007-6, K4)

- **Decision**:
  - B007-1: a new effect in `BookAppointmentDialog` selects `initial.provider_id` if present, else
    `providers[0]`, once providers arrive, but only when the current selection is empty or not in the list.
  - B007-2: `appointment.constants.ts:11` adds `checked_in`. The client gets an `APPOINTMENT_TRANSITIONS`
    mirror + `canTransition`, and every dialog button is gated by it (reschedule stays scheduled/confirmed).
  - B007-3: the view select gains *List*. A new `components/appointments/AppointmentList.tsx` has a FilterBar
    (from/to, doctor, room, status, patient via `PatientPicker`), a Table and Pagination. Rows open the
    existing `AppointmentDialog`. Doctors' own-scope is enforced server-side.
  - B007-4: *My schedule* on the appointments page for `isProvider`, opening `ProviderScheduleDialog` with
    the signed-in user.
  - B007-5: `Appointments.tsx` reads `{ bookPatient, date, providerId }` from router state and moves the
    calendar to `date`. `Encounter` sends `providerId` so follow-ups default to the same doctor.
  - B007-6: R7.
  - K4: `providerId` initialises to `user.id` for provider-only roles, so the first calendar request is
    already scoped. The test waits for the scoped call with `waitFor` instead of racing two async chains.

### R16 — Branch settings (B006-1…B006-5)

- **Decision**:
  - B006-1: `performDelete` keeps the dialog open on failure, the confirm Modal renders `form.banner`, and
    opening a confirm resets the form. The page has no branch delete, so the scenario was reworded to the
    room/holiday/hours deletes that exist.
  - B006-2: client sort by next occurrence. Recurring holidays roll to this or next year; upcoming ones come
    first (soonest first), then past ones (most recent first). `from=` is not used, because it would drop
    recurring rows stored in earlier years.
  - B006-3: a *Show inactive* checkbox passes `include_inactive`, and *Reactivate* sends `PUT /rooms/:id
    {status:'active'}`. On the server, `assertCodeFree` throws `errors.room_code_inactive` when the clashing
    room is inactive.
  - B006-4: the main-branch `Checkbox` is disabled, with a hint, when editing the current main branch.
  - B006-5: a `branchName(b, lng)` helper in `api/branches.ts`, used in the table and the selector.

### R17 — Visits (B009-1…B009-8)

- **Decision**:
  - B009-1:
    - The initial `load` is the only place that sets `loading` and fills the drafts. Its dependency on `t`
      is dropped (a language switch no longer wipes notes).
    - `notesDirty` and `followUpDirty` are derived. `flushPending()` does one `update` with whatever is
      dirty.
    - `complete()` flushes first; a failure keeps the visit open with the error. `bookFollowUp()` flushes,
      then navigates with a bypass ref.
    - The R1 guard is armed while either draft is dirty.
  - B009-3: dialogs' `onSaved` rows are upserted in place. The server orders both lists by `created_at`, so
    append/replace gives the same order. A `plansVersion` counter replaces the `procedures.length` trigger
    for the plans card.
  - B009-2: *Reopen* requires `canFully('encounters','update')` (R6). The existing test at
    `Encounter.test.tsx:243` asserts the bug and is inverted.
  - B009-4: the R5 helper.
  - B009-5:
    - A danger *Cancel procedure* action in `ProcedureDialog` for non-cancelled procedures. Its confirmation
      is shown inside the same modal, because modals must not stack.
    - The request sends `{ status: 'cancelled' }` only. The server already reverts linked plan items (§11
      rule 15) and stops drawing the tooth work; the extraction/implant status is deliberately kept (§10
      rule 8).
    - Cancelled rows are muted, and a visit total counting non-cancelled procedures is shown.
  - B009-6: *Start visit*, *Walk-in visit* and *Complete visit* also require `isProvider`.
  - B009-7 (clarified): for providers, the profile lists today's appointments for the patient with this
    provider (`GET /appointments?patient_id&provider_id&date`). The first `checked_in` or `in_progress` one
    is shown with *Start visit* (R5 helper). The old *New encounter* becomes *Walk-in visit*.
  - B009-8: the plain *Start* transition is hidden when *Start visit* is shown. Saving a follow-up toasts.

### R18 — Dental chart (B010-2…B010-4)

- **Decision**:
  - B010-2: `refreshTeeth()` reloads only the teeth, keeping `selectedIds`, `filters` and `loading`. Bulk
    condition adds and plan-teeth saves clear the selection first (010 FR-029). A settings save calls
    `setChart` + `refreshTeeth`.
  - B010-3: a client `defaultChartType(dob, today)` mirrors the server's (adult at 12+ or with no date of
    birth). `DentalChartSection` gets `patientDateOfBirth`, and the empty state shows an Adult/Child `Select`
    next to *Initialise*.
  - B010-4: a refused status change shows `err.fieldErrors[0] ?? err.message`. The same fix is applied to
    `initChart`'s catch, and `ToothPanel.saveTooth` now renders its banner.

### R19 — Treatment plans (B011-1…B011-6)

- **Decision**:
  - `planActions` gains `canEditContent` (`groups.has('content')`) and `canCancelItem` (non-draft + content).
  - B011-1: *Cancel item* on open rows, with a confirmation modal. The superseded-items shortcut goes through
    the same confirmation.
  - B011-2: the plan form (edit mode) gains `total_discount`, disabled when prices are locked. The form sends
    only changed fields, which also stops the unconditional `provider_id` from tripping content control.
    Server: the over-total refusal is attached to the `total_discount` field; status and message are
    unchanged.
  - B011-3: Move up / Move down per phase. The phases are renumbered 1..n with `PUT /treatment-phases/:id
    {sort_order}` only where a value changes (two calls for an adjacent swap). The server orders ties by
    `phase_number` so equal values are deterministic. Card titles show the position (`index + 1`).
  - B011-4: `TreatmentPlans` owns the `patient_id` search param with a `PatientPicker` and a clear chip.
    `PatientPlansSection` links *View all plans*.
  - B011-5: phase *Edit* requires `canEditContent`. `PlannedProcedureDialog` gains `contentLocked` and sends
    only changed fields. A phase trash on non-draft plans shows only when the phase is empty.
  - B011-6: *Accept plan* and *Mark completed* labels.

### R20 — Documents (B012-1…B012-7)

- **Decision**:
  - B012-1/B012-5:
    - `FileRow` gains `retryable`. Local precheck failures and 4xx (except 429) are not retryable; status 0,
      429 and 5xx are.
    - After each run, `onUploaded(results)` refreshes the lists once. When every file succeeded, the dialog
      toasts (R4 makes it visible) and closes. Otherwise it stays open.
    - *Retry failed* resends retryable rows only, and non-retryable rows show "Choose a different file".
    - The callers no longer close the dialog themselves.
  - B012-2: `ToothDocumentsCard` gains `encounterId`, passed from `DentalChartSection` (already
    in-progress-only).
  - B012-3: `formatTeeth(numbers, mode)` and `fileTypeLabel(mime)` in `documents.ts`. The list gains Type and
    Teeth columns, and the viewer reuses `formatTeeth`.
  - B012-4: `documents.toast.archived/restored`.
  - B012-6: R8's hook as the default `labelMode` in `DocumentViewer`, `TeethPicker` and
    `PatientDocumentsSection`.
  - B012-7: R9.

### R21 — Administration, audit, sessions (B003-1, B004-1…B004-3, B005-1)

- **Decision**:
  - B003-1:
    - Edits are kept per role (`Record<roleId, GrantMap>`) and dirty roles are marked. *Save* saves every
      dirty role (`Promise.allSettled`, failed ones kept with a banner), and *Discard* drops the current
      role's edits.
    - The R1 guard is armed while any role is dirty.
  - B004-1: Description column.
  - B004-2: row actions *History* (`forEntity`, with a banner and *Show all entries*) and *User history*
    (list `user_id`).
  - B004-3: filters and page live in `useSearchParams` and apply on change; the Apply button is removed.
  - B005-1: a second sidebar control *Sign out of all devices* opens a confirmation `Modal` and calls
    `logout(true)`.

### R22 — Language (B002-1, K3)

- **Decision**:
  - B002-1: extract `layout/LanguageToggle.tsx` from `TopHeader` and place it in `AuthLayout`'s card. The
    detector already persists the choice in `i18nextLng`.
  - K3: the value becomes «التهاب دواعم السن». No server locale holds condition labels.

### R23 — Testing approach

- **Decision**:
  - Each ID gets a failing-first test in the existing suite for its screen or module (paths in
    [quickstart.md](./quickstart.md)).
  - Server additions:
    - `tests/patients/phone.test.ts` (TS table + SQL parity)
    - extensions to `tests/patients/timeline-duplicates.test.ts`, `tests/modules/patient.test.ts`,
      `tests/appointments/transitions.test.ts`, `tests/modules/branch-settings.test.ts`,
      `tests/audit/middleware.test.ts`, `tests/rbac/middleware.test.ts` and
      `tests/treatment-plans/items.test.ts`.
  - Client: page, component and hook tests.
  - Run one server suite at a time: parallel runs exhaust Postgres connections (status report §5).

### R24 — Not changed (considered and rejected)

- **Branch delete**: not added. The audit bug is about error display, and a branch delete UI is new scope.
- **Server `/complete` accepting notes**: not needed. The client saves notes first (R17), which also gives the
  spec's "not completed if notes fail" edge case.
- **Atomic phase reorder endpoint**: not needed; renumbering needs at most n−1 PUTs.
