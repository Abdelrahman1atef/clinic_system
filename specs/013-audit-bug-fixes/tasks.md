---
description: "Task list for 013 audit bug fixes"
---

# Tasks: Audit Bug Fixes

**Input**: Design documents in `specs/013-audit-bug-fixes/`: plan.md, spec.md, research.md (R1–R24),
data-model.md, contracts/endpoints.md, contracts/ui.md and quickstart.md. Audit IDs are defined in
`docs/audits/2026-09-27-step-audit.md`.

**Tests**: required. FR-055 says every fixed bug gets a test that fails before the fix, or a walk-through step when
only a browser can show it. Write each story's tests first and make sure they fail.

**Organization**: by the spec's user stories (US1–US10). The audit ID is shown in brackets after each task.

**Constraints**:
- Run one server Jest run at a time. Parallel runs exhaust Postgres connections.
- All UI text goes through `t()` with keys in `client/public/locales/en/translation.json` **and**
  `client/public/locales/ar/translation.json`.
- Use only `components/ui` primitives and token classes.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Record the dev-DB baseline for the migration rehearsal (`SELECT count(*) FROM patients`, `SELECT count(*) FROM branches`) in `specs/013-audit-bug-fixes/quickstart.md` notes (scratch, not committed), and confirm `docker compose` Postgres (5433) and Redis are up.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the shared pieces from research R1–R7 and R10. The story phases depend on them.

- [X] T002 [P] Create `client/src/utils/date.ts` with `localToday(now = new Date())`, which returns YYYY-MM-DD from the local getters, and `addDays(date, n)`, which does UTC arithmetic on YYYY-MM-DD. Add `client/src/test/utils/date.test.ts` covering local 2026-09-28 00:30 → `'2026-09-28'`, month/year rollover, and negative days. (R7)
- [X] T003 [P] Add `readonly details?: unknown` to `ApiError` in `client/src/api/client.ts` as the 4th constructor argument. The response interceptor passes `body?.error` when it is not a field-error array. Extend `makeApiError(status, msg, fieldErrors?, details?)` in `client/src/test/mocks/api.ts`. Add a case to `client/src/test/api/client.test.ts`: an object `error` body is kept as `details`, and `fieldErrors` is `{}`. (R5)
- [X] T004 Server scopes: add `permissionScopes(effective)` to `server/src/modules/permission/permission.service.ts`, returning a `Record<"resource:action", scope>`. In `server/src/modules/auth/auth.service.ts` login, return `user.scopes` built from the same effective grants as `permissions`. Add a test in `server/tests/rbac/middleware.test.ts`: a doctor's login has `scopes['encounters:update'] === 'own'` and an owner's is `'all'`. (R6)
- [X] T005 Client permissions: add `scopes?: Record<string, string>` to `AuthUser` in `client/src/api/auth.ts`. Extend `client/src/hooks/usePermissions.ts` to return:
  - `isProvider` (`!!user.is_provider`)
  - `isApprover` (roles include owner or admin)
  - `canFully(resource, action)`: `can(...) && (user.scopes ? user.scopes[key] === 'all' : isApprover)`
  - Replace the local `APPROVER_ROLES` copies in `client/src/pages/TreatmentPlan.tsx:20` and `client/src/components/documents/documents.ts:11` with the hook or a shared constant.
  - Add `scopes` to `adminUser`/`doctorUser` in `client/src/test/mocks/api.ts`, plus a `ownerNonProvider` fixture.
  - Add cases to `client/src/test/hooks/usePermissions.test.tsx`, including the fallback when there are no scopes. (R6)
- [X] T006 Toast top layer:
  - Create `client/src/components/ui/topLayer.ts`, a module store with `pushLayer(el)` that returns an unregister function, and `useTopLayerHost()` built on `useSyncExternalStore`.
  - `client/src/components/ui/Modal.tsx`: register the dialog element while it is open.
  - `client/src/components/ui/Toast.tsx`: `ToastProvider` renders the region through `createPortal(region, host)` when a host exists.
  - Add to `client/src/test/ui/Toast.test.tsx`: a toast raised inside an open Modal is inside the dialog, can be dismissed, and does not close the Modal. After the Modal closes it renders outside any dialog. (R4, K2)
- [X] T007 Crash screen:
  - Refactor `client/src/components/ErrorBoundary.tsx` to export `CrashScreen({ error })`, built on `Card` with token classes (`bg-bg`, `bg-surface`, `shadow-md`, `p-ds-*`). It shows the translated `fallbackMessage` in the `Alert` and puts the raw `error.message` in a collapsed `<details>` labelled `errors.technical_details`.
  - Add `RouteCrashScreen`, which reads `useRouteError()`.
  - Add the `errors.technical_details` key (en "Technical details", ar "التفاصيل التقنية").
  - Rewrite `client/src/test/components/ErrorBoundary.test.tsx`: in Arabic the alert has the Arabic message and not the raw text, and the raw text sits inside a closed `<details>`. (R2, B001-1, B001-3)
- [X] T008 Data router (depends on T007):
  - `client/src/App.tsx`: replace `<BrowserRouter><AppRoutes/></BrowserRouter>` with `createBrowserRouter([{ path: '*', element: <AppRoutes />, errorElement: <RouteCrashScreen /> }])` and `<RouterProvider>`, inside `AuthProvider` and `ToastProvider`.
  - `client/src/test/render.tsx`: `renderPage` builds `createMemoryRouter([{ path: '*', element: <Routes><Route path={path} element={ui}/>{extraRoutes}</Routes> }], { initialEntries: [route or {pathname, state}] })` with `<RouterProvider>`, and gains a `state?: unknown` option.
  - Run `cd client; npm test`: every existing suite must stay green. (R1)
- [X] T009 Unsaved-changes guard (depends on T008):
  - Create `client/src/hooks/useUnsavedChangesGuard.ts(when, bypassRef?)`. While `when` is true it adds a `beforeunload` listener and a `useBlocker` predicate: `when && !bypassRef?.current && next.pathname !== current.pathname && next.pathname !== '/login'`.
  - Create `client/src/components/UnsavedChangesPrompt.tsx({ when, bypassRef?, title?, message? })`, a `Modal` with **Stay** (`blocker.reset`) and **Leave** (`blocker.proceed`).
  - Add keys `common.unsaved_title` ("Leave without saving?" / "المغادرة دون حفظ؟"), `common.unsaved_message`, `common.stay` ("Stay" / "البقاء") and `common.leave` ("Leave" / "مغادرة").
  - Add `client/src/test/components/UnsavedChangesPrompt.test.tsx`: navigating away while dirty shows the prompt; Stay keeps the page; Leave navigates; `/login` is never blocked; `beforeunload` is `defaultPrevented`. (R1)
- [X] T010 [P] Shared patient picker:
  - Create `client/src/components/patients/PatientPicker.tsx({ value, onChange, label, onError? })`, extracted from `client/src/components/appointments/BookAppointmentDialog.tsx:147-178`: `patientsApi.search` → Input + Search Button → `role="listbox"` results → selected chip with *Change*.
  - Refactor `BookAppointmentDialog.tsx` and `client/src/pages/Waitlist.tsx` (~199-223) to use it.
  - Existing `Appointments.test.tsx` and `Waitlist.test.tsx` must stay green.
  - Add `client/src/test/components/patients/PatientPicker.test.tsx`. (R10)
