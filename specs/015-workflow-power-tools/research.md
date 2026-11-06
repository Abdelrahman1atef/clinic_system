# Research: Workflow Power Tools (015)

Decisions for the 18 audit step items, taken from the current code (surveyed 2026-09-29, claims re-checked at the
cited lines) and the MVP spec v1.7 amendment (commit `57d526e`). Paths are relative to `server/src` or `client/src`.

## R1 — Several days' working hours: two explicit operations, not a week editor

- **Decision**: `POST /branches/:branchId/working-hours/copy { from_day, to_days[] }` replaces every target day's rows
  with copies of the source day's open rows; `PUT /working-hours/:id` gains an optional `apply_to_matching: true` that
  applies the same edit to every other row of the branch with the identical `start_time`, `end_time`, `break_start`,
  `break_end`. Both run in one `prisma.$transaction`; every resulting day is validated with the existing rules 4–5
  (`assertConsistent`, refactored to a pure check over an in-memory day so the whole outcome is validated before any
  write).
- **Rationale**: the branch-hours card saves each range immediately today (`pages/AdminBranchSettings.tsx:439-481`);
  keeping that model and adding two server-authoritative operations gives the audit's counts (S006-1 46 → 16,
  S006-2 31 → 5) without turning the card into a modal week editor. The server decides what "identical" means, so
  two admins' clients cannot disagree.
- **Alternatives**: a `PUT /branches/:id/working-hours` whole-week replace (as `PUT /providers/:id/schedule`) — more
  general but moves the matching logic to the client and changes the card's save model; rejected.
- **Audit**: `/branches/:id/working-hours/copy` has four segments, which the audit middleware does not match
  (`modules/audit/audit.constants.ts:13`), so the service records one entry per removed row (`delete`) and per created
  row (`create`), as `addConditionsBulk` does (`modules/dental/dental.service.ts:266-278`). For
  `PUT …?apply_to_matching` the middleware still records the primary row's `update`; the service records an `update`
  per additional row with its before/after times. The PUT response stays the primary row (no shape change).

## R2 — Holiday range and copy: two sub-routes, service-recorded audit

- **Decision**: `POST /branches/:branchId/holidays/range { name, date, end_date, is_recurring?, notes? }` (1–31 days,
  all-or-nothing, 409 `errors.holiday_range_clash` with `{ dates }` when any day exists) and
  `POST /branches/:branchId/holidays/copy { source_branch_id }` (same organisation, not itself; copies holidays dated
  today or later — organisation timezone — plus every recurring one; skips dates the target has; returns
  `{ created: Holiday[], skipped: string[] }`). `createMany` inside a transaction; one `create` audit entry per holiday.
- **Rationale**: the existing `POST /branches/:id/holidays` keeps its single-row contract and middleware audit; the
  client calls `/range` only when *To* is set. Range clashes refuse (the user typed the range) while copy skips (the
  target often has some of the dates) — spec assumption.
- **Recurring duplicates**: a recurring holiday of another year on the same month-day is not a clash today
  (`holiday.service.ts:9-14` checks the exact date); copy keeps that rule, so copying a recurring 2025-01-01 onto a
  branch whose 2026-01-01 exists copies it (both match on the day, harmless).

## R3 — Availability caches cleared on hours/holiday changes (FR-021)

- **Decision**: a shared `invalidateAvailability(branchId)` (in `shared/cache.ts`, next to `invalidatePrefix`) clears
  `slots:{branch}:` and `appt:{branch}:`; `appointment.constants.ts` builds its prefixes from the same helpers. Every
  working-hours and holiday write (existing create/update/delete included) calls it after commit.
- **Rationale**: slots are cached 60 s (`appointment.service.ts:288`) and nothing clears them on hours/holiday writes
  today — a new holiday would stay bookable for up to a minute; the new bulk operations make that visible.

## R4 — Password reset opens a session

- **Decision**: extract the tail of `loginUser` (`auth.service.ts:74-89` — roles, effective permissions, scopes,
  `issuePair`, safe user + preferences) into `openSession(user, ctx)`; `resetPassword(token, newPassword, ctx)`
  revokes all refresh tokens, clears failures/lock, then returns `openSession(...)` for an active user and `null`
  otherwise. The controller answers with the login payload (`messages.password_reset_success`). The service records
  an `update` of `user` (description `password_reset`, `changes: null`) and a `login` entry, because
  `/auth/reset-password` is not an audited path (`audit.constants.ts:34-35`).
- **Client**: `ResetPassword.tsx` calls `AuthContext.login(result, result.user)` when a session comes back (same call
  as `Login.tsx:32-33`) and navigates to `/dashboard`; `null` keeps today's redirect to sign-in with the notice.
