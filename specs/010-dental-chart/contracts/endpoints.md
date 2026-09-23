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