- [X] T011 [P] Client appointment transitions: add `APPOINTMENT_TRANSITIONS` (the v1.5 table from `data-model.md`, where `scheduled` → confirmed, **checked_in**, cancelled, no_show) and `canTransition(from, to)` to `client/src/api/appointments.ts`. Add a unit test in `client/src/test/api/appointments.test.ts`. (R15)
- [X] T012 [P] Tooth notation core:
  - Extend `client/src/components/dental/teeth.ts` with:
    - `parseToothLabel(raw, mode)`. It accepts:
      - Universal: `1–32` and `A–T`.
      - FDI: `11–48` and `51–85`.
      - Palmer: `UR|UL|LL|LR` followed by `1–8` or `A–E`, plus the bracket forms `6┘ └6 ┌6 6┐`.
      - It normalises Arabic-Indic digits, case and spaces/`-`/`.`, and returns the stored §10 number or `null`.
    - `toothNameParts(n)` → `{ quadrant: 'ur'|'ul'|'ll'|'lr', kind, primary }`.
    - `defaultChartType(dob, today)`: adult when there is no dob or the age is ≥ 12, compared on YYYY-MM-DD parts, mirroring `server/src/modules/dental/dental.service.ts:20-27`.
  - Tests in `client/src/test/components/dental/labels.test.ts`:
    - A round trip `parseToothLabel(toothLabel(t, m), m) === t.number` for all 52 teeth × 3 modes.
    - FDI `'24'` → 12, Universal `'24'` → 24, Universal `'a'` → 55, Palmer `'UL4'` → 12, `'ur e'` → 55, FDI `'٢٤'` → 12.
    - Rejects FDI `'19'`, Universal `'33'`/`'55'` and Palmer `'UR9'`.
    - `defaultChartType` at the 12th birthday. (R8, SC-005)
- [X] T013 Tooth label mode hook (depends on T012):
  - Create `client/src/hooks/useToothLabelMode.ts`, which returns `[mode, setMode]`. It uses `useSyncExternalStore` over localStorage `dental.labelMode` (valid values universal|fdi|palmer, default `universal`) plus a same-tab `dental:label-mode` window event and the cross-tab `storage` event. If localStorage throws, it falls back to a module variable.
  - Replace `readLabelMode`/`writeLabelMode` and the local state in `client/src/components/dental/DentalChartSection.tsx:27-47,81,145-148` with the hook.
  - Add `client/src/test/hooks/useToothLabelMode.test.tsx`: two components stay in sync after `setMode`.
  - Existing `DentalChartSection.test.tsx` must stay green. (R8)

**Checkpoint**: the shared pieces are in place and the full client suite is green.

---

## Phase 3: User Story 1 — Front desk can book and check in without dead ends (P1) 🎯 MVP

**Goal**: booking from the profile loads slots, unconfirmed arrivals check in, follow-ups open on their date, and "today" is local.
**Independent test**: [spec US1](./spec.md); quickstart manual steps 1–2.

- [X] T014 [P] [US1] Server test first. In `server/tests/appointments/transitions.test.ts`, add a free day to `DAYS` (e.g. `nextDate(3, 9)`) and add two cases:
  - "checks in a Scheduled appointment directly (v1.5)": 200, `status: 'checked_in'`, `check_in_time` set, message `messages.appointment_checked_in`, then `start` → `in_progress`.
  - "still refuses check-in from cancelled, no_show and checked_in": 409 `errors.invalid_transition`. (B007-2)
- [X] T015 [US1] In `server/src/modules/appointment/appointment.constants.ts:11`, set `scheduled: ['confirmed', 'checked_in', 'cancelled', 'no_show']`. Run `server/tests/appointments`. (B007-2)
- [X] T016 [P] [US1] Client tests first, in `client/src/test/pages/Appointments.test.tsx`:
  - (a) `providersApi.list` returns a deferred promise. Render with `state: { bookPatient }`, then resolve `[drA, drB]`. `slots` is called with `provider_id: 'u2'`, the provider select has value `u2`, and after picking a slot *Book* is enabled.
  - (b) State `{ bookPatient, date: '2026-10-11' }` → `calendar` and `slots` are called with that date, and the dialog date input shows it.
  - (c) A `cancelled` appointment shows no *Check in* and shows *Re-book*. A `scheduled` one shows *Check in*.
  - (d) With `vi.useFakeTimers({ toFake: ['Date'] })` set to local 2026-09-28 00:30, the first `calendar` call uses `date: '2026-09-28'`.
  - (B007-1, B007-2, B007-5, B007-6)
- [X] T017 [US1] In `client/src/components/appointments/BookAppointmentDialog.tsx`, add an effect keyed on `[open, providers, initial?.provider_id]`. When the current `providerId` is empty or not in `providers`, it selects `initial.provider_id` if it is in the list, otherwise `providers[0].id`. Replace `today()` with `localToday()` from `utils/date`, including `min=`. (B007-1, B007-6)
- [X] T018 [US1] In `client/src/pages/Appointments.tsx`:
  - Read router state `{ bookPatient, date, providerId }`. If `date` is set, `setDate(date)`. Open the booking with `{ patient, date, provider_id: providerId ?? (isProviderOnly ? user.id : undefined) }`.
  - Replace `today()`/`addDays` with `utils/date`.
  - Initialise `providerId` from `isProviderOnly ? user.id : ''`, computing `isProviderOnly` above the state declarations, so the first calendar request is already scoped.
  - (B007-5, B007-6, K4)
- [X] T019 [US1] In `client/src/pages/Encounter.tsx`, *Book follow-up* also sends `providerId: encounter.provider.id` in the router state. (B007-5)
- [X] T020 [US1] In `client/src/components/appointments/AppointmentDialog.tsx`, gate every transition button with `canTransition(appointment.status, target)`:
  - confirm → `confirmed`, check-in → `checked_in`, start → `in_progress`, complete → `completed`, no-show → `no_show`, cancel → `cancelled`, re-book → `scheduled`.
  - Reschedule stays scheduled/confirmed.
  - (B007-2)
- [X] T021 [US1] Rewrite the flaky K4 test "locks a doctor to their own calendar" in `client/src/test/pages/Appointments.test.tsx`:
  - `waitFor` a `calendar` call with `provider_id: 'u2'`.
  - Assert every call has `provider_id === 'u2'`.
  - Then assert the Dina Doctor gridcell exists and there is no Provider select.
  - (K4)
- [X] T022 [P] [US1] Replace the UTC `today` in `client/src/components/treatment-plans/CompleteItemDialog.tsx:14` and any other `toISOString().slice(0, 10)` "today" in `client/src/**` with `localToday()`. Use `grep -rn "toISOString().slice(0, 10)" client/src` to find them. (B007-6)

**Checkpoint**: US1 passes its tests; booking and check-in have no dead ends.

---

## Phase 4: User Story 2 — Patient records can be corrected and found by any phone format (P1)

**Goal**: an edit-patient screen, phone matching across formats, and the duplicates, filter and alert fixes.
**Independent test**: [spec US2](./spec.md); quickstart steps 3–4.

- [X] T023 [P] [US2] Server phone core: create `server/src/shared/phone.ts` with:
  - `COUNTRY_PHONE`, with the entries SA 966/[9]/trunk, AE 971/[8,9]/trunk, KW 965/[8], QA 974/[8], BH 973/[8], OM 968/[8], EG 20/[8,9,10]/trunk and JO 962/[8,9]/trunk.
  - `MIN_PHONE_SEARCH_DIGITS = 6`.
  - `canonicalPhone(raw, iso)` and `phoneSearchNeedle(q, iso)`, following the rules in `data-model.md` ("Canonical rules" / "Search needle").
  - (B008-1, R11)