- **Security**: the link is single-use (GETDEL), short-lived (`PASSWORD_RESET_TTL_MINUTES`) and only sent to active
  accounts; a holder of the link could already set the password and sign in (clarified 2026-09-29).

> **Amended 2026-11-06 (DOC-02):** R4's "login payload" is superseded by 026 (cookie-only session), 028 and 035: the controller sets the refresh token as an HttpOnly cookie and strips it from the body, and may answer an MFA or clinic-chooser challenge instead of a session (`server/src/modules/auth/auth.controller.ts:146-152`; `server/tests/auth/reset.test.ts:85-86` asserts `refresh_token` is undefined). The client handles the challenge and otherwise calls `login(result)` (`client/src/pages/ResetPassword.tsx:39-47`).

## R5 — Role created from another role

- **Decision**: `POST /roles` accepts optional `copy_from_role_id` (uuid, same organisation, else 404
  `errors.role_not_found`); the repository creates the role and its `role_permissions` (same `permission_id` and
  `scope`) in one nested create. The `roles` audit resource already snapshots permissions with scope
  (`audit.registry.ts:40-46`), so the middleware's `create` entry shows the copied grants.
- **Client**: the new-role dialog gains a *Copy permissions from* `Select` (empty default) listing the roles.

## R6 — Next available slot

- **Decision**: `GET /appointments/next-available?provider_id&from?&duration?&service_id?&branch_id?` →
  `{ date, start_time, end_time, duration } | null`, guard `appointments:read` (as slots). Implementation loads the
  date-independent inputs once — branch open hours for all weekdays, the provider's schedule for all weekdays,
  recurring holidays — plus exact holidays and the provider's blocking bookings for `[from, from + 59 days]` (one query
  each, bookings by the `[provider_id, date]` index), then walks the days with the existing pure
  `availability.slots()`; today uses `notBefore = now` in the organisation timezone. Horizon constant
  `NEXT_AVAILABLE_DAYS = 60`. Not cached (5 queries, bounded).
- **Rationale**: calling `availableSlots` per day would be up to 300 queries.
- **Client**: *Next available* button next to the date in `BookAppointmentDialog`; sets `date` and selects the slot
  chip; `null` → inline message `appointments.next_available_none`.

## R7 — Calendar availability and all-provider columns

- **Decision**: `GET /appointments/calendar` adds `availability: [{ date, holiday: string | null, open: Interval[],
  providers: Record<providerId, Interval[]> }]` (intervals as `{ start_time, end_time }`) and, for the day view,
  empty groups for every shown provider (grouping by provider: active providers of the branch — `findProviders` with
  the branch — that are available that day, plus any with appointments; with scope `own`, only the caller; with a
  `provider_id` filter, only that one) or every active room (grouping by room). Week view: the one provider's
  availability per day. Holiday name comes from the exact or recurring holiday row. Computed with
  `availability.availableIntervals` (holiday → none).
- **Client**: `CalendarGrid` gets `availability` and `nowMinutes`/`today`; a cell is *available* when its whole step
  lies inside the column's intervals (provider column → `providers[id]`; room column and week view → as applicable)
  and is not past; unavailable cells render as a shaded, non-interactive `div` (`bg-surface-subtle` plus a new hatched
  `.cal-unavailable` utility in `styles/effects.css` built from token colours) with an `aria-hidden` label; the holiday name shows in the column
  header. Clicking an available cell passes `room_id` for room columns (today it is dropped —
  `Appointments.tsx:255`).
- **Free-slot preselection**: already in place — the dialog highlights the chip only when the time matches a returned
  slot (`BookAppointmentDialog.tsx:60,77`); kept.

## R8 — Atomic, self-tolerant reschedule

- **Decision**: `reschedule` passes `excludeId = existing.id` to `assertBookable`/`loadAvailability` and to
  `conflictKey` (which already accept it — `appointment.service.ts:109,121`), and a new repository
  `rescheduleLocked(createData, oldId, cancelData, conflicts)` runs create + cancel in the same advisory-locked
  interactive transaction as `createLocked` (`appointment.repository.ts:76-82`; the lock keys on the **new**
  provider/date). The old appointment's status is re-checked inside the transaction (conditional
  `updateMany … where status in (scheduled, confirmed)`; 0 rows → 409 `errors.invalid_transition`). With scope `own`,
  a `provider_id` other than the caller → 403 `errors.forbidden` (today unchecked).
- **`rescheduled_from`**: `createAppointment` stops reading `body.rescheduled_from` (`appointment.service.ts:170`);
  the reschedule path passes it through an internal option instead.
- **Audit**: unchanged — the middleware records the reschedule as an `update` of the old id.

## R9 — Drag to reschedule: native HTML5 drag and drop, no dependency

