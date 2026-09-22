# Tasks: Visit / Encounter Management

**Input**: `/specs/009-encounters/` — [spec.md](./spec.md), [plan.md](./plan.md) (R1–R10),
[data-model.md](./data-model.md), [contracts/endpoints.md](./contracts/endpoints.md),
[quickstart.md](./quickstart.md)

**Tests**: required — SC-001 (server) and SC-003 (client) name them and constitution IX gates the feature.

**Format**: `- [ ] TID [P?] [Story?] description with file path` · `[P]` = different files, no unfinished dependency.

---

## Phase 1: Setup (shared infrastructure)

- [X] T001 Add to `server/prisma/schema.prisma`: enums `EncounterStatus` (`in_progress|completed|cancelled`), `DiagnosisType` (`primary|secondary`), `DiagnosisSeverity` (`mild|moderate|severe`), `ProcedureStatus` (`completed|cancelled`); models `Encounter`, `Diagnosis`, `Procedure` with every column, nullability and default from data-model.md (encounters: `encounter_number` unique, `encounter_date` date, `follow_up_needed` default false, `cancel_reason` varchar(500), `created_by`; diagnoses: `name` varchar(255) required, `code` varchar(32), `deleted_at`; procedures: `tooth_number` int, `tooth_surface` String[], `quantity` int default 1, `unit_price`/`discount`/`total_price` `Decimal @db.Decimal(10,2)` with `discount` default 0, `treatment_plan_id`/`planned_procedure_id` as plain uuid columns with **no FK**), the `@@index` set (`[patient_id, encounter_date]` §19, `[branch_id, encounter_date]`, `[provider_id, status]`, `[appointment_id]`, `diagnoses[encounter_id]`, `diagnoses[patient_id]`, `procedures[encounter_id]`, `procedures[patient_id]`, `procedures[service_id]`) and the back-relations on `Branch`, `User` (`EncounterProvider`, `EncounterCreatedBy`, procedures), `Patient`, `Appointment`, `Service`
- [X] T002 Hand-write `server/prisma/migrations/20260923090000_encounters/migration.sql`: the four enum types, three tables, all indexes, plus the partial unique index `CREATE UNIQUE INDEX encounters_appointment_active ON encounters (appointment_id) WHERE status <> 'cancelled'`; verify with `npm run prisma:migrate -- --name encounters` on a scratch DB and `npm run prisma:deploy` on the current one
- [X] T003 [P] Move `nextSequence(organization_id, name)` out of `server/src/modules/patient/patient.repository.ts` into `server/src/shared/sequence.ts` and repoint the patient call sites (R1); no behaviour change, `tests/patients/*` stay green
- [X] T004 [P] Add the server locale keys from data-model.md ("Locale keys") to `server/src/config/locales/{en,ar}/translation.json` — **11 new** `errors.*` and 13 `fields.*` entries, `en`/`ar` in lockstep; `errors.patient_inactive` already exists (`en/translation.json:43`) and is reused, not re-added
- [X] T005 [P] Add the client locale namespaces `encounters.*` and `encounter.*` plus the `patient_profile.visits`, `appointments.start_visit`, `nav.visits` and `timeline.encounter` keys to `client/public/locales/{en,ar}/translation.json`

---

## Phase 2: Foundational (blocks every user story)

