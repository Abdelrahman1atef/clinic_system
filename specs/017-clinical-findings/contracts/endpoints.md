# Endpoint Contracts: Clinical Findings (017)

Every response goes through `utils/response.ts` (the envelope). Validation errors are 400 with field errors (`req.t`
keys). Every write is audited (§17).

## Catalogue — `/api/v1/clinical-catalog`

### `GET /api/v1/clinical-catalog`

**Permission**: `clinical_catalog:read`.

| Query | Rules |
|---|---|
| `q` | optional, ≤ 100 characters. Folded (research R5) and split into terms; every term must match `search_text` |
| `kind` | optional `diagnosis`/`symptom`/`sign`/`chronic_condition` |
| `include_inactive` | optional boolean; honoured only for `clinical_catalog:write` holders (admin page) |
| `status` | optional `active`/`inactive`/`all` for the admin listing (`all=true`); `inactive` and `all` are honoured only for `clinical_catalog:write` holders, otherwise the listing falls back to active entries (added at implementation; `include_inactive=true` equals `status=all`) |
| `page`, `limit` | admin listing only, used when `include_inactive` or `all=true`; `limit` ≤ 100 |

**Results**:
- **With `q`**: at most 20 active items, ordered code-prefix first, then earliest match position, then name.
  `200 { items: CatalogItem[] }`.
- **Without `q`, without `all`**: the organisation's 10 most used active items of `kind` over the last 90 days,
  possibly none. `200 { items, mode: 'most_used' }`.
- **`all=true`** (admin page): a paginated list with filters. `200 { items, total, page, limit }`.

```json
{ "id": "…", "kind": "diagnosis", "code_system": "icd10_cm", "code": "K02.52", "name": "Dental caries on pit and fissure surface penetrating into dentin",
  "name_ar": "تسوس الأسنان على سطح الحفر والشقوق يصل إلى العاج", "synonyms": ["caries", "decay", "تسوس"],
  "dental_condition": "caries", "tooth_status": null, "is_system": true, "is_active": true }
```

### `POST /api/v1/clinical-catalog`

**Permission**: `clinical_catalog:write`. The response is 201 `messages.catalog_item_added`.

**Body**: `kind`*, `code_system` (default `local`), `code?`, `name`*, `name_ar`*, `synonyms?`, and at most one of
`dental_condition?` / `tooth_status?`.

**Errors**:
- 409 `errors.catalog_code_taken`;
- 400 `errors.catalog_mapping_one` when both mappings are set.

### `PUT /api/v1/clinical-catalog/:id`

**Permission**: `clinical_catalog:write`. The response is 200 `messages.catalog_item_updated`.

- **Clinic entries**: every field except `code_system` may change.
- **Seeded entries** (`is_system`): only `name_ar`, `synonyms`, `dental_condition` and `tooth_status`. Any other
  field gives 400 `errors.catalog_system_field`.
- Another organisation's id gives 404 `errors.catalog_item_not_found`.

### `POST /api/v1/clinical-catalog/:id/deactivate` and `POST /api/v1/clinical-catalog/:id/activate`

**Permission**: `clinical_catalog:write`. The response is 200 with the item. It is idempotent.

## Findings — existing diagnosis routes (extended)

**Guard**: `requireAnyPermission(['encounters','update'], ['encounters','record_findings'])` on:
- `POST /api/v1/encounters/:id/diagnoses`
- `PUT /api/v1/diagnoses/:id`
- `DELETE /api/v1/diagnoses/:id`

`GET /api/v1/encounters/:id/diagnoses` stays on `encounters:read`, with the scope widened for record-findings holders
(below).

**Per-kind rule (service)**:

| Kind | Needs |
|---|---|
| `diagnosis`, `chronic_condition` | `encounters:update` in scope (Doctor own; Owner/Admin all) |
| `symptom`, `sign` | `encounters:update` in scope **or** `encounters:record_findings` (Doctor own; Assistant: in-progress encounters of their branch) |

A disallowed kind gives 403 `errors.finding_kind_forbidden`.

### `POST /api/v1/encounters/:id/diagnoses`

**Body**: `kind?` (default `diagnosis`), `catalog_item_id?`, `name` (required unless `catalog_item_id`), `code?`,
`name_ar?`, `type?` (diagnoses only), `certainty?` (diagnoses only), `severity?`, `tooth_numbers?`, `description?`,
`notes?`.

**Behaviour**:
- A catalogue item, when given, must be active, of the same kind and in the organisation (404 / 400). The server
  then copies its `code`, `name` and `name_ar`.
- `certainty` defaults to `confirmed` for diagnoses. `type` defaults to `secondary` for diagnoses and is `null`
  otherwise.
- `chronic_condition` also appends to the patient (§9 rule 13), with a service audit of the patient update and the
  patient caches cleared.
- The response is 201 with the finding. Every finding response (create, update, list, visit detail) also carries `catalog_item: { dental_condition, tooth_status } | null`, the entry's chart mapping that drives *Add to chart* (added at implementation).

### `PUT /api/v1/diagnoses/:id`

- `kind` and `catalog_item_id` give 400 `errors.finding_kind_immutable`.
- `name`, `code` and `name_ar` may change only on free-text findings (no `catalog_item_id`); on a catalogue finding they give 400 `errors.finding_snapshot_locked`.
- `certainty` and `type` are allowed only for diagnoses.
- It never touches the patient's chronic conditions.

### `DELETE /api/v1/diagnoses/:id`

Soft delete, as today. It never touches the patient.

## Encounters — visibility for record-findings holders (§9 rule 14)

This applies to `GET /api/v1/encounters` and `GET /api/v1/encounters/:id`, for a caller whose `encounters:read` is
`own` and who holds `encounters:record_findings` with scope `all`:

- **Rows visible**: `provider_id = caller` **or** (`status = in_progress` **and** `branch_id = caller.branch_id`).
- **Other rows**: 404, as today.
- **Other writes**: notes (`PUT /encounters/:id`), complete, cancel, reopen and procedures keep their existing
  guards, so they answer 403 for the assistant.

## Timeline

The encounter item gains `title_params.diagnoses` and `title_params.diagnoses_ar`. These list diagnosis-kind
findings, primary first. `diagnoses_ar` falls back to the English name.

## Test registration

- `server/tests/rbac/matrix.test.ts` `ROUTES`: the 5 catalogue routes. The three finding routes use `permission:
  ['encounters:update','encounters:record_findings']` with any-of semantics; the replay helper gains an `any: true`
  flag.
- `server/tests/architecture/auth-matrix.test.ts` `CONTRACT`: the 5 catalogue routes.
