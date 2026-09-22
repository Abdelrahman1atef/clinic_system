# Research — 009 encounters

Unknowns raised by the Technical Context, each resolved against the existing code. No
`NEEDS CLARIFICATION` remains.

## R1 — How is the encounter number generated safely?

- **Decision**: reuse the generic per-organisation counter introduced by 008 —
  `nextSequence(organization_id, 'encounters')` — and format `ENC-` + `String(value).padStart(5, '0')`.
  The helper is lifted from `patient.repository.ts` into `server/src/shared/sequence.ts` (raw
  `INSERT … ON CONFLICT (organization_id, name) DO UPDATE SET value = value + 1 RETURNING value`) and
  both the patient and encounter repositories call it from there.
- **Rationale**: atomic under concurrency (SC-001 asks for ten concurrent creations → ten distinct
  numbers), already migrated and tested, and keeps numbering per organisation like patient numbers.
  Moving the helper avoids one module's repository importing another's (constitution VI).
- **Alternatives considered**: a Postgres `SEQUENCE` like appointments (`appointment_number_seq`) —
  rejected because it is global, not per organisation, and the `sequence_counters` table now exists;
  `MAX(encounter_number) + 1` — rejected (the row-count bug 008 just retired).

## R2 — How does an encounter move the appointment without breaking the appointment state machine?

- **Decision**: add `applyEncounterTransition(appointment_id, to, actor)` to the appointment service,
  called only by the encounter service. It loads the appointment, asserts the source status is one the
  encounter flow allows, writes via `appointment.repository.update`, and reuses the module's existing
  cache invalidation. Cancelling an encounter leaves the appointment `in_progress`.
- **Rationale**: `TRANSITIONS` (`appointment.constants.ts:10`) deliberately encodes what a *user* may do
  from the calendar — it has no `→ checked_in` edge and `completed → []`. Reopening an encounter and
  cancelling one would each require inventing a reverse edge that the UI must then guard against.
  A narrow, named export keeps the user-facing machine intact while making the clinical coupling explicit
  and testable. Rule 2 already lets a new encounter start from `in_progress`, so "cancel then re-open a
  visit" works without any reverse transition.
- **Alternatives considered**: calling `transition()` directly (needs an `Actor` + `Scope` and would
  reject the moves); widening `TRANSITIONS` (changes calendar behaviour and the 007 tests, and would let
  a receptionist walk an appointment backwards); writing to the appointment through the encounter's own
  repository (crosses module boundaries, skips cache invalidation).

## R3 — Who may act on an encounter (rule 8 vs the §20 matrix)?

- **Decision**: two independent gates. The §20 grant (`encounters:read|create|update`, resolved by
  `requirePermission`) runs in the middleware; `assertProvider(actor)` in the service then refuses any
  **create**, **complete** or **provider assignment** by a user whose `users.is_provider` is false →
  403 `errors.providers_only`. Reopen and administrative edits require `encounters:update` at *full*
  scope (not `own`) and do **not** require `is_provider`.
- **Rationale**: rule 8 is a property of the person (a provider), not of the role; an owner who is not a
  clinician holds the grant but must not sign clinical records. Mapping "only Admin" (rule 9 / edge case 2)
  to full-scope `encounters:update` keeps the matrix the single source of role truth and lets a custom
  role be given the same power without code changes.
- **Alternatives considered**: a dedicated `encounters:complete` permission (not in §20 — would be
  drift); checking role slugs in the service (bypasses the custom-role system 003 built).

## R4 — What does `own` mean here?

- **Decision**: `own` = `provider_id === actor.id`. List forces the filter; a single read or write of
  another provider's encounter throws `notFound`, not `forbidden`.
- **Rationale**: identical to the appointment module (`appointment.service.ts:187/229`), and a 404 does
  not disclose the existence of another patient's clinical record.
- **Alternatives considered**: 403 (leaks existence); "own = same branch" (contradicts §20 note (a)).

## R5 — Encounter state machine and editability

- **Decision**: `ENCOUNTER_TRANSITIONS` = `in_progress → [completed, cancelled]`,
  `completed → [in_progress]` (reopen, full scope only), `cancelled → []`. Every child write and every
  `PUT /encounters/:id` first asserts `status === 'in_progress'` → else 409 `errors.encounter_not_editable`.
  Completion additionally asserts the encounter is not empty (complaint, notes, a diagnosis or a
  procedure) → 400 `errors.encounter_empty`.
- **Rationale**: §18 gives `In-progress → Completed → (Cancelled)`; rule 9 forbids editing a completed
  encounter except by an admin, which the reopen edge expresses explicitly and audibly. Refusing an empty
  completion prevents "ghost visits" that would still stamp `last_visit_date` and complete the appointment.