- [X] T006 `server/src/modules/encounter/encounter.constants.ts`: `ENCOUNTER_TRANSITIONS` (`in_progress → [completed, cancelled]`, `completed → [in_progress]`, `cancelled → []`), `ENCOUNTER_NUMBER_PREFIX = 'ENC-'`/width 5, tooth-number ranges (1–32, 51–85), `TOOTH_SURFACES = ['M','O','D','B','L','I']`, the appointment statuses an encounter may open from (`checked_in`, `in_progress`), and the `serialize*` field lists
- [X] T007 `server/src/modules/encounter/encounter.repository.ts`: Prisma-only access — `create`, `findById` (with patient/provider/appointment/diagnoses/procedures includes, soft-deleted diagnoses excluded), `findMany`+`count` (filters `patient_id`, `provider_id`, `status`, date range, branch/org scope), `update`, `findActiveByAppointment`, `nextEncounterNumber(organization_id)` via `shared/sequence.ts`, diagnosis CRUD (`softDelete` sets `deleted_at`), procedure create/update, and `setPatientLastVisit(patient_id, date)`
- [X] T008 Add `applyEncounterTransition(appointment_id, to, actor)` to `server/src/modules/appointment/appointment.service.ts` (R2): validates the source status for the clinical flow, writes through `appointment.repository.update`, reuses the module's cache invalidation, and leaves the user-facing `TRANSITIONS` map and `transition()` untouched
- [X] T009 `server/src/modules/encounter/encounter.service.ts` core: `assertProvider(actor)` → 403 `errors.providers_only` (R3), `scoped()`/`getEncounter()` own-scope handling → `notFound` for foreign records (R4), `assertEditable()` → 409 `errors.encounter_not_editable`, transition guard → 409 `errors.invalid_encounter_transition`, and `invalidatePatient(patient_id, branch_id)` after every write
- [X] T010 `server/src/modules/encounter/encounter.validator.ts`: express-validator chains for every write in contracts/endpoints.md — create (one of `appointment_id`/`patient_id`), update (notes, `follow_up_needed`+future `follow_up_date`, `provider_id`), cancel (`reason` 3–500), diagnosis (`name` 1–255, `type`, `severity`, `code`), procedure (`quantity` int ≥ 1, `unit_price` decimal ≥ 0, `discount` ≥ 0, `tooth_number` 1–32 or 51–85, `tooth_surface` ⊆ M,O,D,B,L,I, uuid `service_id`/`treatment_plan_id`/`planned_procedure_id`), list query (`pagination()`, date `^\d{4}-\d{2}-\d{2}$`, enum `status`)
- [X] T011 `server/src/modules/encounter/encounter.{controller,routes}.ts`: all 14 routes with `requirePermission('encounters', 'read'|'create'|'update')`, responses only through `successResponse`/`createdResponse`; mount `/encounters`, `/diagnoses`, `/procedures` in `server/src/app.ts`
- [X] T012 [P] Read-only `server/src/modules/service/service.{routes,controller,service,repository}.ts` — `GET /services?status=&q=` behind `requirePermission('services','read')`, branch-scoped (R9); mount `/services` in `server/src/app.ts`
- [X] T013 [P] Register `encounters`/`encounter` (`sensitiveRead: true`), `diagnoses`/`diagnosis` and `procedures`/`procedure` in `server/src/modules/audit/audit.registry.ts`, extending its `model` union with the three Prisma delegates (R8)
- [X] T014 [P] Seed ~8 default dental services idempotently in `server/scripts/seed.ts` via `findFirst({ branch_id, name })` → `create` (list in data-model.md "Seed"); re-running `npm run seed` must not duplicate them

---

## Phase 3: User Story 1 — run a visit from check-in to completion (P1) 🎯 MVP

**Goal**: a provider opens an encounter from a checked-in appointment, records it, and completes it —
appointment and `last_visit_date` follow. **Independent test**: quickstart steps 1–2 and 7.

- [X] T015 [US1] Implement `createEncounter` in `server/src/modules/encounter/encounter.service.ts`: from an appointment (copy `patient_id`/`provider_id`/`branch_id`/`chief_complaint`, require source `checked_in`|`in_progress` → 409 `errors.appointment_not_ready`, refuse a second non-cancelled encounter → 409 `errors.encounter_exists` with `details.encounter_id`, `errors.appointment_patient_mismatch` on disagreement) or walk-in; refuse a non-`active` patient → 409 `errors.patient_inactive`; load the appointment through the appointment module's **own-scope-aware** read so a doctor holding `appointments:read` at `own` scope gets 404 for a colleague's appointment while owners/admins may open any; assign the `ENC-` number; call `applyEncounterTransition(..., 'in_progress', actor)`
- [X] T016 [US1] Implement `updateEncounter` (notes + follow-up, open encounters only) and `completeEncounter` in the same service: assert non-empty → 400 `errors.encounter_empty`, set `end_time`, appointment → `completed` (or add `warnings: ["appointment_not_updated"]` when it is `cancelled`/`no_show`), `patients.last_visit_date = encounter_date`
- [X] T017 [US1] Build the detail payload of `GET /encounters/:id` exactly as contracts/endpoints.md: patient summary with `alerts { allergies, chronic_conditions, current_medications, no_show_flag }`, provider, appointment, diagnoses, procedures — one request powers the clinical screen
- [X] T018 [US1] Server tests `server/tests/encounters/create.test.ts` and `server/tests/encounters/workflow.test.ts`: creation from each appointment status (allowed/refused), duplicate encounter, patient mismatch, inactive patient, `is_provider = false` holder of the grant → 403 `errors.providers_only`, update on open vs completed, complete (appointment `completed`, `last_visit_date`, `end_time`, empty → 400), appointment cancelled meanwhile → warning, ten concurrent creations → ten distinct numbers, a doctor opening a colleague's appointment → 404 while the owner succeeds, a second `complete` on an already completed encounter → 409, Arabic message bodies