- [X] T024 [US2] Migration:
  - In `server/prisma/schema.prisma` (Patient), add `phone_normalized String?` and `@@index([phone_normalized])`.
  - Hand-write `server/prisma/migrations/20260927100000_patient_phone_normalized/migration.sql`:
    - A header citing 013 B008-1 / MVP v1.5 §7 rule 3.
    - `ALTER TABLE "patients" ADD COLUMN "phone_normalized" TEXT;`
    - `CREATE OR REPLACE FUNCTION canonical_phone(raw TEXT, country TEXT) RETURNS TEXT … LANGUAGE plpgsql IMMUTABLE`, with the same map and rules as `phone.ts`. It detects `+` on the trimmed raw value, matches `upper(btrim(country))`, and returns plain digits for an unknown country or a wrong length.
    - `UPDATE "patients" p SET "phone_normalized" = canonical_phone(p."phone", b."country") FROM "branches" b WHERE b."id" = p."branch_id";`
    - `CREATE INDEX "patients_phone_normalized_idx" ON "patients"("phone_normalized");`
  - Apply it with `npm run prisma:migrate -- --name patient_phone_normalized`, or `prisma migrate dev` using the hand-written file. Stop the dev server first (Windows EPERM).
  - Verify `prisma migrate diff` shows no drift against the shadow DB, and that dev row counts are unchanged with 0 NULL `phone_normalized` values.
  - (B008-1, R11)
- [X] T025 [P] [US2] Server tests first. Create `server/tests/patients/phone.test.ts`:
  - A `canonicalPhone` table: SA local, spaced `+966`, `00966`, bare `966…`, 9-digit bare, dashes, wrong length → digits, one case per country, `US` → digits, `+2010…` at SA kept, lowercase `sa`.
  - `phoneSearchNeedle`: fewer than 6 digits → null; `050123` → `+96650123`.
  - **SQL parity**: `SELECT canonical_phone($raw, $iso)` equals the TS result for every case.
  - (B008-1)
- [X] T026 [P] [US2] Server tests first. Extend `server/tests/patients/timeline-duplicates.test.ts`:
  - Register `+966 50 123 4567`. Then `GET /patients/search?q=` with each of `0501234567`, `966501234567`, `+966 50 123 4567`, `050-123-4567` and `501234567` finds it, and so does `POST /patients/search {q}`.
  - Registering the same name with `0501234567` puts the first patient in `possible_duplicates`, and `GET /patients/duplicates?phone=0501234567` lists it.
  - A stored `+2010…` is not found by `010…`.
  - `status:'all'` returns active, inactive and deceased patients; an omitted status returns active only; `status:'bogus'` → 400.
  - (B008-1, B008-4)
- [X] T027 [US2] Phone validation. In `server/src/shared/validation.ts`, `phone()` tests `PHONE_PATTERN` against the value with `[\s\-().]` removed, using `.custom`, and stores the value as typed. (B008-1)
- [X] T028 [US2] Patient repository, `server/src/modules/patient/patient.repository.ts`:
  - `findOrganizationOfBranch` also selects `country`.
  - Quick search: when a needle is given, add `{ phone_normalized: { contains: needle } }` to the OR and keep the raw `phone contains` arm.
  - `advancedWhere`: add the same `phone_needle` arm; `status === 'all'` → no status filter; otherwise `status ?? 'active'`.
  - `findDuplicates`: `OR: [{ phone_normalized: canonical }, { phone: { in: phones } }]`.
  - (B008-1, B008-4)
- [X] T029 [US2] Patient service, `server/src/modules/patient/patient.service.ts`:
  - Remove `normalisePhone`.
  - `createPatient` sets `phone_normalized = canonicalPhone(data.phone, branch.country)`. `updatePatient` recomputes it when `phone` is sent, looking up the country through `findOrganizationOfBranch(existing.branch_id)`.
  - Quick and advanced search compute the needle from the effective branch's country, and only look the branch up when the query has at least 6 digits.
  - Duplicates take an optional `branch_id` for the country.
  - `serialize` strips `phone_normalized`.
  - `assertEmergencyContactForMinor` uses `'field' in data` checks instead of `??`.
  - (B008-1, B008-2)
- [X] T030 [US2] Patient constants, validator and controller:
  - `server/src/modules/patient/patient.constants.ts`: add `PATIENT_STATUS_FILTERS = [...PATIENT_STATUSES, 'all']`.
  - `patient.validator.ts`: the advanced-search `status` uses `PATIENT_STATUS_FILTERS`. In the update validator, `first_name`, `last_name` and `phone` are `.optional()` (undefined only) → `notEmpty` with `validation.required` → length/pattern.
  - `patient.controller.ts`: duplicates pass `currentUser(req).branch_id`.
  - Run `server/tests/patients` and `server/tests/modules/patient.test.ts`.
  - (B008-1, B008-2, B008-4)
- [X] T031 [P] [US2] Server tests first. Extend `server/tests/modules/patient.test.ts`:
  - PUT `first_name: ''` → 400 with `validation.required` on `first_name`.
  - PUT `phone: null` → 400, not 500.
  - PUT `email: null, allergies: []` clears both.
  - PUT with a spaced phone → 200, and search by the local format finds the patient.
  - Clearing a minor's emergency contact → 400.
  - Registering without a gender → `data.gender === null`.
  - (B008-2, B001-2)
- [X] T032 [P] [US2] K1, test first. In `server/tests/audit/middleware.test.ts`:
  - `POST /api/v1/patients/search` writes no `create patient` entry.
  - `resolveRoute('POST','/api/v1/patients/search')` is null.
  - `POST /patients` and `/documents/upload` still resolve to `create`.
  - Then implement: add `unaudited?: string[]` to the resource interface in `server/src/modules/audit/audit.registry.ts`, give patients `unaudited: ['search']`, and in `server/src/modules/audit/audit.constants.ts` after `if (!resource) return null;` add `if (sub && !id && resource.unaudited?.includes(sub)) return null;`.
  - (K1)
- [X] T033 [P] [US2] Client `Alert` icon: add an optional `icon?: ReactNode` to `client/src/components/ui/Alert.tsx`, rendered before the content with `aria-hidden`. In `client/src/pages/PatientProfile.tsx`, pass the prepared alert icons (`h-4 w-4`). Test in `client/src/test/pages/PatientProfile.test.tsx`: each allergy, chronic and medication alert contains an svg. (B008-5)
- [X] T034 [US2] Patient form extraction:
  - Create `client/src/components/patients/PatientForm.tsx` from `client/src/pages/AddPatient.tsx`. It owns the form data, `useFieldErrors` and loading, and renders the form.
  - Props: `initialValues`, `submitLabel`, `onSubmit(values)` (rethrows `ApiError`), `onValuesChange?` and `notice?`.
  - Helpers: `EMPTY_PATIENT_FORM`; `toFormValues(patient)` (arrays joined with `', '`, `date_of_birth.slice(0,10)`, null → `''`); `changedFields(initial, next)` (only edited fields; an emptied optional field → `null`; a cleared list → `[]`; gender `''` → `null`).
  - Gender starts as `''`, with an enabled first option `add_patient.gender_unspecified` ("Not specified" / "غير محدد"). Create omits an empty gender. (Amended 2026-11-06, DOC-02: superseded by MVP v1.14 / 026 D21 - create now refuses an empty gender, `patient.validator.ts:93`.)
  - `AddPatient.tsx` keeps its PageHeader, the duplicate debounce (via `onValuesChange`) and the warning (via `notice`).
  - The existing `client/src/test/pages/AddPatient.test.tsx` stays green. Add: gender starts empty, and `create` is called with `gender` undefined.
  - (B008-2, B001-2)
- [X] T035 [US2] Duplicate status badge: in `client/src/pages/AddPatient.tsx`, show `<Badge variant="warning">{t('patients.status_<status>')}</Badge>` on non-active duplicate matches. Test in `AddPatient.test.tsx`: an inactive match shows "Inactive" and an active one has no badge. (B008-3)
- [X] T036 [US2] Edit patient page:
  - Create `client/src/pages/EditPatient.tsx`. It loads `patientsApi.get(id)` (Skeleton, or EmptyState when not found). Submitting sends `changedFields` through `patientsApi.update(id, patch)` (skipped when empty), toasts `edit_patient.saved`, and navigates to `/patients/:id`.
  - Add the route `patients/:id/edit`, wrapped in `RequirePermission permission="patients:update"`, to `client/src/App.tsx`.
  - Add the `UpdatePatientInput` type (every create field except `branch_id`, optional and nullable) to `client/src/api/patients.ts`.
  - On the `PatientProfile.tsx` quick actions, add an *Edit patient* button when `can('patients','update')`.
  - New keys:
    - `edit_patient.title` (Edit patient / تعديل بيانات المريض)
    - `edit_patient.submit` (Save changes / حفظ التغييرات)
    - `edit_patient.saved` (Patient details updated / تم تحديث بيانات المريض)
    - `patient_profile.edit_patient`
  - (B008-2)