- **Decision**: calendar blocks the user may reschedule get `draggable` (a wrapper `div` with `draggable`, since the
  block is a kit `Button`), `onDragStart` stores the appointment id in `dataTransfer` and component state; available
  cells are drop targets (`onDragOver` → `preventDefault` + highlight; `onDrop` → open `RescheduleConfirmDialog`
  with old/new date, time, provider, room). Confirm → `appointmentsApi.reschedule(id, { date, start_time,
  provider_id?, room_id? })`, toast, reload. Drop on unavailable, same, or outside → nothing. Because each cell is its
  own drop target, RTL mirroring needs no coordinate maths.
- **Rationale**: no DnD library is installed (`client/package.json`); the grid already has one element per cell.
  Touch and keyboard users keep the dialog's *Reschedule* (spec US2-7).
- **Testing**: RTL `fireEvent.dragStart/dragOver/drop` with a stub `dataTransfer` (jsdom has none).
- **Rules mirrored client-side**: draggable when status ∈ {scheduled, confirmed}, the user can update appointments,
  and (scope own) the block is theirs; with scope own, only their own column accepts drops.

## R10 — Booking from a waitlist entry

- **Decision**: `POST /appointments` accepts `waitlist_id` (uuid, validator). `createAppointment` checks the entry
  (same organisation, branch = booking branch, patient = booking patient, status waiting/contacted, else 409
  `errors.waitlist_not_bookable`) and that the caller holds `appointments:update` (any scope — the grant
  `PUT /waitlist/:id` needs; `effectivePermissions`), else 403. `createLocked` gains an optional
  `afterCreate(tx, appointment)` callback that runs a conditional `updateMany({ id, status in [waiting, contacted] })
  → { status: booked, appointment_id }`; 0 rows → throws `BookingConflict('errors.waitlist_not_bookable')` so the
  whole transaction rolls back. The service records an `update` audit entry for the entry (status + appointment_id
  before/after).
- **Schema**: `waitlist_entries.appointment_id UUID NULL UNIQUE REFERENCES appointments(id)` (§19 v1.7 index).
  The waitlist list returns `appointment: { id, appointment_number, date, start_time } | null`.
- **Client**: `Waitlist.tsx` rows with status waiting/contacted get *Book* (for `can('appointments','create') &&
  can('appointments','update')`), opening `BookAppointmentDialog` on the Waitlist page with `{ patient, provider_id,
  date: preferred_date, waitlistId }`; booked rows show the appointment number. *Mark booked* stays for bookings made
  elsewhere.

## R11 — Register a patient inside the booking dialog

- **Decision**: a new `components/patients/QuickPatientDialog.tsx` — a `Modal` with first name, last name, phone,
  gender (`SegmentedControl`) and date of birth, the debounced duplicates check (`patientsApi.duplicates`, as
  `AddPatient.tsx:12-43`) listing matches with *Use this patient*, submitting `POST /patients` with the booking
  branch. `PatientPicker` gains an optional `onCreateNew(query)` that shows *New patient* under the results (and in
  the "no patients found" state, which it lacks today); `BookAppointmentDialog` passes it only when
  `can('patients','create')` and renders `QuickPatientDialog` **outside** its `<form>` (a sibling in the fragment) to
  avoid nested forms; `<dialog>` stacking uses the 013 `topLayer` registry so toasts stay visible.
- **Prefill**: a typed query that looks like a phone fills *Phone*, otherwise it is split into first/last name.

## R12 — Bulk tooth status

- **Decision**: `POST /dental-charts/:id/teeth/status/bulk { tooth_ids: uuid[1..52], status }`, guard
  `dental_chart:write`; `assertPatientWritable`; all ids must belong to the chart (else 404, as conditions bulk);
  in one transaction, update the teeth whose status differs; one `update` audit entry per changed tooth with
  `{ status: { before, after } }`; touch the chart. Response `{ updated: ToothDto[], unchanged: number }`.
- **Client**: `SelectionCard` gains the status `SegmentedControl` (no preselection) → `dentalApi.setStatusBulk`;
  toast `dental.bulk_status_done { count, status }`; the chart refreshes in place (013 P7 — no full reload) and keeps
  the selection.

## R13 — *Treat* from a condition

- **Decision**: client only. `ToothPanel` shows *Treat* on active/monitoring conditions when an `onTreat` prop is
  given; `DentalChartSection` passes it through only in the encounter modal (`Encounter.tsx:582`) with the encounter
  in progress and `can('encounters','update')` (procedures are written through the encounter) and
  `can('dental_chart','write')` (resolves). `Encounter.tsx` closes the chart modal and opens `ProcedureDialog` with a
  new `initialTooth` prefill `{ tooth_number, surfaces, kind, resolves_condition_ids }`. The condition → kind map
  lives in `components/dental/work.ts` (`kindForCondition`) per MVP §10 rule 10.
