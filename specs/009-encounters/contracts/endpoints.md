# Endpoint contracts — 009 encounters

All routes are behind `Authorization: Bearer` and the §20 grant named per route; responses use the
standard envelope (`{ status, message, data }` / `{ status: 'error', message, error }`) from
`utils/response.ts`. `scope: own` means the doctor/assistant only sees encounters where
`provider_id = <actor>`; a foreign record answers **404**, never 403. Every write is audited.
`errors.providers_only` (403) is raised before any of the body validation when the actor is not a
provider and the route is marked **provider-only**.

## Encounters

### POST /api/v1/encounters — `encounters:create`, provider-only

```json
{ "appointment_id": "uuid|null", "patient_id": "uuid", "chief_complaint": "string?",
  "clinical_notes": "string?", "examination_notes": "string?" }
```

Exactly one of `appointment_id` or `patient_id` is required (both allowed when they agree).
From an appointment: `patient_id`, `provider_id`, `branch_id` and `chief_complaint` default from it,
and the appointment moves to `in_progress`. Walk-in: `provider_id` = actor, `branch_id` = actor's
branch, `encounter_date` = today.

**201** → the encounter detail object (below).
**409** `errors.appointment_not_ready` (source status not `checked_in`/`in_progress`) ·
`errors.encounter_exists` with `error.details.encounter_id` · `errors.patient_inactive`.
**400** `errors.appointment_patient_mismatch`. **404** appointment/patient of another organisation, **or** an appointment of another provider when the actor holds `appointments:read` at `own` scope (the appointment is loaded through the appointment module's own-scope read, so a foreign one is simply not found).

### GET /api/v1/encounters — `encounters:read` (scope aware)

Query: `patient_id?`, `provider_id?`, `status?` (`EncounterStatus`), `from?`/`to?` (`YYYY-MM-DD`),
`page?` (≥1, default 1), `limit?` (1–100, default 20).

```json
{ "status": "success", "data": { "items": [ {
    "id": "…", "encounter_number": "ENC-00001", "encounter_date": "2026-09-23", "status": "in_progress",
    "chief_complaint": "…", "follow_up_needed": false, "follow_up_date": null,
    "patient": { "id": "…", "patient_number": "P-00007", "first_name": "…", "last_name": "…" },
    "provider": { "id": "…", "first_name": "…", "last_name": "…" },
    "appointment": { "id": "…", "appointment_number": "APT-00003" } | null,
    "counts": { "diagnoses": 2, "procedures": 1 },
    "created_at": "…", "updated_at": "…" } ],
  "total": 12, "page": 1, "limit": 20 } }
```

### GET /api/v1/encounters/:id — `encounters:read` (scope aware, audited as a sensitive read)

The single request that powers the clinical screen:

```json
{ "status": "success", "data": {
  "id": "…", "encounter_number": "ENC-00001", "encounter_date": "2026-09-23",
  "start_time": "…", "end_time": null, "status": "in_progress",
  "chief_complaint": "…", "clinical_notes": "…", "examination_notes": "…",
  "follow_up_needed": true, "follow_up_date": "2026-10-07", "follow_up_notes": "…",
  "cancel_reason": null,
  "patient": { "id": "…", "patient_number": "P-00007", "first_name": "…", "last_name": "…",
               "date_of_birth": "…", "gender": "female", "phone": "+9665…",
               "alerts": { "allergies": "Penicillin", "chronic_conditions": "…",
                           "current_medications": "…", "no_show_flag": false } },
  "provider": { "id": "…", "first_name": "…", "last_name": "…", "is_provider": true },
  "appointment": { "id": "…", "appointment_number": "APT-00003", "status": "in_progress",
                   "date": "2026-09-23", "start_time": "10:00" } | null,
  "diagnoses": [ { "id": "…", "name": "Pulpitis", "code": null, "type": "primary",
                   "severity": "moderate", "description": null, "notes": null, "created_at": "…" } ],
  "procedures": [ { "id": "…", "service_id": "…", "name": "Composite filling",
                    "description": null, "tooth_number": 14, "tooth_surface": ["M","O"],
                    "quantity": 2, "unit_price": "350.00", "discount": "50.00",
                    "total_price": "650.00", "status": "completed",
                    "provider": { "id": "…", "first_name": "…", "last_name": "…" },
                    "treatment_plan_id": null, "planned_procedure_id": null,
                    "notes": null, "performed_at": "…" } ] } }
```

### PUT /api/v1/encounters/:id — `encounters:update` (scope aware), open encounters only

Body (all optional): `chief_complaint`, `clinical_notes`, `examination_notes`, `follow_up_needed`,
`follow_up_date`, `follow_up_notes`, `provider_id`.
`provider_id` reassignment (edge case 4) requires the target to have `is_provider = true` → else a
`provider_id` field error. **200** detail · **409** `errors.encounter_not_editable` when not
`in_progress`.

### POST /api/v1/encounters/:id/complete — `encounters:update`, provider-only

No body. **200** detail (`status: completed`, `end_time` set); the appointment becomes `completed` and
`patients.last_visit_date = encounter_date`. When the appointment was cancelled or marked no-show
meanwhile the response carries `"warnings": ["appointment_not_updated"]` inside `data`.
**400** `errors.encounter_empty` (nothing recorded) · **409** `errors.invalid_encounter_transition`
(already completed/cancelled).

### POST /api/v1/encounters/:id/cancel — `encounters:update` (scope aware)

```json
{ "reason": "string (3–500)" }
```

**200** detail (`status: cancelled`); the appointment is left as it is. **409** when not `in_progress`.

### POST /api/v1/encounters/:id/reopen — `encounters:update` **at full scope** (Owner/Admin)

No body. **200** detail (`status: in_progress`, `end_time: null`); a linked appointment returns to
`in_progress`. **403** for a doctor holding only `own` scope. **409** when not `completed`.

## Diagnoses

| Route | Permission | Notes |
|---|---|---|
| `POST /api/v1/encounters/:id/diagnoses` | `encounters:update` (scope aware) | parent must be `in_progress` |
| `GET /api/v1/encounters/:id/diagnoses` | `encounters:read` (scope aware) | soft-deleted rows excluded |
| `PUT /api/v1/diagnoses/:id` | `encounters:update` | |
| `DELETE /api/v1/diagnoses/:id` | `encounters:update` | soft delete → **200** `{ data: { id } }` |

Create/update body: `{ "name": "string (1–255)", "code": "string?", "type": "primary|secondary",
"severity": "mild|moderate|severe?", "description": "string?", "notes": "string?" }`.
**201/200** the diagnosis object (with `patient_id` denormalised). **409** `errors.encounter_not_editable`.

## Procedures

| Route | Permission | Notes |
|---|---|---|
| `POST /api/v1/encounters/:id/procedures` | `encounters:update` (scope aware) | parent must be `in_progress` |
| `GET /api/v1/encounters/:id/procedures` | `encounters:read` (scope aware) | includes cancelled rows |
| `PUT /api/v1/procedures/:id` | `encounters:update` | also the cancel path (`status: "cancelled"`) |

Create body:

```json
{ "service_id": "uuid?", "name": "string?", "description": "string?",
  "tooth_number": 14, "tooth_surface": ["M","O"], "quantity": 2,
  "unit_price": "350.00", "discount": "50.00",
  "treatment_plan_id": "uuid?", "planned_procedure_id": "uuid?", "notes": "string?" }
```

With `service_id`, `name` and `unit_price` default from the service (snapshot) and may be overridden;
without it both are required. `total_price` is always computed server-side.
**400** field errors: `name`/`unit_price` missing, `quantity < 1`, `discount` negative or
`errors.discount_exceeds_total`, `tooth_number` outside 1–32 / 51–85, a surface outside `M,O,D,B,L,I`.
Update accepts the same fields plus `status` (`completed|cancelled`); there is **no DELETE**.

## Services (read-only, owned by 013)

### GET /api/v1/services — `services:read`

Query: `status?` (default `active`), `q?` (name contains, case-insensitive).

```json
{ "status": "success", "data": { "items": [
  { "id": "…", "name": "Composite filling", "duration": 45, "price": "350.00", "status": "active" } ] } }
```

Branch-scoped to the actor's branch. No write routes ship in this feature.

## §20 matrix replay additions (`server/tests/rbac/matrix.test.ts`)

| method | path | permission |
|---|---|---|
| GET | `/api/v1/encounters` | `encounters:read` |
| GET | `/api/v1/encounters/:id` | `encounters:read` |
| POST | `/api/v1/encounters` | `encounters:create` |
| PUT | `/api/v1/encounters/:id` | `encounters:update` |
| POST | `/api/v1/encounters/:id/complete` | `encounters:update` |
| POST | `/api/v1/encounters/:id/cancel` | `encounters:update` |
| POST | `/api/v1/encounters/:id/reopen` | `encounters:update` |
| POST/GET | `/api/v1/encounters/:id/diagnoses` | `encounters:update` / `encounters:read` |
| PUT/DELETE | `/api/v1/diagnoses/:id` | `encounters:update` |
| POST/GET | `/api/v1/encounters/:id/procedures` | `encounters:update` / `encounters:read` |
| PUT | `/api/v1/procedures/:id` | `encounters:update` |
| GET | `/api/v1/services` | `services:read` |

The replay asserts "allowed ⇒ status ≠ 403", so the provider-only 403 must not be raised for roles the
matrix allows: the fixtures give the doctor/admin/owner used in the replay `is_provider = true`, and
the dedicated `errors.providers_only` cases live in `tests/encounters/create.test.ts`.

## Client API modules

`client/src/api/encounters.ts` — `list(params)`, `get(id)`, `create(body)`, `update(id, body)`,
`complete(id)`, `cancel(id, reason)`, `reopen(id)`, `addDiagnosis(encounterId, body)`,
`updateDiagnosis(id, body)`, `removeDiagnosis(id)`, `addProcedure(encounterId, body)`,
`updateProcedure(id, body)`; `client/src/api/services.ts` — `list(params)`. Both go through
`api/client.ts` (no direct axios).