- [X] T037 [P] [US2] Client tests:
  - Create `client/src/test/pages/EditPatient.test.tsx`: pre-filled fields; only changed fields are sent (e.g. `{ allergies, phone }`); a cleared email is sent as `null`; a 400 field error shows under its control; navigates to the profile.
  - `PatientProfile.test.tsx`: *Edit patient* shows for the admin and not for the doctor.
  - (B008-2)
- [X] T038 [US2] Patients list *All*:
  - In `client/src/pages/PatientsList.tsx`, the initial and reset status is `'active'`, *All* sends `status: 'all'`, and the `Filters.status` type is `PatientStatus | 'all'`.
  - In `client/src/api/patients.ts`, the advanced-search `status` type gains `'all'`.
  - Tests in `client/src/test/pages/PatientsList.test.tsx`: the first call has `status: 'active'`, and choosing All sends `'all'`.
  - (B008-4)

**Checkpoint**: US2 passes its tests. The migration is rehearsed on the dev DB.

---

## Phase 5: User Story 3 — Clinical entries are never lost or recorded on the wrong tooth (P1)

**Goal**: notes survive, the tooth field follows the chart's notation, saves refresh in place, and procedures can be cancelled.
**Independent test**: [spec US3](./spec.md); quickstart steps 5–6.

- [X] T039 [P] [US3] Client tests first, in `client/src/test/pages/Encounter.test.tsx`:
  - Type notes, add a diagnosis → the textarea keeps the text and `get` is called once, with no skeleton.
  - Type notes, then Complete → `update` is called with the notes **before** `complete('e1')`.
  - `update` rejects → `complete` is not called and the error is shown.
  - *Book follow-up* with a dirty follow-up → `update`, then navigation. If `update` fails, stay on the page.
  - Type notes, click *Back* → the unsaved prompt appears.
  - A language switch keeps the unsaved notes.
  - (B009-1, B009-3)
- [X] T040 [US3] Encounter notes, in `client/src/pages/Encounter.tsx`:
  - Split `load` so the initial load is the only place that sets `loading` and fills the drafts. Drop `t` from its dependencies (use `i18n.t` inside).
  - Derive `notesDirty` and `followUpDirty`, only when `isOpen && canUpdate`, computed before the early returns.
  - Add `flushPending()`, which makes one `encountersApi.update` with the dirty fields and then calls `setEncounter`.
  - `complete()` flushes first; on error it calls `form.setFromError`, closes the confirmation and returns.
  - `bookFollowUp()` flushes, sets `bypassGuard.current = true`, then navigates.
  - Render `<UnsavedChangesPrompt when={notesDirty || followUpDirty} bypassRef={bypassGuard} title={t('encounter.unsaved.title')} message={t('encounter.unsaved.message')} />`.
  - New keys:
    - `encounter.unsaved.title` (Unsaved notes / ملاحظات غير محفوظة)
    - `encounter.unsaved.message` (Your notes are not saved. Leave this visit anyway? / لم تُحفظ ملاحظاتك. هل تريد مغادرة الزيارة على أي حال؟)
  - (B009-1)
- [X] T041 [US3] Encounter in-place refresh, in `client/src/pages/Encounter.tsx`:
  - The diagnosis/procedure dialogs' `onSaved(row)` upserts by id in `encounter.diagnoses`/`encounter.procedures` (replace, or append; the server orders by `created_at`). Removing a diagnosis filters it out.
  - A refresh failure shows a toast, not a page error.
  - Add a `plansVersion` counter, bumped on procedure save, and use it instead of `procedures.length` as the dependency of the plans card effect.
  - (B009-3, P7)
- [X] T042 [P] [US3] Client tests first, in `Encounter.test.tsx`:
  - Edit a procedure → *Cancel procedure* → confirm → `updateProcedure('p1', { status: 'cancelled' })`, the row shows Cancelled (muted), a toast appears, and the visit total excludes it.
  - The dialog of a cancelled procedure has no *Cancel procedure*.
  - *Keep procedure* makes no call.
  - (B009-5)
- [X] T043 [US3] Cancel procedure:
  - In `client/src/components/encounters/ProcedureDialog.tsx`, when `procedure && procedure.status !== 'cancelled'`, add a danger footer button *Cancel procedure* → `confirmingCancel` state, which shows an in-modal confirmation (an Alert, plus footer buttons *Keep procedure* / danger *Cancel procedure*). Confirming calls `encountersApi.updateProcedure(id, { status: 'cancelled' })` (status only), then `onSaved(saved)`.
  - In `Encounter.tsx`, mute cancelled rows, add a visit total row that sums the non-cancelled `total_price`, and toast `encounter.procedure.cancelled_toast`.
  - New keys:
    - `encounter.procedure.cancel_action` (Cancel procedure / إلغاء الإجراء)
    - `encounter.procedure.cancel_confirm` (Cancel this procedure? It no longer counts toward the visit, and any plan item or chart work it completed is reverted.)
    - `encounter.procedure.keep` (Keep procedure / الإبقاء على الإجراء)
    - `encounter.procedure.cancelled_toast` (Procedure cancelled / تم إلغاء الإجراء)
    - `encounter.procedure.visit_total` (Visit total / إجمالي الزيارة)
  - (B009-5)
- [X] T044 [US3] Create `client/src/components/dental/ToothNumberInput.tsx({ value, onChange(n, invalid), name, label, error })`:
  - A text `Input` (`dir="ltr"`) that holds the typed text, parsed with `parseToothLabel(text, mode)` using the mode from `useToothLabelMode()`.
  - The hint shows `dental.tooth_name` ("{{quadrant}} {{kind}}", with the quadrant from the existing `dental.filters.ur/ul/ll/lr` and the kind from the new `dental.tooth_kind.*` / `dental.tooth_kind_primary.*`) when valid, otherwise `dental.tooth_input.hint_<mode>`.
  - On blur, a non-empty invalid value shows `dental.tooth_input.invalid`.
  - On a mode change, it re-labels the chosen tooth with `toothLabel` and does not re-read the number.
  - Add every key in en and ar:
    - permanent kinds: central_incisor, lateral_incisor, canine, first_premolar, second_premolar, first_molar, second_molar, third_molar
    - primary kinds: central_incisor, lateral_incisor, canine, first_molar, second_molar
    - `hint_universal` "1–32, or A–T for primary teeth"; `hint_fdi` "11–48, or 51–85 for primary teeth"; `hint_palmer` "Quadrant and tooth, e.g. UR6 or UL D"; `invalid` "Not a tooth in {{notation}} numbering"
  - (B010-1)
- [X] T045 [US3] Use `ToothNumberInput` in `client/src/components/encounters/ProcedureDialog.tsx` (replacing the `type="number"` input at ~246) and in `client/src/components/treatment-plans/PlannedProcedureDialog.tsx` (~134). Keep the stored number in the draft, call the existing `changeTooth` with it, and refuse to submit while it is invalid (field error on `tooth_number`). (B010-1)
- [X] T046 [P] [US3] Tests:
  - `client/src/test/pages/Encounter.test.tsx`: with `localStorage['dental.labelMode']='fdi'`, typing `24` in *Add procedure* shows "Upper left first premolar" and `addProcedure` receives `tooth_number: 12`. An invalid value blocks the save. A mode change re-labels the field. The existing surfaces test still passes.
  - `client/src/test/pages/TreatmentPlan.test.tsx`: the same FDI case for the planned-procedure dialog.
  - (B010-1)
