# Endpoint Contracts: 021

All routes are under `/api/v1`, need a JWT, answer through the standard envelope (`utils/response.ts`), take
`Accept-Language` for messages, and are scoped to the caller's organisation (404 outside it). "Audit" names the
`AuditAction` recorded. Validation errors are 422 with field keys; permission errors 403; state errors 409.

## Part C — Patient hub

### `GET /patients/:id/summary` — patients:read
Response `data`:
```json
{
  "patient": { "id", "patient_number", "first_name", "middle_name", "last_name", "first_name_ar", "…_ar",
               "date_of_birth", "gender", "phone", "status", "allergies", "chronic_conditions",
               "current_medications", "no_show_flag": true },
  "next_appointment": { "id", "date", "start_time", "provider": { "id", "name" }, "status" } | null,
  "upcoming_appointments": [ … up to 5 ],              // appointments:read (own scope)
  "recent_encounters": [ { "id", "encounter_number", "date", "status", "provider", "chief_complaint",
                           "findings_count", "procedures_count" } … 3 ],      // encounters:read
  "open_findings": [ { "id", "name", "name_ar", "code", "certainty", "tooth_numbers", "encounter_id" } ],
  "conditions_by_type": { "caries": 3, … },             // dental_chart:read
  "perio": { "last_exam": { "id", "exam_date", "exam_type", "summary" }, "previous_exam": { … } | null,
             "assessment": { "status", "diagnosis", "stage", "extent", "grade", "next_recall_date" } | null },
  "active_plans": [ { "id", "title", "status", "completed_items", "total_items" } ],
  "recent_documents": [ { "id", "title", "category", "created_at" } … 5 ],
  "intake": { … 020 shape … } | null
}
```
A key is **absent** when the caller lacks its grant; `null` when the caller may read it and there is nothing (or the
source failed — logged). Not audited (ordinary read).

### `GET /patients/:id/timeline?types=a,b&before=<cursor>&limit=50` — patients:read
`data: { items: [{ type, id, occurred_at, title_key, data }], next_cursor: string | null }`. `take` accepted as an
alias of `limit` (1–100). Appointment items carry `id`.

### `GET /patients/:id/teeth/:toothNumber/history?kinds=conditions,procedures,findings,plans,perio,documents,status` — dental_chart:read
`toothNumber`: stored number (1–32, 51–85) else 422. `data: { tooth_number, entries: [{ kind, occurred_at, source:
{ type, id, number? }, data }] }` newest first; perio entries carry `trend: improved|stable|worse|null`. Kinds the
caller may not read are omitted silently.

## Part D — Cycle

### `GET /appointments/today?date=YYYY-MM-DD&branch_id&provider_id` — appointments:read (own scope)
`data: { date, branch_id, holiday: { name } | null, providers: [{ id, name }], cards: [{ appointment: { id,
appointment_number, status, start_time, end_time, type, check_in_time }, patient: { id, name, name_ar,
patient_number, alert_flags: { allergies, chronic, medications, no_show } }, provider: { id, name }, room: { id, name }
| null, encounter: { id, status, started_at } | null, has_intake: boolean }] }`.

### `GET /appointments/:id` and list/calendar reads — changed
Each appointment gains `encounter: { id, encounter_number, status } | null` (non-cancelled encounter; omitted
without encounters:read) and `rebooked_from: uuid | null`.

### `POST /appointments` — changed
Body may include `rebooked_from` (UUID). 422 `appointment.rebook_invalid` unless it is a no_show/cancelled
appointment of the same patient and branch. Audit `create`.

### `POST /appointments/:id/complete` — changed
409 `appointment.visit_open` with `data: { encounter_id }` while its encounter is in progress.

### `POST /encounters` — changed (walk-in)
Without `appointment_id`: body may include `appointment_type` (`new|follow_up|emergency|consultation`, default
`emergency`). Response adds `appointment_id` and `warnings: ['appointment.walk_in_overlap']` when it overlaps.
Audits: encounter `create` + appointment `create` (service-recorded).

### `POST /encounters/:id/cancel` (existing cancel route) — changed
Side effect: its `in_progress` appointment → `checked_in`; appointment audit `update` with description
`appointment.encounter_cancelled`.