---

## Phase 4: User Story 2 — diagnoses and procedures (P1)

**Goal**: clinical content recorded on an open encounter with price snapshots.
**Independent test**: quickstart steps 3–5.

- [X] T019 [US2] Implement diagnosis create/list/update/soft-delete in `server/src/modules/encounter/encounter.service.ts`: `patient_id` denormalised from the encounter, parent must be `in_progress`, deleted rows excluded from every read
- [X] T020 [US2] Implement procedure create/list/update in the same service (R6): snapshot `name`/`unit_price` from `service_id` at insert (override allowed; both required without a service), `total_price = unit_price × quantity − discount` recomputed on update with Prisma `Decimal`, `discount > unit_price × quantity` → 400 `errors.discount_exceeds_total`, `provider_id` defaults to the encounter's provider, `status: cancelled` instead of deletion
- [X] T021 [US2] Server tests `server/tests/encounters/diagnoses.test.ts` and `server/tests/encounters/procedures.test.ts`: diagnosis CRUD + soft delete + audit entry, writes against a completed encounter → 409, price snapshot survives a service price change, discount bound, tooth number/surface validation, quantity < 1, standalone procedure without `service_id`, cancel keeps the row listed

---

## Phase 5: User Story 3 — walk-ins, reassignment, cancel, reopen (P2)

**Goal**: the §21 edge cases. **Independent test**: quickstart steps 8–9.

- [X] T022 [US3] Implement `cancelEncounter` (reason, appointment left as is) and `reopenEncounter` (full-scope `encounters:update` only → 403 otherwise, clear `end_time`, appointment → `in_progress`, audited) plus `provider_id` reassignment in `updateEncounter` (target must have `is_provider = true` → else a `provider_id` field error) in `server/src/modules/encounter/encounter.service.ts`
- [X] T023 [US3] Extend `server/tests/encounters/workflow.test.ts`: walk-in creation (no appointment, today, actor as provider), reassignment to a provider and refusal for a non-provider, cancel then open a fresh encounter from the still-`in_progress` appointment, reopen by owner vs 403 for a doctor, reopen of a non-completed encounter → 409, second encounter for the same patient on the same day → 201, a provider whose `is_provider` is cleared mid-encounter still lists as the provider but cannot complete (403) until an admin reassigns

---

## Phase 6: User Story 4 — listing, scoping, timeline (P2)

**Goal**: encounters are findable, scoped and visible on the patient. **Independent test**: quickstart step 10.

- [X] T024 [US4] Implement `listEncounters` (filters, pagination with `total`, `own` scope forcing `provider_id = actor.id`) and the list item payload with `counts { diagnoses, procedures }` in `server/src/modules/encounter/encounter.service.ts`
- [X] T025 [US4] `server/src/modules/encounter/encounter.timeline.ts`: `registerTimelineSource({ type: 'encounter', load })` emitting `title_key: 'timeline.encounter'` with `{ number, complaint, diagnoses, procedures }`, `status` and `ref: { entity_type: 'encounter', id }` (R7); import it from the module so registration happens at boot
- [X] T026 [US4] Extend `ROUTES` in `server/tests/rbac/matrix.test.ts` with the twelve encounter/service routes from contracts/endpoints.md, and mark every replay fixture as a provider (`prisma.user.updateMany({ data: { is_provider: true } })` in the existing `beforeAll`, after `createUserWithRoles`) so the rule-8 gate never masks a matrix cell — the dedicated `errors.providers_only` cases live in `tests/encounters/create.test.ts`
- [X] T027 [US4] Add all fifteen new routes (7 encounter + 4 diagnosis + 3 procedure + `GET /services`) to the `CONTRACT` list in `server/tests/architecture/auth-matrix.test.ts` — the walk asserts every contracted route is registered and refuses anonymous callers with the 401 envelope
- [X] T028 [US4] Server tests `server/tests/encounters/listing.test.ts`: doctor sees only their own, owner sees the branch, each filter and pagination, foreign encounter read → 404, receptionist → 403, `GET /services` (branch scope, status filter), timeline item present and `?types=encounter` filtering, patient profile cache invalidated after an encounter write