- [X] T047 [US3] Dental chart refresh, in `client/src/components/dental/DentalChartSection.tsx`:
  - Keep `load` for the first load only.
  - Add `refreshTeeth()`, which reloads the teeth only and leaves `selectedIds`, `filters` and `loading` alone. On error, show a toast.
  - `ConditionDialog.onSaved`: for an array result (bulk), `clearSelection()` then `refreshTeeth()`; otherwise just `refreshTeeth()`.
  - PlanTeethDialog: `clearSelection(); refreshTeeth()`. Chart settings: `setChart(updated); refreshTeeth()`.
  - Tests in `client/src/test/components/dental/DentalChartSection.test.tsx`: select tooth 14, save a condition → the tooth panel and "X-rays & photos" card stay, and `getChart` is called once. The existing bulk test still clears the selection.
  - (B010-2, P7)

**Checkpoint**: US3 passes its tests.

---

## Phase 6: User Story 4 — Uploads always report what happened (P1)

**Goal**: the upload dialog reports every result, retries only what can succeed, and confirms success visibly.
**Independent test**: [spec US4](./spec.md); quickstart step 7.

- [X] T048 [P] [US4] Tests first, in `client/src/test/components/documents/DocumentUploadDialog.test.tsx`:
  - A mix of a valid JPEG, a server 400 and a local 25 MB file → `onClose` is not called, every row shows its result, `onUploaded` is called once with 1 DTO, and there is no success toast.
  - All files succeed → the toast names the file (one) or the count (many), then `onClose` is called.
  - All files fail → the dialog stays open and there is no toast.
  - Rewrite the existing retry test so a 503 or `ApiError(0)` is retried and succeeds, while a 400 or 413 shows no Retry and shows "Choose a different file".
  - Precheck-only failures → no Retry, and `upload` is never called.
  - A mix → only network/5xx rows are re-sent.
  - (B012-1, B012-5)
- [X] T049 [US4] In `client/src/components/documents/DocumentUploadDialog.tsx`:
  - `FileRow` gains `retryable`. Precheck errors are `false`. In `uploadOne`'s catch, `retryable = status === 0 || status === 429 || status >= 500`.
  - After each run in `handleUpload`/`handleRetry`: if there are results, call `onUploaded(results)` once. If every row is now `success`, show a toast (`documents.toast.uploaded_one` `{name, category}` or `uploaded_many` `{count, category}`) and call `onClose()`. Otherwise stay open.
  - *Retry failed* resends only rows that are errors and retryable, and is shown only when such rows exist.
  - Non-retryable rows show `documents.results.needs_different_file`.
  - New keys:
    - `documents.toast.uploaded_one` ("{{name}} uploaded ({{category}})" / "تم رفع {{name}} ({{category}})")
    - `documents.toast.uploaded_many` ("{{count}} files uploaded ({{category}})" / "تم رفع {{count}} ملفات ({{category}})")
    - `documents.results.needs_different_file` ("Choose a different file" / "اختر ملفًا آخر")
  - (B012-1, B012-5)
- [X] T050 [US4] Remove `setUploadOpen(false)` from the `onUploaded` handlers in `client/src/components/documents/PatientDocumentsSection.tsx` (~155-159), `EncounterDocumentsCard.tsx` (~73-76) and `ToothDocumentsCard.tsx` (~75-78), so they only refresh. Update their tests: after a success the list reloads and the dialog closes (it closes itself); after a failure it stays open. (B012-1)
- [X] T051 [P] [US4] In `client/src/components/documents/DocumentViewer.tsx` (~91, ~103), the toasts use `documents.toast.archived` ("Document archived" / "تمت أرشفة المستند") and `documents.toast.restored` ("Document restored" / "تمت استعادة المستند"). Add archive and restore toast tests to `client/src/test/components/documents/DocumentViewer.test.tsx`. (B012-4)

**Checkpoint**: US4 passes its tests. All P1 stories are complete; this is the MVP.

---

## Phase 7: User Story 5 — Visit actions only for people and states that can use them (P2)

**Goal**: providers-only visit actions, no *Reopen* for doctors, resuming an existing visit, the checked-in appointment on the profile, and one start action.
**Independent test**: [spec US5](./spec.md); quickstart step 8.

- [X] T052 [P] [US5] Create `client/src/components/encounters/startVisit.ts` with `startVisitFromAppointment(appointmentId)`. It calls `encountersApi.create({ appointment_id })`. On `isApiError && status === 409 && typeof details?.encounter_id === 'string'` it returns that id; otherwise it rethrows. (B009-4, R5)
- [X] T053 [P] [US5] Tests first, in `client/src/test/pages/Appointments.test.tsx`:
  - `create` rejects with a 409 and details `{ encounter_id: 'e9' }` → *Start visit* renders the `/encounters/e9` route with no banner.
  - The non-provider owner sees no *Start visit* on a checked-in appointment.
  - A provider sees *Start visit* and not *Start*; a receptionist still sees *Start*. Update the existing test at ~136.
  - (B009-4, B009-6, B009-8)
- [X] T054 [US5] In `client/src/components/appointments/AppointmentDialog.tsx`:
  - `startVisit` uses `startVisitFromAppointment` and navigates to the returned id.
  - `showStartVisit = isProvider && can('encounters','create') && (checked_in || in_progress)`.
  - Render the plain *Start* only when `canUpdate && status === 'checked_in' && !showStartVisit`.
  - (B009-4, B009-6, B009-8)
- [X] T055 [US5] In `client/src/pages/Encounter.tsx`:
  - *Reopen* requires `encounter.status === 'completed' && canFully('encounters','update')`.
  - *Complete visit* requires `isOpen && isProvider`.
  - `saveFollowUp` toasts `encounter.follow_up_saved` ("Follow-up saved" / "تم حفظ المتابعة").
  - Tests in `Encounter.test.tsx`: invert the ~243 test so a doctor has no *Reopen* and the admin does; the non-provider owner has no *Complete visit*; the follow-up toast appears.
  - (B009-2, B009-6, B009-8)
- [X] T056 [US5] Profile checked-in appointment, in `client/src/pages/PatientProfile.tsx`:
  - When `isProvider && can('encounters','create') && can('appointments','read')`, load `appointmentsApi.list({ patient_id, provider_id: user.id, date: localToday() })` and pick the first `checked_in`/`in_progress`.
  - Render at the top of the quick actions `patient_profile.todays_appointment` ("{{status}} {{time}} · {{provider}}"), plus *Start visit*, which uses `startVisitFromAppointment` and navigates.
  - Rename *New encounter* to `patient_profile.walk_in_visit` ("Walk-in visit" / "زيارة بدون موعد"), gated on `isProvider`. It keeps `create({ patient_id })`.
  - Remove the unused `patient_profile.new_encounter` key.
  - (B009-7, B009-6)
- [X] T057 [P] [US5] Tests in `client/src/test/pages/PatientProfile.test.tsx`:
  - A checked-in appointment renders the line and *Start visit*; clicking it calls `create({appointment_id})` and navigates.
  - With no appointment today, only *Walk-in visit* shows, and it calls `create({patient_id})`.
  - The `list` call carries `patient_id`, `provider_id` and `date`.
  - The non-provider owner sees neither.
  - (B009-7, B009-6)

**Checkpoint**: US5 passes its tests.

---

## Phase 8: User Story 6 — Appointment list view and doctors' own schedule (P2)

**Independent test**: [spec US6](./spec.md); quickstart step 9.