### `PUT /encounters/:id/follow-up` — encounters:update (own scope for doctors)
Body `{ follow_up_needed?, follow_up_date?, follow_up_notes? }` (≥ 1 field). Allowed on `in_progress` and
`completed`; 409 `encounter.cancelled` otherwise. Audit `update`.

### `GET /encounters/:id/finding-suggestions` — encounters:read + dental_chart:read
`data: [{ rule_key, tooth_number, catalog_item: { id, code, name, name_ar, kind } }]`. Empty for non-in-progress
encounters.

### `POST /encounters/:id/finding-suggestions/dismiss` — encounters:update or encounters:record_findings (per the finding kind)
Body `{ rule_key, tooth_number }`. 201; idempotent (existing → 200). Audit `create` (dismissal).

### `POST /encounters/:id/diagnoses`, `PUT /diagnoses/:id` — changed
Accept `laterality` (`left|right|bilateral|unspecified`); 422 `diagnosis.laterality_with_teeth` when
`tooth_numbers` is not empty.

## Part A — Dental

### `PUT /teeth/:id` — dental_chart:write — changed
Body adds `missing_detail`, `mobility` (0–3, sets `mobility_recorded_at/by`), `ortho_appliance`, `ortho_drift`,
`ortho_vertical`, `ortho_rotated`. 422 `dental.missing_detail_requires_missing`, `dental.mobility_on_missing`.
Response adds `warnings`.

### `POST /teeth/:id/conditions`, `PUT /tooth-conditions/:id`, `POST /dental-charts/:id/conditions/bulk` — changed
Bodies add `detail`, `lesion_type`, `surface_details`, `secondary`, `under_crown`; rules A.1 (422 per field:
`dental.detail_not_allowed`, `dental.surface_detail_outside_surfaces`, `dental.peri_implant_requires_implant`, …).
Bulk accepts `detail` only (whole-tooth). Responses add `warnings`.

### `POST /encounters/:id/procedures`, `PUT /procedures/:id` — changed (`dental` object)
`dental` adds `material_code`, `parapulpal_pin`, `covered_teeth`; rules A.2–A.3 (422
`dental.material_not_allowed`, `dental.kind_not_allowed_on_state`, `dental.covered_teeth_invalid`). Response adds
`warnings`.

### `GET /dental-charts/:id/teeth` — changed
Each tooth adds the new fields, `mobility_latest: { value, source: 'chart'|'perio', at } | null`; conditions add the
detail fields; procedures add `material_code`, `parapulpal_pin`, `covered_teeth`.

## Part B — Periodontal

### `PUT /perio-exams/:id/teeth/:toothNumber` — perio_chart:write — changed
Tooth adds `implant_status`, `phenotype`, `ktw_b`, `ktw_l`, `miller_b`, `miller_l`, `cej_visible_b`, `cej_visible_l`,
`step_b`, `step_l`; sites add `plaque`, `plaque_index`, `gingival_index`, `mpi`, `mbi`. 422 for implant-only fields
on natural teeth. Response reading includes `copied_layers`, computed `cairo_b`/`cairo_l`, `recession` per site.

### `PUT /perio-exams/:id` — changed
Header adds `exam_type`, `exam_type_label` (required when custom).

### `GET /perio-exams/:id`, `GET /patients/:id/perio-exams` — changed
Add `exam_type`, `exam_type_label`, `indices`, summary P11 figures, and (detail) `assessment`.

### `POST /perio-exams/:id/copy` — perio_chart:write
Body `{ layers: ('skipped'|'mobility'|'furcation'|'pd'|'gm'|'bleeding'|'plaque')[], source_exam_id? }`. Draft only
(409 `perio.not_draft`); source must be a completed exam of the same patient (default: the latest); 422
`perio.copy_layer_not_empty` with the layer. Returns the exam. Audit `update`.

### `DELETE /perio-exams/:id/copy?layers=…` — perio_chart:write
Clears values still marked copied. Returns the exam. Audit `update`.