- **Alternatives considered**: allowing admins to edit a completed encounter in place (no audit-visible
  moment that the record was reopened); allowing `cancelled → in_progress` (a cancelled visit should be
  re-opened as a new encounter — same-day multiples are legal by edge case 3).

## R6 — Price snapshots and money arithmetic

- **Decision**: `procedures.name` and `procedures.unit_price` are copied from the chosen service at
  insert time and never re-read; `total_price = unit_price × quantity − discount` is computed in the
  service layer with Prisma `Decimal` and stored as `Decimal(10,2)`; `discount > unit_price × quantity`
  → 400 field error `errors.discount_exceeds_total`.
- **Rationale**: rule 6 states the snapshot explicitly and 013 will invoice from these rows; storing
  `total_price` (rather than computing on read) matches §9's "Computed" column and keeps 013's invoice
  sums trivial. The discount bound mirrors §21 Billing rule 4 so a bad line can never reach an invoice.
- **Alternatives considered**: a Postgres generated column (Prisma support is awkward and the value must
  survive a manual `unit_price` override); JavaScript floats (rounding drift on money).

## R7 — Timeline source and caching

- **Decision**: `encounter.timeline.ts` registers a `'encounter'` source at import time returning
  `{ id, type, date: encounter_date, title_key: 'timeline.encounter', title_params: { number, complaint,
  diagnoses, procedures }, status, ref: { entity_type: 'encounter', id } }`. Every encounter, diagnosis and
  procedure write calls `invalidatePatient(patient_id, branch_id)`. The encounter detail itself is **not**
  cached.
- **Rationale**: the registry (`patient.timeline.ts`) was built by 008 for exactly this; the profile cache
  (300 s) would otherwise show a stale visit count. An actively edited clinical record has no useful TTL,
  and a doctor must never see their own save lag.
- **Alternatives considered**: a short encounter cache (invalidated by every child write — all cost, no
  benefit); pushing encounters into the timeline from the patient module (would re-introduce the
  cross-module coupling the registry exists to avoid).

## R8 — Audit coverage without touching the middleware

- **Decision**: register `encounters` (entityType `encounter`, `sensitiveRead: true`), `diagnoses` and
  `procedures` in `audit.registry.ts`, extending its `model` union with the three Prisma delegates.
- **Rationale**: `resolveRoute` (`audit.constants.ts:32`) already classifies `POST /encounters/:id/diagnoses`
  as *create diagnosis* and `POST /encounters/:id/{complete,cancel,reopen}` as *update encounter* with a
  before-snapshot, so registration alone satisfies §17 and edge case 2 ("all changes audited").
  `sensitiveRead` on encounters records who opened a clinical record, consistent with patients.
- **Alternatives considered**: bespoke audit calls in the service (duplicates the middleware and risks
  drift from the §17 diff format).

## R9 — Where do procedure prices come from before billing (013)?

- **Decision**: ship a read-only `service` module (`GET /services?status=`, `services:read`) over the
  existing `services` table and seed ~8 default dental services idempotently
  (`findFirst({ branch_id, name })` → `create`). `service_id` on a procedure stays optional.
- **Rationale**: §9 requires a `service_id` on procedures and the picker is what makes price snapshots
  meaningful, but §12's catalogue CRUD, categories and `ServiceCategory` belong to 013; a read endpoint is
  the smallest slice that unblocks the clinical screen. Optional `service_id` also satisfies §21 Treatment
  Plan edge case 3 (standalone procedures).
- **Alternatives considered**: pulling the whole of §12's service catalogue forward (scope creep into
  Phase 4 and would collide with 013's `ServiceCategory` migration); hard-coding a price list in the client
  (no snapshot provenance).

## R10 — Client shape

- **Decision**: two pages (`/encounters/:id` clinical screen, `/encounters` visits list), two dialogs
  (diagnosis, procedure), no new design-system primitive. Entry points: *Start visit* in
  `AppointmentDialog` for `checked_in`/`in_progress` appointments and the already-present disabled
  *New encounter* button on `PatientProfile.tsx:177`. *Book follow-up* and *Start visit* navigate with
  router state (`navigate('/appointments', { state: { bookPatient, date } })`), the convention already used
  by `PatientProfile.tsx:173`.
- **Rationale**: the existing kit (Card, DetailCard, Alert, Badge, Table family, Modal, FormField, inputs,
  Timeline, FilterBar, Pagination, EmptyState) covers every element of the clinical screen, so constitution
  IV needs no new component and `gallery.test.tsx` needs no entry. Reusing the router-state convention keeps
  one way of preselecting a patient in the booking dialog.
- **Alternatives considered**: an encounter drawer inside the Appointments page (a clinical record needs a
  linkable URL for the timeline and the visits list); a wizard (doctors move between sections non-linearly).
