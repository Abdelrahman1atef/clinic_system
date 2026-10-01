# Endpoint Contracts: Periodontal Charting (019)

**Common behaviour for every route:**
- Every response uses the `utils/response.ts` envelope.
- Validation errors are 400 with field errors.
- Exams are scoped by the organisation of their branch. Foreign or unknown ids answer 404
  `errors.perio_exam_not_found`.
- Every write is audited; research R4/R5 covers how.

| Method & path | Permission | Notes |
|---|---|---|
| `GET /api/v1/patients/:patientId/perio-exams` | perio_chart:read | Newest first. Rows: `id, exam_date, status, examiner, encounter_id, summary, completed_at`. Drafts show a live summary computed on read. |
| `POST /api/v1/patients/:patientId/perio-exams` | perio_chart:write | Body `{ exam_date?, examiner_id?, encounter_id?, notes? }`. See *Starting an exam* below. |
| `GET /api/v1/perio-exams/:id` | perio_chart:read | Detail with 32 teeth, their sites, `attachment_level` per site, and a `summary` (live for drafts). A sensitive read, so it is audited. |
| `PUT /api/v1/perio-exams/:id` | perio_chart:write | Draft only. Body `{ exam_date?, examiner_id?, encounter_id?, notes? }`. |
| `PUT /api/v1/perio-exams/:id/teeth/:toothNumber` | perio_chart:write | Draft only. See *Saving a tooth* below. |
| `POST /api/v1/perio-exams/:id/complete` | perio_chart:write | See *Completing an exam* below. |
| `POST /api/v1/perio-exams/:id/reopen` | perio_chart:reopen | Completed only; otherwise 409. Sets `status = draft`, clears `completed_*` and keeps `was_completed`. Before/after audit, so the old summary stays in the trail. Returns 200 `messages.perio_exam_reopened`. |
| `DELETE /api/v1/perio-exams/:id` | perio_chart:write | Soft delete of a never-completed draft. If `was_completed`, 409 `errors.perio_exam_not_deletable`. Returns 200 `messages.perio_exam_deleted`. |

## Starting an exam (`POST /patients/:patientId/perio-exams`)

**Checks:**
- The patient must be active; otherwise 409 `errors.patient_inactive`.
- The examiner defaults to the actor when the actor is a provider. Otherwise `examiner_id` is required and must be
  an active provider (400 `errors.perio_examiner_invalid`).
- The encounter, if given, must belong to the same patient and not be cancelled (400).

**Result:** the exam is created with 32 tooth readings. Teeth that are `missing` on the patient's chart start
skipped, and teeth that are `implant` are flagged `implant`. If the patient has no chart, none are skipped or
flagged, and no chart is created. The response is 201 with the
detail, message `messages.perio_exam_started`.

## Saving a tooth (`PUT /perio-exams/:id/teeth/:toothNumber`)

**Path:** `toothNumber` is 1–32; anything else gives 404 `errors.perio_tooth_not_found`.

**Body:**

```json
{ "skipped": false, "mobility": 1, "furcation": { "b": 2, "m": null, "d": 1 }, "notes": null,
  "sites": { "mb": { "probing_depth": 4, "gingival_margin": 1, "bleeding": true, "suppuration": false },
             "b":  { "probing_depth": 3 } },
  "expected_updated_at": "2026-09-29T10:12:00.000Z" }
```

**Rules:**
- `probing_depth` is 0–15 and `gingival_margin` is −5…10. Mobility and furcation grades are 0–3.
- A furcation entrance that doesn't exist for the tooth gives 400 `errors.perio_furcation_entrance`, with
  `{tooth, entrance}`.
- Omitted fields are left unchanged, and `null` clears a value.
- Everything is written in one transaction under the exam lock.

**Response:** 200 `{ tooth: PerioTooth, overwritten: boolean }`. `overwritten` is true when
`expected_updated_at` is not the stored value; the save happens anyway.

**Audit:** the service records it as `update perio_tooth_reading` with a per-field diff, including site keys.

## Completing an exam (`POST /perio-exams/:id/complete`)

- Only a draft can be completed; otherwise 409 `errors.invalid_perio_transition` with `{from, to}`.
- It fixes `summary` (P6), sets `completed_at`/`completed_by`, and sets `was_completed = true`.
- An exam may be completed with some teeth unmeasured.
- The response is 200 with the detail, message `messages.perio_exam_completed`.

## Timeline

A timeline source `perio_exam` (permission perio_chart:read) lists completed exams with
`title_params { date, bop_pct, sites_4mm }`, linking to `/patients/:id/perio/:examId`.

## Test registration

- `server/tests/rbac/matrix.test.ts` `ROUTES`: the 8 routes. `reopen` is allowed only for owner and admin; the other
  routes for owner, admin, doctor and assistant.
- `server/tests/architecture/auth-matrix.test.ts` `CONTRACT`: the 8 routes.