### `GET /perio-exams/:id/assessment` — perio_chart:read
`data: { status, suggested, diagnosis, stage, extent, grade, override_reasons, smoking, diabetes, hba1c, hba1c_date,
teeth_lost_perio, bone_loss_pct, recall_interval_months, next_recall_date, confirmed_at, confirmed_by }`; 404 when the
exam was never completed.

### `PUT /perio-exams/:id/assessment` — perio_chart:write
Body: any of the risk fields, `bone_loss_pct`, confirmed values, `override_reasons`, `recall_interval_months`,
`confirm: boolean`. Recomputes `suggested`; with `confirm` validates completeness and overrides (422
`perio.override_reason_required`). Exam must be completed (409). Audit `update`.

### `GET /patients/:id/perio-history` — perio_chart:read
`data: { exams: [{ id, exam_date, exam_type, examiner, summary, assessment: {stage, grade, recall_interval_months,
next_recall_date} | null, teeth: [{ tooth_number, skipped, implant, mobility, sites: { pd: [6], gm: [6], bop: [6],
plaque: [6] } }] }] }` oldest first, completed exams only.

### Microbiology — microbiology:read / microbiology:write
- `GET /patients/:id/microbiology-samples` → `[{ id, sample_date, sites, laboratory, counts, notes, recorded_by }]`
- `POST /patients/:id/microbiology-samples` (201), `PUT /microbiology-samples/:id`, `DELETE /microbiology-samples/:id`
  (soft). Validation: date ≤ today, `counts` keys in the panel, integers 0–9. Audit create/update/delete.

### Research — perio_chart:analyze
- `GET /perio-exams/:id/surface-areas` → `{ total_mm2, lost_mm2, lost_pct, inflamed_mm2, inflamed_pct,
  implants: {…}, per_tooth: [{ tooth_number, total, lost, inflamed, estimated: bool }] }` (completed exams).
- `GET /perio-analytics/calibration?exam_a&exam_b` → `{ days_apart, warning?, measures: { pd|gm|al: { icc, n,
  bias, loa_low, loa_high, points: [[mean, diff]] } }, largest: [10], by_group: { upper|lower|anterior|posterior } }`;
  422 `perio.calibration_same_examiner`, both exams same patient and completed.
- `GET /perio-analytics/change?exam_a&exam_b` → `{ before: histogram, after: histogram, pearson: { r, p, n },
  chi_square: { table: [[a,b],[c,d]], statistic, p } }`.

## Part E — Exchange and reports

### `GET /patients/:id/clinical-export?format=fhir|csv|json&parts=chart,perio&anonymise=true|false`
- `anonymise=false` needs clinical_data:export; `anonymise=true` needs clinical_data:export **or**
  clinical_data:export_anonymised (doctors: own patients only, else 403). Default `anonymise=true`.
- Response: file (`fileResponse`) — `application/fhir+json`, `text/csv; charset=utf-8` (BOM) or JSON rows (used by the
  client to build XLSX). Audit `export` with `{ format, parts, anonymised }`.

### `GET /perio-exams/:id/export?format=json|qr&anonymise=true|false` — as above
`qr` returns `data: { payload: "<digits>" }` (always anonymised).

### `POST /clinical-exports/cohort` — clinical_data:export_cohort
Body `{ kind: 'perio'|'chart', from, to, exam_type?, format: 'csv'|'json' }` → anonymised file; audit `export` with
the patient count.

### `POST /patients/:id/clinical-imports` — clinical_data:import
Multipart `file` (JSON, ≤ 5 MB). 201 `data: { id, status: 'previewed', patient_mismatch, items }`. 422
`exchange.invalid_fhir` when the file is not a FHIR R4 Bundle. Audit `create`.

### `POST /clinical-imports/:id/apply` — clinical_data:import
Body `{ item_ids: string[], confirm_mismatch?: boolean }`. 409 when not previewed; 422 when `patient_mismatch` and not
confirmed. Creates items in one transaction; returns the import with `result_id`s. Audit `update` + each created
record.

### `POST /clinical-imports/:id/discard` — clinical_data:import
409 when not previewed. Audit `update`.

### `POST /report-events` — any signed-in user who may read the subject
Body `{ kind: 'chart'|'perio_exam'|'visit'|'stability'|'chart_image'|'perio_image', patient_id, subject_id?, format:
'pdf'|'png'|'svg' }`. The server checks the read grant of the subject (dental_chart:read, perio_chart:read,
encounters:read) and records audit `print`. 204.