- [X] T058 [P] [US6] Tests first, in `client/src/test/pages/Appointments.test.tsx`:
  - Mock `appointmentsApi.list` → `{ items, total, skip, take }`.
  - Switch View to *List* → `list` is called with from/to/skip/take.
  - Pick a patient via the picker → `patient_id` is sent.
  - Clicking a row opens the dialog.
  - As a doctor: no provider filter, and `provider_id: 'u2'` is sent.
  - *My schedule* for the doctor opens the schedule dialog, and `getSchedule('u2')` is called. The receptionist doesn't see it.
  - (B007-3, B007-4)
- [X] T059 [US6] Create `client/src/components/appointments/AppointmentList.tsx`, following the `pages/Encounters.tsx` pattern: `FilterBar`, then `TableCard`/`Table`, then `Pagination` (TAKE 20).
  - Filters:
    - from/to `Input type=date` (default the current date to +6 days)
    - provider `Select` (hidden for provider-only users, who send `user.id`)
    - room `Select` ("All rooms")
    - status `Select` ("All statuses")
    - patient `PatientPicker`
  - Changing a filter resets to page 1.
  - Columns: number, date, time, patient (Arabic-aware), provider (`providerName`), room, type, status (`Badge` with `STATUS_VARIANT`). The number button calls `onSelect`.
  - A `reloadKey` prop triggers a reload.
  - (B007-3)
- [X] T060 [US6] In `client/src/pages/Appointments.tsx`:
  - The view select gains `list` (`appointments.views.list`). In list view the calendar load is skipped, the date arrows and group-by are hidden, and `AppointmentList` is rendered. It opens the existing `AppointmentDialog`, and `onChanged` bumps its `reloadKey`.
  - Add a *My schedule* header button when `isProvider`. It opens `ProviderScheduleDialog` with `provider={user}`, and `onSaved` toasts `schedule.saved` and reloads.
  - New keys:
    - `appointments.views.list` (List / قائمة)
    - `appointments.from` (From / من)
    - `appointments.to` (To / إلى)
    - `appointments.all_rooms` (All rooms / كل الغرف)
    - `appointments.all_statuses` (All statuses / كل الحالات)
    - `appointments.any_patient` (Any patient / أي مريض)
    - `appointments.number` (Number / الرقم)
    - `appointments.my_schedule` (My schedule / جدولي)
  - (B007-3, B007-4)

**Checkpoint**: US6 passes its tests.

---

## Phase 9: User Story 7 — Treatment plan controls match the plan rules (P2)

**Independent test**: [spec US7](./spec.md); quickstart step 10.