- **Rationale**: the existing *Resolves conditions* path already marks conditions treated when the procedure is saved
  (`dental.service.ts:427-445`), so no server change is needed.

## R14 — Plan from the single-tooth panel

- **Decision**: client only. `ToothPanel` gets `onPlan` (shown when `allowPlan && can('treatment_plans','write')`);
  `DentalChartSection` opens the existing `PlanTeethDialog` with `[tooth]` (the bulk endpoint and dialog already accept
  one tooth — `treatment-plan.validator.ts:115-130`, `DentalChartSection.tsx:307`).

## R15 — Signed acceptance filed from the Accept dialog

- **Decision**: `AcceptPlanDialog` shows a `FileTrigger`/`FilePicker` when method = signed and
  `can('documents','upload')`. On confirm: upload first (`documentsApi.upload` with `category: consent_form`,
  `patient_id`, `title` = `t('plans.acceptance_form_title', { number })`) → then
  `POST /treatment-plans/:id/accept { acknowledgment_method: 'signed', acknowledgment_document_id }`. A failed upload
  stops (nothing accepted); a refused accept keeps the uploaded id in dialog state so *Retry* only re-sends the accept.
- **Server**: validator `uuidBody('acknowledgment_document_id', true)`; the service requires method `signed`, loads the
  document through the document repository with the caller's privacy filter (not found → 422
  `errors.acknowledgment_document_invalid`), same patient, category `consent_form`, not archived; stored on the plan.
  Migration: `treatment_plans.acknowledgment_document_id UUID NULL REFERENCES documents(id)`. The plan DTO returns the
  id; the plan page shows *Signed form* (opens the `DocumentViewer`) for `can('documents','read')`.
- **Rationale**: upload-then-accept keeps each endpoint single-purpose and reuses the upload validation (type
  signature, 20 MB); a multipart accept would duplicate it.

## R16 — Archive with *Undo*; *Restore* on the row

- **Decision**: `Toast` gains `action?: { label: string; onClick: () => void }` (a kit `Button` inside the toast;
  using it dismisses the toast; `duration` 10 000 ms for these toasts). `DocumentViewer` drops the inline archive
  confirmation (`DocumentViewer.tsx:151-166`); `PatientDocumentsSection` rows get *Archive* (not archived, `canArchive`)
  and *Restore* (archived, `canArchive`). *Undo* calls `restore`; a 409 (already restored) shows the reason. No server
  change (the archive rule is unchanged — `document.service.ts:248-270`).

## R17 — Tooth markers for X-rays and photos

- **Decision**: `GET /patients/:id/documents/tooth-counts` in the document module (guard `documents:read`, patient in
  organisation) → `{ counts: Record<string, number> }` from non-archived `xray`/`photo` documents under
  `privacyWhere(viewer)` (`document.repository.ts:16-17`), aggregated from `tooth_numbers` in the service. Not audited
  (not a document read). `DentalChartSection` fetches it when `can('documents','read')` and on the 013
  documents-changed signal; `Odontogram` gets `markedTeeth?: ReadonlySet<number>` drawing a small `data-marker="docs"`
  glyph at the lower-left offset (the planned marker uses upper-right — `Odontogram.tsx:218-228`) and a legend entry.
  `ToothPanel` moves `ToothDocumentsCard` to the top when the tooth is marked.
- **Rationale**: keeps the dental module free of document queries (module boundaries, §3) and respects the privacy
  rule in one place.

## R18 — Permissions and tests for every new route

- New routes go in `tests/architecture/auth-matrix.test.ts` `CONTRACT` and `tests/rbac/matrix.test.ts` `ROUTES`
  (six roles replayed): hours copy, holiday range, holiday copy (`branches:write`), next-available
  (`appointments:read`), bulk status (`dental_chart:write`), tooth counts (`documents:read`). Extended routes get
  scenario tests (waitlist_id needs create + update; reschedule own-scope provider; reset session; role copy; accept
  with document).
- Server tests: `tests/modules/branch-settings.test.ts` (+ hours copy/apply, holiday range/copy, cache), new
  `tests/appointments/next-available.test.ts`, `tests/appointments/reschedule.test.ts`,
  `tests/appointments/waitlist-booking.test.ts`, `tests/appointments/calendar-availability.test.ts`,
  `tests/auth/reset.test.ts`, `tests/modules/role.test.ts`, `tests/dental/status-bulk.test.ts`,
  `tests/treatment-plans/lifecycle.test.ts`, `tests/documents/tooth-counts.test.ts`.
- Constraint: one server Jest run at a time (low memory), `prisma generate` with the dev server stopped (Windows EPERM).
