# Implementation Plan: Visit / Encounter Management

**Branch**: `009-encounters` | **Date**: 2026-09-22 | **Spec**: [spec.md](./spec.md)

## Summary

One new server module `encounter` (encounters + nested diagnoses and procedures, the In-progress →
Completed/Cancelled state machine, appointment auto-transitions, price snapshots, `last_visit_date`,
timeline source) plus a read-only `service` module so procedures can be picked from the catalogue
before 013. Client: a clinical *Encounter* page, a *Visits* list, *Start visit* entry points from the
appointment dialog and the patient profile, and encounter items in the patient timeline. Research
decisions R1–R10 below; artifacts: [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/endpoints.md](./contracts/endpoints.md), [quickstart.md](./quickstart.md).

## Technical Context

TypeScript 5.9/6 · **no new dependencies** · PostgreSQL (3 tables, 4 enums, §19 indexes, one
hand-written migration) + Redis (patient cache invalidation only) · Jest + Supertest
(`server/tests/encounters/*`), Vitest + RTL (`client/src/test/pages/*`) · ~14 endpoints, 2 server
modules, 2 client pages + 3 dialogs · constitution I–IX all apply.

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design — result unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities/endpoints/transitions match | ✅ | §9 entities + rules 1–9 + endpoint list, §18 Encounter row, §19 `(patient_id, encounter_date)`, §20 Encounters/Services rows, §21 Encounter 1–4 + Appointment 6 |
| II | `phases.md` items identified | ✅ | lines 55, 56, 57, 66, 67 (Encounter CRUD, Diagnosis, Procedure, Clinical encounter UI, Follow-up scheduling) |
| III | en + ar for every string; `req.t()` | ✅ | server `errors.*` (11 new keys) + `fields.*`; client namespaces `encounters.*`, `encounter.*`, additions to `patient_profile.*`, `appointments.*`, `nav.*`, `timeline.*` |
| IV | No raw form/button tags; new primitives in `components/ui/` | ✅ | page built from Card/DetailCard/Alert/Badge/Table/Modal/FormField/Input/Select/Textarea/Checkbox/Button/Timeline/FilterBar/Pagination/EmptyState — **no new primitive needed** |
| V | All responses through `utils/response.ts` | ✅ | `successResponse` / `createdResponse` only |
| VI | Layers, validator on every write, migration, typed enums | ✅ | `encounter.{routes,controller,service,repository,validator,constants}.ts` (+ `encounter.timeline.ts`), `service/*` read-only; Prisma only in the two repositories; migration `20260923090000_encounters`; 4 Prisma enums |
| VII | JWT + §20 RBAC on every route; audit every write | ✅ | `requirePermission('encounters', …)` / `('services','read')`; `own` scope from `req.permission`; `is_provider` gate on top (rule 8); three resources registered in `audit.registry.ts` |
| VIII | UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes | ✅ | UUID PKs, `created_at`/`updated_at`, diagnoses `deleted_at`, procedures cancelled not deleted, encounters never hard-deleted, branch scoping through `branch_id`, org through `branch.organization_id` |
| IX | Tests for acceptance criteria, transitions and §21 edge cases | ✅ | SC-001 (server) / SC-003 (client); RBAC matrix replay extended |
| — | New runtime dependencies justified | ✅ | none added |

**Gate result**: PASS (no Complexity Tracking entries).

### Known-drift impact

Touches `Service` (free-text `status`, drift → 013) read-only; the drift is **not extended** — the new
read endpoint filters on the existing column and no write path is added. No new drift is introduced.

## Research decisions

- **R1 Numbering** — `ENC-` + 5-digit padded value from the existing generic
  `nextSequence(organization_id, name)` (`patient.repository.ts:126`, raw `INSERT … ON CONFLICT DO UPDATE
  … RETURNING value`) with `name = 'encounters'`; the helper moves to `shared/sequence.ts` so both
  modules use it without a cross-module repository import (patient repository re-exports nothing — its
  call sites switch to the shared helper). Atomic under concurrency; cancelled encounters keep their number.
- **R2 Appointment coupling** — the appointment `TRANSITIONS` map (`appointment.constants.ts:10`) has no
  `→ checked_in` or `completed → in_progress` edge and `transition()` needs an `Actor`+`Scope`. So the
  appointment module exports a narrow **`applyEncounterTransition(appointment_id, to, actor)`** used only
  by the encounter service: it validates the source status for the encounter flow, writes through
  `appointment.repository.update`, and reuses the module's cache invalidation. The UI state machine and
  `PUT /appointments/:id` stay untouched. Cancelling an encounter leaves the appointment `in_progress`
  (rule 2 already permits opening a new encounter from `in_progress`), so no reverse edge is invented.
- **R3 Provider gate** — `assertProvider(actor)` in the encounter service reads `users.is_provider` and
  throws `forbidden('errors.providers_only')` before any permission-shaped work; applies to create,
  complete, reopen (the reopening admin must *also* be a provider only if they become the provider — they
  do not, so reopen checks `encounters:update` full scope instead) and to the `provider_id` of a reassignment.
- **R4 Own scope** — copied from appointments: `scopeOf(req)` from `resolvedPermission(req)`; `scope === 'own'`
  forces `provider_id = actor.id` on list, and a mismatched single read/update throws `notFound` (never 403,
  so foreign records stay invisible). Full scope = branch-wide within the actor's organisation.
