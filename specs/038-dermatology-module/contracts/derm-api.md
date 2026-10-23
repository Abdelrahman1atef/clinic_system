# Contract: dermatology API (038)

Base `/api/v1`, the usual envelope (`utils/response.ts`), `authenticate` on every route, validators on every write,
writes refused for support sessions (403 `errors.support_session_read_only`) and for clinics without `derm.chart`
(403 `errors.module_not_entitled`; reads still answer — *records* module). Errors: 400 `errors.validation_error` with
field keys, 404 `errors.not_found` (another clinic's id reads as not found under RLS), 409 as listed.

## Skin overview

`GET /patients/:patientId/skin` — `derm_chart:read`

```json
{ "lesions": [ { "id": "…", "number": 3, "body_site": "trunk", "side": "left", "view": "back", "pos_x": 0.41, "pos_y": 0.37,
    "lesion_type": "naevus", "size_mm": 7.0, "colour": "dark_brown", "border": "irregular", "distribution": "single",
    "status": "active", "status_on": null, "warning_abcde": true, "clinical_concern": false, "note": null,
    "first_encounter_id": "…", "photo_count": 2, "open_biopsy": false,
    "latest_observation": { "observed_on": "2026-10-23", "size_mm": 7.0, "asymmetry": "yes", "border_irregular": "no",
      "colour_varied": "no", "diameter_6mm": "yes", "evolving": "not_assessed" } } ],
  "consent": { "id": "…", "clinical_record": true, "teaching": false, "publication": false, "consented_on": "2026-10-23",
    "verbal": false, "withdrawn_on": null, "allows_photos": true } | null,
  "counts": { "active": 4, "flagged": 1, "resolved": 2 } }
```

Resolved/excised lesions included; deleted ones never.

## Lesions

| Route | Permission | Body / answer |
|---|---|---|
| `POST /patients/:patientId/lesions` | `derm_chart:write` | `{ body_site, side?, view, pos_x, pos_y, lesion_type, size_mm?, colour?, border?, distribution?, note?, encounter_id? }` → 201 lesion (number assigned) |
| `GET /derm-lesions/:id` | `derm_chart:read` | lesion + `observations[]` (newest first) + `photos[]` (`{ id, document_id, observation_id, title, created_at, observed_on, size_mm }`) + `biopsies[]` + `procedures[]` (settings rows naming the lesion: procedure name, date, kind, settings) |
| `PATCH /derm-lesions/:id` | `derm_chart:write` | any of the create fields (a site move keeps the number) + `status` (+ `status_on`) + `clinical_concern` + optional `expected_updated_at` → 200 lesion with `overwritten: true` when the lesion changed after `expected_updated_at` (last save wins) |
| `DELETE /derm-lesions/:id` | `derm_chart:write` | 204; 409 `errors.lesion_not_deletable` unless created today with no observation, photograph, biopsy or settings link |

## Observations and photographs

| Route | Permission | Body / answer |
|---|---|---|
| `POST /derm-lesions/:id/observations` | `derm_chart:observe` | `{ observed_on, size_mm?, asymmetry?, border_irregular?, colour_varied?, diameter_6mm?, evolving?, dermoscopy_note?, note?, encounter_id? }` → 201 observation + `lesion` (updated flag/size) |
| `POST /derm-lesions/:id/photos` | `derm_chart:observe` + `documents:upload` | multipart: `file` (JPEG/PNG/TIFF, ≤ `MAX_FILE_SIZE`), `observation_id?`, `encounter_id?`, `title?`, `verbal_consent?` (`true` confirms verbal consent when none is current) → 201 `{ photo, document }`; 409 `errors.photo_consent_required` when no current consent and no `verbal_consent`; 409 `errors.photo_consent_withdrawn` when the latest consent is withdrawn |
| `DELETE /derm-lesions/:id/photos/:photoId` | `derm_chart:write` | unlinks and archives the document (it stays restorable in documents) → 204 |

## Biopsies

| Route | Permission | Body / answer |
|---|---|---|
| `POST /derm-lesions/:id/biopsies` | `derm_chart:write` | `{ taken_on, method, laboratory?, specimen_label?, encounter_id?, procedure_id? }` → 201 biopsy (`awaiting_result`) |
| `POST /derm-biopsies/:id/result` | `derm_chart:write` | `{ resulted_on, diagnosis_item_id? , diagnosis_text?, margins, report_document_id? }` → 200; 409 `errors.biopsy_not_awaiting` |
| `POST /derm-biopsies/:id/notified` | `derm_chart:write` | `{ patient_informed_on, patient_informed_how }` → 200; 409 `errors.biopsy_not_resulted` / `errors.biopsy_already_notified` |
| `POST /derm-biopsies/:id/cancel` | `derm_chart:write` | `{ reason }` (3–300) → 200; 409 `errors.biopsy_not_awaiting` |

## Procedure settings

| Route | Permission | Body / answer |
|---|---|---|
| `GET /procedures/:procedureId/derm-settings` | `derm_chart:read` | settings or `null` |
| `PUT /procedures/:procedureId/derm-settings` | `derm_chart:write` | `{ kind, settings, lesion_ids? }` → 200; 409 `errors.procedure_cancelled` for a cancelled procedure |

`/procedures/:procedureId/derm-settings` is mounted before the existing `procedureRoutes`.

## Photo consent

| Route | Permission | Body / answer |
|---|---|---|
| `GET /patients/:patientId/photo-consents` | `derm_chart:read` | history, newest first |
| `POST /patients/:patientId/photo-consents` | `derm_chart:observe` | `{ clinical_record, teaching, publication, consented_on, signed_document_id? }` → 201 |
| `POST /derm-photo-consents/:id/withdraw` | `derm_chart:observe` | `{ withdrawn_on }` → 200; 409 `errors.consent_already_withdrawn` |

## Seams (no route)

- Summary key `skin` (`derm_chart:read`): `{ active, flagged, open_biopsies }` or omitted when the patient has no lesion.
- Timeline type `derm`: `derm.lesion_added`, `derm.observation` (with photograph count), `derm.biopsy_taken`,
  `derm.biopsy_resulted`, `derm.biopsy_cancelled`.
- Follow-up kind `biopsy`: awaiting a result, or resulted and not yet told; `overdue` when awaiting > 14 days.
- Alert kind `biopsy_overdue` (warning; `derm_chart:read`; own-scope = the recorder): link
  `/patients/:patientId?tab=skin&lesion=:lesionId`.
- Report kinds `skin_summary`, `photo_consent` (`POST /report-events`).

## Audit

Registry entries `derm-lesions` (entity `derm_lesion`, sensitive read, soft delete, nested observations/biopsies,
`selfAudited: ['photos']`), `derm-biopsies` (entity `derm_biopsy`), `derm-photo-consents` (entity `derm_photo_consent`);
`/patients/:id/lesions` and `/patients/:id/photo-consents` creates and `/procedures/:id/derm-settings` writes are
recorded by the service (entity types `derm_lesion`, `derm_photo_consent`, `derm_procedure_settings`).