- [X] T061 [P] [US7] Server, test first. In `server/tests/treatment-plans/items.test.ts` (~92-94), assert the over-total discount refusal body `error` equals `[{ field: 'total_discount', message: msg('errors.plan_discount_exceeds_total') }]`. Implement in `server/src/modules/treatment-plan/treatment-plan.service.ts` `updatePlan` (~326-331): throw `AppError(409, 'errors.plan_discount_exceeds_total', [{ field: 'total_discount', key: 'errors.plan_discount_exceeds_total' }])`, keeping the status and message. Also order phases `[{ sort_order: 'asc' }, { phase_number: 'asc' }]` in `server/src/modules/treatment-plan/treatment-plan.repository.ts` (~42). (B011-2, B011-3)
- [X] T062 [P] [US7] In `client/src/components/treatment-plans/status.ts`, `planActions` adds `canEditContent: write && groups.has('content')` and `canCancelItem: write && status !== 'draft' && groups.has('content')`. Create `client/src/test/components/treatment-plans/status.test.ts`: a table over role (approver/not) × status for these flags. (B011-1, B011-5)
- [X] T063 [P] [US7] Tests first, in `client/src/test/pages/TreatmentPlan.test.tsx`:
  - Owner on an accepted plan: *Cancel item* on an open row → confirm → `updateItem('i1', { status: 'cancelled' })` and a reload.
  - Doctor on an accepted plan: no *Cancel item*, no phase *Edit*/*Move*, and the approval hint is shown.
  - Draft plan: trash, not Cancel item. A completed item has no Cancel.
  - The superseded test clicks Cancel item and then Confirm.
  - Draft discount: header Edit → 30 → `update` is called with `{ title, total_discount: 30 }` and **no** `provider_id`.
  - Accepted: the discount field is disabled with the hint.
  - Move down on phase 1 → `updatePhase('ph1', {sort_order: 2})` and `('ph2', {sort_order: 1})`. Move up is disabled on the first phase.
  - Owner on an accepted plan: item Edit → change notes → `updateItem` is called with exactly `{ notes }`.
  - The Accept button reads *Accept plan* and Complete reads *Mark completed*. Update the existing clicks at ~156 and ~267.
  - (B011-1, B011-2, B011-3, B011-5, B011-6)
- [X] T064 [US7] In `client/src/pages/TreatmentPlan.tsx`:
  - Rename `cancelSupersededItem` → `cancelItem`, called through a `cancelItemId` confirmation Modal with `treatment_plan.confirm_cancel_item`.
  - Row action *Cancel item* when `actions.canCancelItem` and the item is planned/scheduled. The superseded-alert button uses the same confirmation.
  - Phase *Edit* is gated on `actions.canEditContent`.
  - Move up/down (`ArrowUp`/`ArrowDown` icon buttons with `treatment_plan.actions.move_up/move_down` aria-labels) when `canEditContent && phases.length > 1`. It renumbers 1..n with `updatePhase` only where `sort_order` changes, disables the buttons while running, then reloads.
  - Phase titles show the position `index + 1`, and the same goes for `PlanTeethDialog.tsx` ~152.
  - Phase trash on non-draft plans only when the phase has no open items.
  - Pass `pricesLocked`, `providerLocked` and `contentLocked` to the dialogs.
  - (B011-1, B011-3, B011-5)
- [X] T065 [US7] In `client/src/components/treatment-plans/PlanFormDialog.tsx`:
  - Edit mode adds `<Input type="number" name="total_discount" min=0 step=0.01>` labelled `treatment_plan.totals.discount`, disabled with the `treatment_plan.hints.prices_locked` hint when `pricesLocked`.
  - The provider `Select` is disabled when `providerLocked`.
  - On edit it sends only changed fields: `provider_id` only when it changed, and `total_discount` only when it changed.
  - It shows the server field error.
  - (B011-2, B011-5)
- [X] T066 [US7] In `client/src/components/treatment-plans/PlannedProcedureDialog.tsx`, add a `contentLocked` prop that disables service, name, tooth, surfaces and kind (the provider stays editable when allowed). On edit it builds the payload only from fields that changed compared to `item`. (B011-5)
- [X] T067 [US7] In `client/src/components/treatment-plans/AcceptPlanDialog.tsx:52` and `CompleteItemDialog.tsx:52`, the submit labels become `treatment_plan.actions.accept_plan` (Accept plan / قبول الخطة) and `treatment_plan.actions.mark_completed` (Mark completed / تحديد كمكتمل). Add `treatment_plan.confirm_cancel_item`, `treatment_plan.actions.move_up` (Move up / نقل لأعلى) and `move_down` (Move down / نقل لأسفل). (B011-6, B011-1, B011-3)
- [X] T068 [US7] Patient filter on the plans list:
  - In `client/src/pages/TreatmentPlans.tsx`, use `[searchParams, setSearchParams]`. Add a FilterBarItem: a `PatientPicker` when no filter is set; otherwise a chip "Name · P-number" with *Clear*.
  - The name comes from router `state.patient`, else `patientsApi.get`, else `items[0]?.patient`.
  - `client/src/components/treatment-plans/PatientPlansSection.tsx` gains a *View all plans* ghost button that navigates to `/treatment-plans?patient_id=…` with `{ state: { patient } }`.
  - Keys: `treatment_plans.filters.clear_patient`, `patient_profile.treatment_plans.view_all` (View all plans / عرض كل الخطط).
  - Tests in `client/src/test/pages/TreatmentPlans.test.tsx` (`?patient_id` → `list` is called with it and the chip shows; Clear → no `patient_id`; pick → id sent) and `PatientProfile.test.tsx` (the link navigates).
  - (B011-4)

**Checkpoint**: US7 passes its tests.

---

## Phase 10: User Story 8 — Chart and documents agree with each other (P2)

**Independent test**: [spec US8](./spec.md).

- [X] T069 [P] [US8] Chart type on initialisation:
  - `client/src/components/dental/DentalChartSection.tsx` gains a `patientDateOfBirth?: string | null` prop. The empty state shows an Adult/Child `Select` (`dental.settings_dialog.chart_type`, `dental.chart_type.adult/child`) preset with `defaultChartType(dob, localToday())`, next to *Initialise*, which calls `dentalApi.initChart(patientId, { chart_type })`.
  - Pass `patient.date_of_birth` from `client/src/pages/PatientProfile.tsx` and `encounter.patient.date_of_birth` from `client/src/pages/Encounter.tsx`.
  - Fix `initChart`'s catch so it shows the server message.
  - Tests: `PatientProfile.test.tsx` (a 5-year-old is preset to Child; choosing Adult sends `chart_type: 'adult'`) and `DentalChartSection.test.tsx` (no dob → Adult).
  - (B010-3)
- [X] T070 [P] [US8] In `client/src/components/dental/ToothPanel.tsx` (~68-69), the status-change catch shows `isApiError(err) ? (Object.values(err.fieldErrors)[0] ?? err.message) : t('errors.unexpected')`, and `saveTooth` renders `form.banner` in an `Alert`. Test in `client/src/test/components/dental/ToothPanel.test.tsx`: a 409 "Cannot change a treated condition" is shown. (B010-4)
- [X] T071 [US8] Documents refresh context (R9):
  - Create `client/src/components/documents/DocumentsRefresh.tsx`: `DocumentsRefreshContext`, a provider component, and `useDocumentsRefresh()`, which falls back to a local counter.
  - `PatientDocumentsSection`, `ToothDocumentsCard` and `EncounterDocumentsCard` reload on `version` and call `bump()` after upload, edit, archive and restore.
  - `client/src/pages/PatientProfile.tsx` provides the context. The timeline reloads when `version` changes, and the timeline viewer's `onChanged` calls `bump`.
  - `client/src/pages/Encounter.tsx` provides it too.
  - Tests in `PatientProfile.test.tsx`: archive from the timeline viewer → the section's `documentsApi.list` and `patientsApi.timeline` are called again; an upload from the section reloads the timeline.
  - (B012-7)
- [X] T072 [P] [US8] `client/src/components/documents/ToothDocumentsCard.tsx` gains `encounterId?`, passed to `DocumentUploadDialog`. `client/src/components/dental/DentalChartSection.tsx` (~274) passes `encounterId`. Tests: in `DentalChartSection.test.tsx`, with `encounterId="e1"`, upload from the tooth card → no Visit select, and the form data has `encounter_id === 'e1'`. Add the same case to `ToothDocumentsCard.test.tsx`. (B012-2)
- [X] T073 [P] [US8] Add `formatTeeth(numbers, mode)` and `fileTypeLabel(mime)` (JPEG, PNG, PDF, TIFF, DICOM; otherwise the uppercased subtype) to `client/src/components/documents/documents.ts`. `PatientDocumentsSection.tsx` (~118-139) gets Type and Teeth columns (`documents.columns.type/teeth`, which already exist), and `DocumentViewer.tsx` uses `formatTeeth`. Tests in `documents.test.ts` (Universal `[3,14]` → "3, 14"; FDI → "16, 26"; 55 → "A") and in `PatientDocumentsSection.test.tsx` (headers, and "PDF" in a row). (B012-3)
- [X] T074 [US8] `DocumentViewer`, `TeethPicker` and `PatientDocumentsSection` default `labelMode` from `useToothLabelMode()` when no prop is given (`props.labelMode ?? stored`). Tests: `PatientProfile.test.tsx` with FDI stored and a document tagged `[14]` → the list and the viewer show "26"; the same check in `TeethPicker.test.tsx`. (B012-6)

**Checkpoint**: US8 passes its tests.

---

## Phase 11: User Story 9 — Administration screens tell the truth (P3)

**Independent test**: [spec US9](./spec.md); quickstart steps 11–12.

- [X] T075 [P] [US9] Server, test first. In `server/tests/modules/branch-settings.test.ts`, delete room `S1`, then re-create `S1` → 409 with `errors.room_code_inactive`; `PUT {status:'active'}` → 200 with the code still `S1`. Implement in `server/src/modules/room/room.service.ts` `assertCodeFree`: `throw conflict(clash.status === 'inactive' ? 'errors.room_code_inactive' : 'errors.room_code_taken')`. Add the key to `server/src/config/locales/en/translation.json` ("An inactive room already uses this code. Show inactive rooms and reactivate it.") and `server/src/config/locales/ar/translation.json` ("توجد غرفة غير نشطة بهذا الرمز. اعرض الغرف غير النشطة وأعد تفعيلها."). (B006-3)
- [X] T076 [US9] In `client/src/pages/AdminBranchSettings.tsx`:
  - (B006-1) `openConfirm` resets the form. `performDelete` closes only on success. The confirm Modal renders `form.banner`.
  - (B006-2) A pure `sortHolidays(list, today)` orders by next occurrence (recurring holidays roll to this or next year): upcoming first, ascending, then past ones, most recent first.
  - (B006-3) A *Show inactive* `Checkbox` passes `listRooms(id, true)`. Inactive rows show *Reactivate* (`updateRoom(id, {status:'active'})`) instead of delete.
  - (B006-4) The main-branch `Checkbox` is `disabled` with the hint `branch_settings.main_locked_hint` when editing the current main branch.
  - (B006-5) Use `branchName(b, i18n.language)`, added to `client/src/api/branches.ts`, in the table and the selector.
  - Keys:
    - `rooms.show_inactive` (Show inactive / إظهار غير النشطة)
    - `rooms.reactivate` (Reactivate / إعادة التفعيل)
    - `rooms.reactivated` (Room reactivated / تمت إعادة تفعيل الغرفة)
    - `branch_settings.main_locked_hint` ("This is the main branch. To change it, make another branch the main branch." / "هذا هو الفرع الرئيسي. لتغييره، اجعل فرعًا آخر رئيسيًا.")
    - `holidays.past` (Past / سابقة)
  - (B006-1…B006-5)
- [X] T077 [P] [US9] Tests in `client/src/test/pages/AdminBranchSettings.test.tsx`:
  - A rejected `removeHoliday` keeps the dialog open with the message.
  - Holidays with 2020-01-01, 2099-01-01 and a recurring one → the order is recurring, 2099, 2020.
  - *Show inactive* → `listRooms('br1', true)`, and *Reactivate* → `updateRoom('rX', {status:'active'})`.
  - Editing the main branch → the checkbox is disabled and shows the hint.
  - Arabic → the selector option reads `فرع الرياض (RUH-01)`.
  - (B006-*)
- [X] T078 [US9] In `client/src/pages/AdminRoles.tsx`:
  - `edits: Record<roleId, GrantMap>`; `draft = edits[selectedId] ?? toMap(selected.permissions)`; `updateDraft` merges per role.
  - `sameGrants(a, b)` and `dirtyIds`.
  - *Save* (`roles.save_all` when more than one role is dirty) runs `Promise.allSettled` over the dirty roles with `rolesApi.setPermissions`, merges the successes, and keeps the failures with `roles.save_failed`.
  - *Discard* (`roles.discard`) drops the current role's edits. `handleDelete` drops the deleted role's edits.
  - The option label for a dirty role is `roles.unsaved_option`, and a `Badge` shows `roles.unsaved`.
  - `<UnsavedChangesPrompt when={dirtyIds.length > 0} />`.
  - Keys (en/ar):
    - `roles.unsaved` (Unsaved changes / تغييرات غير محفوظة)
    - `roles.unsaved_option` ("{{name}} (unsaved)" / "{{name}} (غير محفوظ)")
    - `roles.save_all` (Save all changes / حفظ كل التغييرات)
    - `roles.discard` (Discard changes / تجاهل التغييرات)
    - `roles.save_failed` ("Could not save: {{names}}" / "تعذّر حفظ: {{names}}")
  - Tests in `client/src/test/pages/AdminRoles.test.tsx`: edits are kept per role and every edited role is saved; leaving with edits prompts (Stay/Leave).
  - (B003-1)
- [X] T079 [US9] In `client/src/pages/AdminAuditLog.tsx`:
  - (B004-3) Filters and page come from `useSearchParams`. `setFilter` updates params (`replace`) and deletes `page`. Reset → `{}`. The Apply button and the draft/applied state are removed. The load is keyed on `params.toString()` and ignores stale responses.
  - (B004-1) Add a Description column (`audit.description`) and increase `COLUMNS`.
  - (B004-2) Row actions: *History* sets `{ entity_type, entity_id }`, which loads `auditApi.forEntity(type, id, {skip, take})` with an info `Alert` `audit.history_of` and *Show all entries* (`audit.show_all`); keep the last `meta`. *User history* sets `user_id` and clears the other filters.
  - Keys:
    - `audit.description` (Description / الوصف)
    - `audit.entity_history` (History / السجل)
    - `audit.user_history` (User history / سجل المستخدم)
    - `audit.history_of` ("History of {{entity}} {{id}}" / "سجل {{entity}} {{id}}")
    - `audit.show_all` (Show all entries / عرض كل السجلات)
  - Tests in `client/src/test/pages/AdminAuditLog.test.tsx`: selecting an entity type calls `list` immediately; the route `?action=update&page=2` → `list` is called with `action: 'update', skip: 20`; a Description header and cell; *History* → `forEntity`; *User history* → `list` with `user_id`.
  - (B004-1…B004-3)
- [X] T080 [US9] In `client/src/layout/Sidebar.tsx`, add a second control *Sign out of all devices* (`common.logout_all`: "Sign out of all devices" / "تسجيل الخروج من جميع الأجهزة"; icon-only ghost `Button` with an aria-label). It opens a confirmation `Modal` (`common.logout_all_confirm`: "This ends your session on every device, including this one." / "سيؤدي هذا إلى إنهاء جلستك على جميع الأجهزة، بما فيها هذا الجهاز."), and the danger confirm calls `await logout(true); navigate('/login')`. Test in `client/src/test/layout/AppShell.test.tsx`: `authApi.logout` is called with `('r1', true)` and the login page shows. (B005-1)

**Checkpoint**: US9 passes its tests.

---

## Phase 12: User Story 10 — Arabic-speaking staff never see English system text (P3)

**Independent test**: [spec US10](./spec.md); quickstart step 13.

- [X] T081 [P] [US10] Extract `client/src/layout/LanguageToggle.tsx` from `client/src/layout/TopHeader.tsx:11-20`, use it in TopHeader, and add it to `client/src/layout/AuthLayout.tsx` inside the card (`absolute end-ds-4 top-ds-4`). Tests: `client/src/test/pages/Login.test.tsx` (click *Language* → the Arabic heading and `dir="rtl"`), and `PasswordReset.test.tsx` (the toggle is present on the forgot and reset pages). (B002-1)
- [X] T082 [P] [US10] Token guard: in `client/src/test/tokens.test.ts`, add the rules `{ name: 'non-token surface colour (use bg-surface/bg-bg)', re: /\bbg-(white|black)\b/g }` and a bare-shadow rule ``/(?<=[\s"'`])shadow(?=[\s"'`])/g``. Fix `client/src/components/ui/Toggle.tsx:35` (`after:bg-white` → `after:bg-surface`). The crash screen was already fixed in T007. Run the token test. (B001-3)
- [X] T083 [P] [US10] In `client/public/locales/ar/translation.json`, set `dental.condition_type.periodontitis` to «التهاب دواعم السن». Assert the value in `client/src/test/locales.test.ts`. (K3)

**Checkpoint**: every story passes its tests.

---

## Phase 13: Polish & cross-cutting

- [X] T084 Run the full server suite: `cd server; npm test` (one run), then `npm run lint`, then `npm run build`. Fix any regressions.
- [X] T085 Run the full client suite: `cd client; npm test`, then `npm run lint`, then `npm run build`. The en/ar parity, token, architecture and gallery guards must be green.
- [X] T086 Rehearse the migration on the dev DB: row counts before and after match T001, `phone_normalized` has 0 NULLs, `prisma migrate diff` against `clinic_system_shadow` shows no difference, and a local-format search on a seeded patient works.
- [X] T087 Walk through `specs/013-audit-bug-fixes/quickstart.md` (manual steps 1–13, EN then AR) with Claude in Chrome on `http://localhost:5173`. Record the step counts for S007-2, S009-6 and S004-2 (SC-010). Record the results in `docs/status-report.md`.
- [X] T088 Run the audit-coverage check: every ID from `B001-1` to `B012-7` and every `K1`–`K4` appears in at least one completed task and one test (SC-002, 54/54). Also check that no new user-visible string is missing from `ar`.
- [X] T089 Update the docs:
  - `phases.md`: 013 sub-bullets under Phase 2 "Patient CRUD + Search", "Calendar views" and "Check-in flow", and Phase 3 "Procedure management", "Treatment phases & planned procedures" and "Document upload"; Phase 6 "UI/UX polish" and "Error handling & edge cases" get a ⚠ progress note.
  - `docs/status-report.md`: the verified table, manual checks M22, known limitations (branch-country re-normalisation deferred) and the feature log.
  - `specs/README.md`: 013 ✅.
  - `CLAUDE.md` project structure: `utils/`, the new hooks and components, `shared/phone.ts`, and the migration list.
- [X] T090 Commit in Conventional Commits groups (`fix(server)`, `fix(client)`, `test`, `docs`), then `git merge --no-ff 013-audit-bug-fixes` into `master` and push `master` and `013-audit-bug-fixes`.

---

## Dependencies & execution order

- **Setup (T001)**: no dependencies.
- **Foundational (T002–T013)**: T008 depends on T007, T009 on T008, and T013 on T012. The others are independent ([P]). This phase blocks every story.
- **P1 stories**: US1 (T014–T022), US2 (T023–T038), US3 (T039–T047) and US4 (T048–T051) are independent of each other once Phase 2 is done.
  - US2's migration T024 must precede T025–T031.
  - US3's T044 depends on T013.
- **P2 stories**: US5 (T052–T057) needs T003, T005 and T002. US6 (T058–T060) needs T010. US7 (T061–T068) needs T010 and T062. US8 (T069–T074) needs T013 and T012.
- **P3 stories**: US9 (T075–T080) needs T009. US10 (T081–T083) needs T007.
- **Polish (T084–T090)**: after every story.

## Parallel examples

- Phase 2: T002, T003, T010, T011 and T012 in parallel, then T004 → T005, then T006, then T007 → T008 → T009, then T013.
- US2: T023, T025, T026, T031, T032 and T033 in parallel (tests and pure code), then T024 → T027–T030 → T034–T038.
- US8: T069, T070, T072 and T073 in parallel, then T071 and T074.

## Implementation strategy

1. **MVP**: Phases 1–6, the P1 stories. That covers all 7 high-severity bugs (SC-001), plus K2 and K4.
2. **Increment 2**: the P2 stories (US5–US8).
3. **Increment 3**: the P3 stories (US9, US10). Then Polish, and merge.

Each story's checkpoint runs its own tests. Run the full suites only in Polish, one server run at a time.