---

## Phase 7: Client

- [X] T029 [P] `client/src/api/encounters.ts` (list/get/create/update/complete/cancel/reopen/diagnosis ×3/procedure ×2) and `client/src/api/services.ts` (`list`) with the response types from contracts/endpoints.md — through `api/client.ts`, never axios directly
- [X] T030 [US1] `client/src/pages/Encounter.tsx` (`/encounters/:id`): patient alert banner, notes form with explicit *Save*, follow-up `DetailCard` with *Book follow-up* → `navigate('/appointments', { state: { bookPatient, date } })`, action bar (Complete / Cancel / Reopen) gated by `can()` + status, full read-only mode when `status !== 'in_progress'`; kit components only
- [X] T031 [US2] `client/src/components/encounters/{DiagnosisDialog,ProcedureDialog}.tsx` and the two tables on the encounter page: the procedure dialog's service `Select` pre-fills name and price, the total recomputes live, and server field errors land inline via `useFieldErrors`
- [X] T032 [US4] `client/src/pages/Encounters.tsx` (`/encounters`) with FilterBar (patient, provider, status, date range), Table and Pagination; register both routes in `client/src/App.tsx` behind `RequirePermission permission="encounters:read"` and add the *Visits* item to `client/src/layout/navigation.ts`
- [X] T033 [US1] Entry points: *Start visit* in `client/src/components/appointments/AppointmentDialog.tsx` for `checked_in`/`in_progress` appointments, and enable the disabled *New encounter* button in `client/src/pages/PatientProfile.tsx` (both navigate to the created encounter); make timeline items of type `encounter` link to `/encounters/:id`
- [X] T034 Client tests `client/src/test/pages/{Encounter,Encounters}.test.tsx`: start-visit from both entry points, edit vs read-only mode, action visibility by permission/state, add a diagnosis, add a procedure (service pre-fill, live total, inline field error), complete/cancel/reopen, list filters + pagination, timeline encounter item, Arabic rendering

---

## Phase 8: Polish & cross-cutting

- [X] T035 Run `npm run prisma:deploy`, `npm test`, `npm run lint`, `npm run build` in `server/` and `npm test`, `npm run lint`, `npm run build` in `client/` — all green, guard tests (`architecture`, `design-system`, `tokens`, `locales`) included
- [X] T036 Walk `specs/009-encounters/quickstart.md` steps 1–12 and record the outcome in `docs/status-report.md` (§3 verified, §4 manual checklist row M16, §5 limitations — dental chart 010, planned procedures 011, invoicing 013, documents 014 — and the §6 feature log)
- [X] T037 Tick `phases.md` lines 55, 56, 57, 66, 67; mark 009 done in `specs/README.md`; review the constitution *Known drift* list (no new drift; the free-text `Service.status` entry stays with 013); refresh `CLAUDE.md` (modules, pages, tests, plan pointer)

---

## Dependencies

- **Phase 1 → Phase 2 → Phases 3–6**: schema/migration (T001–T002) and the module skeleton (T006–T014) block every story. T003 must land before T007 uses `shared/sequence.ts`.
- **US1 (T015–T018)** is the MVP and blocks nothing else technically, but US2–US4 are meaningless without an encounter to hang content on.
- **US2 (T019–T021)** depends on US1's create/detail; **US3 (T022–T023)** depends on US1's complete; **US4 (T024–T028)** depends on US1 only.
- **Client (T029–T034)**: T029 after the endpoints exist; T030 before T031/T033; T032 after T024.
- **Polish (T035–T037)** last.

## Parallel opportunities

- Phase 1: T003, T004, T005 together (three separate files).
- Phase 2: T012, T013, T014 together after T011.
- Phases 4–6 after US1 is green: T019/T020 (US2), T022 (US3) and T024/T025 (US4) touch the same service file, so run them sequentially — but their **test** files (T021, T023, T028) and the two suite-contract tasks (T026, T027) are independent.
- Phase 7: T029 in parallel with the tail of Phase 6; T031 and T032 in parallel once T030 exists.

## Implementation strategy

1. **MVP** = Phases 1–3 (T001–T018): a provider can open, record and complete a visit, with the
   appointment and `last_visit_date` following. Demonstrable on its own.
2. Add US2 (clinical content + prices), then US3 (edge cases), then US4 (listing, scoping, timeline).
3. Ship the client after the server stories it consumes are green, then polish and merge to `master`
   with `git merge --no-ff` per CLAUDE.md.
