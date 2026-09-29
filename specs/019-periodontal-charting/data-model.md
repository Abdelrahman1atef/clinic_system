# Data Model: Periodontal Charting (019)

This feature adds one migration, `<ts>_perio_charting`, created with `npm run prisma:migrate -- --name
perio_charting`. It also carries a hand-written permission data step (research R1). The authority for all of this
is MVP v1.12 §10 *Periodontal Charting*, §18, §19 and §20.

## Enums

```prisma
/// Spec §10 (v1.12) — §18 Periodontal Exam states.
enum PerioExamStatus { draft completed }
/// Spec §10 (v1.12) — six probing sites (lingual = palatal on upper teeth).
enum PerioSiteCode { mb b db ml l dl }
```

## `perio_exams` (`PerioExam`)

| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| branch_id | uuid FK → branches | the actor's branch |
| patient_id | uuid FK → patients | the patient must be active to start |
| encounter_id | uuid FK → encounters, null | same patient, not cancelled |
| examiner_id | uuid FK → users | an active provider of the organisation |
| exam_date | date | default today (clinic day, `localToday` on the client) |
| status | PerioExamStatus default `draft` | transitions `draft → completed → draft`; the reopen needs `perio_chart:reopen` |
| notes | text null | ≤ 2000 |
| summary | jsonb null | set on complete: `{ bop_pct, mean_pd, mean_cal, sites_ge4, sites_ge6, mobile_teeth, furcation_teeth, measured_teeth, measured_sites }` |
| completed_at / completed_by | timestamptz / uuid null | set on complete, cleared on reopen |
| was_completed | boolean default false | set true on the first completion; if true, the exam can never be deleted |
| deleted_at | timestamptz null | soft delete of never-completed drafts |
| created_at / updated_at | timestamptz | |

Indexes are `(patient_id, exam_date)` and `(encounter_id)`.

## `perio_tooth_readings` (`PerioToothReading`)

| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| perio_exam_id | uuid FK → perio_exams (cascade) | |
| tooth_number | smallint | Universal 1–32 |
| skipped | boolean default false | preset from the chart's `missing` teeth when the exam is created |
| implant | boolean default false | preset from the chart's `implant` teeth when the exam is created; furcation is refused (400 `errors.perio_furcation_entrance`) |
| mobility | smallint null | 0–3 |
| furcation_b / furcation_l / furcation_m / furcation_d | smallint null | 0–3; only for entrances returned by `furcationEntrances(tooth_number)`, otherwise 400 |
| notes | text null | ≤ 500 |
| updated_at | timestamptz | used for the overwrite notice (research R4) |

There is a unique index on `(perio_exam_id, tooth_number)`. All 32 rows are created with the exam.

## `perio_sites` (`PerioSite`)

| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| tooth_reading_id | uuid FK → perio_tooth_readings (cascade) | |
| site | PerioSiteCode | |
| probing_depth | smallint null | 0–15 |
| gingival_margin | smallint null | −5 to +10; positive means recession |
| bleeding | boolean default false | |
| suppuration | boolean default false | |

There is a unique index on `(tooth_reading_id, site)`. A tooth's sites are created on its first save.

## Computed values (never stored except the completion summary)

- `attachment_level = probing_depth + gingival_margin`, only when both are present (P2).
- The P6 summary comes from `summarize(teeth)` in `shared/perio.ts`. Only non-skipped teeth and sites with a
  probing depth count as measured.

## Permissions (data step)

| Pair | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| perio_chart:read | all | all | all | all | — | — |
| perio_chart:write | all | all | all | all | — | — |
| perio_chart:reopen | all | all | — | — | — | — |

## Client types (`client/src/api/perio.ts`)

```text
PerioExamSummaryRow { id, exam_date, status, examiner {id,name}, encounter_id, summary | null, completed_at }
PerioExamDetail { …row, notes, was_completed, teeth: PerioTooth[] }
PerioTooth { tooth_number, skipped, mobility, furcation: {b,l,m,d}, notes, updated_at, sites: Record<SiteCode, PerioSite|undefined> }
PerioSite { probing_depth, gingival_margin, bleeding, suppuration, attachment_level }
list(patientId), create(patientId, {encounter_id?, exam_date?, examiner_id?}), get(id), update(id, …),
saveTooth(id, toothNumber, body), complete(id), reopen(id), remove(id)
```