### `PUT /organizations/:id` — organization:write — changed
Accepts `voice_dictation_enabled` (boolean). Returned in the login payload's organisation.

### `PATCH /users/me/preferences` — changed
Accepts the keys of data-model *Preferences* with their typed validation.

## Part F — Clinic workspace

### `GET /appointments/today/stats?date&branch_id` — appointments:read (own scope)
`data: { booked, waiting, in_chair, done, no_show, new_consultations, follow_ups }` — counts over the same set as
`GET /appointments/today`.

### `GET /appointments/today` — changed
Cards add `visit_category` (fixed when an encounter exists, else computed for the card's date),
`follow_ups_since_consultation`, `coverage: { file_type, company: { id, name, name_ar } | null, status:
'valid'|'expiring'|'expired' } | null`, `patient.photo_url`, `patient.nationality`.

### `GET /appointments/visit-category?patient_id&provider_id&date` — appointments:read
`data: { category: 'new_consultation'|'follow_up', anchor: { encounter_id, date } | null, follow_ups_since: n,
last_follow_up_date: date | null, window_days }`.

### `PUT /encounters/:id/case` — encounters:update (own scope)
Body `{ closed: boolean }`. In-progress or completed encounters (409 `encounter.cancelled` otherwise). Audit `update`.

### `POST /encounters` — changed
Response adds `visit_category` (computed and stored in the same transaction).

### `GET /users/me/alerts` — any signed-in user
`data: { count, items: [{ kind: 'waiting'|'recall_due'|'follow_up_due'|'coverage_expired'|'coverage_expiring',
severity: 'info'|'warning'|'danger', title_key, params, link }] }`, only from data the caller may read.

### Images — JPEG/PNG only, ≤ 2 MB (422 `image.invalid_type` / `image.too_large`)
- `POST /organizations/:id/logo` (organization:write), `GET /organizations/:id/logo` (signed-in member).
- `POST /users/:id/avatar` (users:write), `POST /users/me/avatar` (self), `GET /users/:id/avatar` (signed-in member).
- `POST /patients/:id/photo` (patients:update), `GET /patients/:id/photo` (patients:read).

Uploads are multipart `file`; reads stream through `fileResponse`; replacing audits an `update` of the owner record.

### `PUT /users/:id` — changed
Accepts `employee_number` (≤ 30, unique per organisation → 409 `user.employee_number_taken`) and `default_room_id`
(a room of the user's branch → 422 `user.room_other_branch`).

### `PUT /organizations/:id` — changed (Part F)
Also accepts `follow_up_window_days` (1–365).

### `POST /patients`, `PUT /patients/:id` — changed
Accept `nationality` (ISO 3166-1 alpha-2 from the shared list).

### Coverage
- `GET /patients/:id/coverage` (patients:read) → current coverage with `status`, or `null` (cash).
- `PUT /patients/:id/coverage` (patients:update) — body per data-model; closes the current one and creates the new
  one in one transaction; 422 per field (`coverage.discount_required`, `coverage.company_required`,
  `coverage.expiry_required`, `coverage.pct_range`, `coverage.company_inactive`). Audit `create` + `update`.
- `GET /patients/:id/coverages` (patients:read) → history, newest first, with `recorded_by`.

### Insurance companies
- `GET /insurance-companies?include_inactive` (insurance_companies:read).
- `POST /insurance-companies`, `PUT /insurance-companies/:id` (insurance_companies:write) — `name` unique per
  organisation (409), `is_active` toggles; never deleted. Audit create/update.

### Search — changed
- `GET /patients/search?q` matches names (incl. middle, EN/AR), `patient_number`, `national_id`, `email`, all phones
  canonically, `date_of_birth` when `q` is `YYYY-MM-DD`; results add `photo_url`, `national_id`, `age`.
- `POST /patients/search` adds `national_id` and the same `q` matching, and filters `nationality`, `file_type`,
  `insurance_company_id`, `last_visit_from`, `last_visit_to` (with the existing ones), AND-combined, `take` ≤ 100.