- **R5 State machine** — `ENCOUNTER_TRANSITIONS: Record<EncounterStatus, EncounterStatus[]>` =
  `in_progress: ['completed','cancelled']`, `completed: ['in_progress']` (reopen, full-scope only),
  `cancelled: []`. Every diagnosis/procedure write and `PUT /encounters/:id` asserts the parent is
  `in_progress` → else 409 `errors.encounter_not_editable` (rule 9). Completion asserts non-emptiness.
- **R6 Price snapshot** — the procedure repository copies `name`/`unit_price` from the service row **at
  insert time** into the procedure's own columns (rule 6); `total_price` is computed in the service layer
  as `unit_price × quantity − discount` (Prisma `Decimal`, 2 dp) and re-computed on update; `discount >
  subtotal` → `validationError([{ field: 'discount', key: 'errors.discount_exceeds_total' }])`.
- **R7 Timeline + cache** — `encounter.timeline.ts` calls `registerTimelineSource({ type: 'encounter', load })`
  at module import (same pattern as `patient.service.ts:201/219`), emitting
  `title_key: 'timeline.encounter'` with `{ number, complaint, diagnoses, procedures }` and
  `ref: { entity_type: 'encounter', id }`. Every encounter/diagnosis/procedure write calls
  `invalidatePatient(patient_id, branch_id)`; no new cache keys are introduced (the encounter detail is
  always read live because it is edited continuously).
- **R8 Audit** — three entries in `audit.registry.ts` (`encounters`/`encounter`, `diagnoses`/`diagnosis`,
  `procedures`/`procedure`, `sensitiveRead: true` for encounters — clinical records). `resolveRoute`
  already maps nested `POST /encounters/:id/diagnoses` to *create diagnosis* and `POST /encounters/:id/complete|cancel|reopen`
  to *update encounter* with a before-snapshot, so no middleware change is needed; the `model` union in the
  registry gains the three delegates.
- **R9 Services** — a minimal read-only module (`routes/controller/service/repository`) exposing
  `GET /services?status=` guarded by `services:read`; the seed adds ~8 default dental services
  idempotently via `findFirst({ branch_id, name })` → `create` (no unique constraint exists on
  `services`, and adding one belongs to 013).
- **R10 Client** — `pages/Encounter.tsx` (`/encounters/:id`): alert banner (reuses the patient alert
  shape already rendered on the profile), notes form with explicit *Save*, diagnoses table +
  `DiagnosisDialog`, procedures table + `ProcedureDialog` (service `Select` pre-fills name/price, live
  total), follow-up `DetailCard` with *Book follow-up* → `navigate('/appointments', { state: { bookPatient, date } })`
  (the router-state convention already used by `PatientProfile.tsx:173`), and action bar
  (Complete / Cancel / Reopen) gated by `can()` + status; everything read-only when `status !== 'in_progress'`.
  `pages/Encounters.tsx` (`/encounters`): FilterBar (patient, provider, status, date range) + Table +
  Pagination. Naming is deliberate and must not be "fixed": the domain word is *encounter* (routes,
  API, locale namespaces `encounters.*`/`encounter.*`), the word shown to users is *Visits* (`nav.visits`,
  page titles) — clinic staff say "visit", §9 says "encounter". Entry points: a *Start visit* button in `AppointmentDialog` for `checked_in`/`in_progress`
  (next to the existing `start` action, which it supersedes for providers) and the already-present but
  disabled *New encounter* button on `PatientProfile.tsx:177`. Timeline encounter items become links to
  `/encounters/:id`.

## Project Structure

```text
specs/009-encounters/
├── plan.md  research.md  data-model.md  quickstart.md  contracts/endpoints.md  checklists/requirements.md

server/src/modules/encounter/encounter.{routes,controller,service,repository,validator,constants}.ts
server/src/modules/encounter/encounter.timeline.ts
server/src/modules/service/service.{routes,controller,service,repository}.ts
server/src/shared/sequence.ts                       # nextSequence moved out of patient.repository
server/src/modules/appointment/appointment.service.ts   # + applyEncounterTransition
server/src/modules/audit/audit.registry.ts              # + encounter / diagnosis / procedure
server/src/config/locales/{en,ar}/translation.json      # errors.*, fields.*
server/src/app.ts                                       # mount /encounters, /diagnoses, /procedures, /services
server/prisma/schema.prisma                             # 3 models + 4 enums + indexes
server/prisma/migrations/20260923090000_encounters/migration.sql
server/scripts/seed.ts                                  # default services
server/tests/encounters/{create,workflow,diagnoses,procedures,listing}.test.ts
server/tests/rbac/matrix.test.ts                        # + encounters/services routes

client/src/api/{encounters,services}.ts
client/src/components/encounters/{DiagnosisDialog,ProcedureDialog}.tsx
client/src/pages/{Encounter,Encounters}.tsx
client/src/components/appointments/AppointmentDialog.tsx   # Start visit
client/src/pages/PatientProfile.tsx                        # enable New encounter, link timeline items
client/src/{App.tsx,layout/navigation.ts}
client/public/locales/{en,ar}/translation.json
client/src/test/pages/{Encounter,Encounters}.test.tsx
```

## Complexity Tracking

None — no new runtime dependency, no new UI primitive, no constitution deviation.
