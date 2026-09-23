# API Contracts: Dental Chart (Odontogram)

Base `/api/v1`; every route requires a JWT; every response uses the standard envelope
(`{ status, message, data | error }`); messages resolve through `req.t()`. Permission column = the
`requirePermission(resource, action)` guard (spec §20 Dental Chart rows: read = Owner/Admin/Doctor/
Assistant; write = Owner/Admin/Doctor; Receptionist/Accountant → 403). Records outside the caller's
organisation → 404, never 403.

Common errors: 400 `validation.*` field errors · 401 · 403 `errors.forbidden` · 404 `errors.*_not_found`
· 409 `errors.patient_inactive` (any write on an inactive/soft-deleted patient).

## Chart

### `GET /patients/:id/dental-chart` — `dental_chart:read`

200 → `{ id, patient_id, chart_type, notes, last_updated_at, created_at, counts: { teeth, active_conditions } }`
404 `errors.dental_chart_not_found` when the patient has no chart (client shows the empty state);
404 `errors.patient_not_found` for an unknown/foreign patient.

### `POST /patients/:id/dental-chart` — `dental_chart:write`

Body `{ chart_type?: "adult" | "child" }` (default by age, rule 2).
201 → chart (as GET) — tooth records seeded (32 or 20, all `present`).
409 `errors.dental_chart_exists` with `details: { dental_chart_id }`.
Audit: *create dental_chart*.

### `PUT /dental-charts/:id` — `dental_chart:write`

Body `{ notes?: string | null (≤ 5000), chart_type?: "adult" | "child" }`.
200 → chart. Switching type adds the missing tooth records of the new dentition; none are removed.
Audit: *update dental_chart* with diff.

## Teeth

### `GET /dental-charts/:id/teeth` — `dental_chart:read`

200 → array ordered by display position (upper right → upper left → lower left → lower right,
permanent before deciduous):

```json
{
  "id": "uuid", "tooth_number": 14, "status": "present", "notes": null, "updated_at": "…",
  "dentition": "permanent", "type": "molar", "universal_label": "14", "fdi": 26,
  "valid_surfaces": ["M", "O", "D", "B", "L"],
  "procedure_count": 1,
  "conditions": [
    { "id": "uuid", "condition": "caries", "surfaces": ["M", "O"], "severity": "moderate",
      "description": null, "status": "active", "diagnosed_at": "…", "resolved_at": null,
      "encounter": { "id": "uuid", "encounter_number": "ENC-00012" } }
  ]
}
```

### `PUT /teeth/:id` — `dental_chart:write`

Body `{ status?: ToothStatus, notes?: string | null (≤ 2000) }` — at least one field.
200 → tooth (shape above). Audit: *update tooth_record*.

### `POST /teeth/:id/conditions` — `dental_chart:write`

Body:

| Field | Rule |
|---|---|
| `condition` | required, `ToothConditionType` |
| `severity` | required, `ToothConditionSeverity` |
| `surfaces` | optional array ⊆ `M,O,D,B,L,I`, each in the tooth's `valid_surfaces` (→ `errors.surface_not_on_tooth`); de-duplicated |
| `description` | optional string ≤ 2000 |
| `encounter_id` | optional uuid; same patient, `in_progress` (→ 400 field `encounter_id`, `errors.encounter_not_linkable`) |

201 → condition, `status: active`, `diagnosed_at: now`. Audit: *create tooth_condition*.

### `PUT /tooth-conditions/:id` — `dental_chart:write`

Body `{ surfaces?, severity?, description?, status?: "active" | "monitoring" | "treated" }`
(`condition`, `encounter_id`, `tooth_record_id` are immutable — ignored if sent).
Entering `treated` sets `resolved_at`; leaving it clears it. 200 → condition. Audit: *update tooth_condition*.

### `GET /teeth/:id/procedures` — `dental_chart:read`

200 → non-deleted tooth procedures, newest `performed_at` first:

```json
{ "id": "uuid", "surfaces": ["M", "O"], "material": "composite", "shade": "A2", "notes": null,
  "performed_at": "…",
  "procedure": { "id": "uuid", "name": "Composite filling", "status": "completed" },
  "encounter": { "id": "uuid", "encounter_number": "ENC-00012" },
  "provider": { "id": "uuid", "first_name": "…", "last_name": "…" } }
```

## Changes to 009 endpoints (plugin hooks, research R1/R6/R7)

### `POST /encounters` (unchanged contract)

Side effect: the patient's dental chart is ensured (created if absent). Audited as *create dental_chart*
by the dental module when it creates one.

### `POST /encounters/:id/procedures`, `PUT /procedures/:id`

- `tooth_number` now accepts only real teeth: 1–32, 51–55, 61–65, 71–75, 81–85 (tightened from 51–85).
- `tooth_surface` must fit the tooth (`errors.surface_not_on_tooth`, field `tooth_surface`).
- New optional body object:

| Field | Rule |
|---|---|
| `dental.material` | string ≤ 100 |
| `dental.shade` | string ≤ 20 |
| `dental.notes` | string ≤ 2000 |
| `dental.resolves_condition_ids` | uuid[]; each a non-`treated` condition on the procedure's tooth for the same patient (→ field `dental.resolves_condition_ids`, `errors.condition_not_resolvable`); requires `dental_chart:write` (→ 403) |

- Response procedures (also inside `GET /encounters/:id`) gain
  `dental: { tooth_procedure_id, material, shade, notes } | null`.
- Side effects: tooth-procedure row reconciled (created / moved / soft-removed); listed conditions set
  `treated`. Each side effect is audited by the dental module.

---

## Amendment A — 2026-09-23 (MVP spec v1.2)

### `POST /api/v1/dental-charts/:id/conditions/bulk` — add one condition to several teeth (§10 rule 9)

Permission `dental_chart:write`. Audited per created condition (`create tooth_condition`, R22).

Request:

```json
{ "tooth_ids": ["uuid", "uuid"], "condition": "calculus", "severity": "mild",
  "description": "Lower anterior", "encounter_id": "uuid" }
```

| Field | Rule |
|---|---|
| `tooth_ids` | required array, 1–52 uuids (duplicates collapsed); every id must be a tooth record of chart `:id` |
| `condition` | required, one of the 17 `ToothConditionType` values (v1.2) |
| `severity` | required, mild / moderate / severe |
| `description` | optional string ≤ 2000 |
| `encounter_id` | optional uuid; in-progress encounter of the chart's patient |

`201`:

```json
{ "status": "success", "message": "Conditions added",
  "data": { "items": [ { "id": "uuid", "tooth_record_id": "uuid", "condition": "calculus",
    "severity": "mild", "surfaces": [], "status": "active", "encounter_id": "uuid",
    "description": "Lower anterior", "diagnosed_at": "…", "resolved_at": null } ] } }
```

Errors (nothing is written in any error case):

| Case | Status | Key |
|---|---|---|
| validation (missing/unknown enum, 0 or > 52 ids, non-uuid) | 400 | `errors.validation_error` (field errors) |
| chart not in the caller's organisation | 404 | `errors.dental_chart_not_found` |
| any tooth id not on this chart | 404 | `errors.tooth_not_found` |
| encounter of another patient / not in progress | 400 | `errors.encounter_not_linkable` |
| patient inactive | 409 | `errors.patient_inactive` |
| no `dental_chart:write` | 403 | `errors.forbidden` |

### Existing endpoints

- `POST /teeth/:id/conditions`, `PUT /tooth-conditions/:id`, `GET /dental-charts/:id/teeth`: the
  `condition` value set grows to the 17 v1.2 types; shapes unchanged.

## Amendment B — 2026-09-23 (MVP spec v1.2) — no new route, no §20 change

`DentalProcedureKind` = `filling | sealant | crown | veneer | inlay_onlay | root_canal | post_core |
extraction | implant | bridge_abutment | bridge_pontic | scaling | other`.

### `POST /encounters/:id/procedures`, `PUT /procedures/:id` (009, extended)

Request `dental` object gains an optional `kind`:

```json
{ "tooth_number": 14, "tooth_surface": ["M", "O"], "service_id": "uuid",
  "dental": { "kind": "filling", "material": "composite", "shade": "A2", "resolves_condition_ids": [] } }
```

| Rule | Behaviour |
|---|---|
| `dental.kind` | optional; one of the 13 kinds, else 400 `errors.validation_error` (field `dental.kind`) |
| kind stored on the tooth entry | `dental.kind` → the entry's current kind → the service's `dental_kind` → `other` |
| request without `dental` | the entry's `kind`, `material`, `shade`, `notes` are kept (a status-only cancel no longer clears them) |
| extraction / implant lands on a tooth (new entry, restored entry, tooth changed or kind changed; procedure not cancelled) | tooth status → `missing` / `implant` if different; audited `update tooth_record` with `changes.status`; chart touched; never reverted |
| authorisation | unchanged (encounter procedure permissions, provider-only); `kind` needs no `dental_chart:write` |

Response `dental` gains `kind`:
`"dental": { "tooth_procedure_id": "uuid", "kind": "filling", "material": "composite", "shade": "A2", "notes": null }`.

### `GET /dental-charts/:id/teeth` (extended)

Each tooth gains its existing work (non-cancelled, not removed), oldest first:

```json
{ "id": "uuid", "tooth_number": 14, "status": "present", "conditions": [ … ],
  "procedures": [ { "id": "uuid", "kind": "filling", "surfaces": ["M", "O"] } ],
  "procedure_count": 1 }
```

`procedure_count` keeps its meaning (= `procedures.length`).

### `GET /teeth/:id/procedures` (extended)

Items gain `"kind": "filling"` (cancelled entries included, as before).

### `GET /services` (extended)

Items gain `"dental_kind": "filling" | … | null`.
