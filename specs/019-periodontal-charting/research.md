# Research: Periodontal Charting (019)

These are the decisions behind [plan.md](./plan.md). The spec is [spec.md](./spec.md), clarified on 2026-09-29:
- the gingival margin is recession-positive;
- assistants may write;
- a `+` prefix enters 10–15 mm;
- Owner or Admin may reopen a completed exam.

The source rules are MVP spec **v1.12** §10 *Periodontal Charting* P1–P9, plus §18–§21.

## R1 — Schema and migration

- **Decision**: one migration, `<ts>_perio_charting`, created with `prisma migrate dev`.
  - **Enums**: `PerioExamStatus` (draft, completed) and `PerioSiteCode` (mb, b, db, ml, l, dl).
  - **Tables**: `perio_exams`, `perio_tooth_readings` and `perio_sites`, as in [data-model.md](./data-model.md).
    Only `perio_exams` has `branch_id`; there is no `organization_id`, because clinical tables are scoped through
    branch and patient, as treatment plans are.
  - **§19 indexes**: in the same migration.
  - **Hand-written data step** (the 017 R2 pattern):
    - insert `perio_chart` read, write and reopen into `permissions` with `ON CONFLICT DO NOTHING`;
    - insert system-role `role_permissions`:
      - read: owner, admin, doctor, assistant (`all`);
      - write: owner, admin, doctor, assistant (`all`);
      - reopen: owner, admin (`all`).
  - **`config/permissions.ts`**: gains the same three rows.
- **Teeth**: all 32 `perio_tooth_readings` rows are created with the exam, with `skipped` preset from the chart (P1).
  Sites are created on a tooth's first save, so no empty rows exist.
- **Rationale**: this follows the conventions (constitution VI and VIII). The data step reuses 017's once-only grant
  backfill.

## R2 — Module and routes

- **Decision**: `server/src/modules/perio/` holds `perio.routes`, `perio.controller`, `perio.service`,
  `perio.repository`, `perio.validator`, `perio.constants` and `perio.timeline`.
- **Mounting**:
  - `patientPerioRoutes` uses `Router({ mergeParams: true })` at `/api/v1/patients/:patientId/perio-exams`. It is
    mounted before `/api/v1/patients`, as `patientPlanRoutes` is.
  - `perioRoutes` is mounted at `/api/v1/perio-exams`.
- **Guards**:
  - `GET` needs `perio_chart:read`.
  - `POST`, `PUT`, `/complete`, the tooth `PUT` and `DELETE` need `perio_chart:write`.
  - `/reopen` needs `perio_chart:reopen`.
- **Service**:
  - It loads the exam scoped by `branch: { organization_id }` and answers 404 `errors.perio_exam_not_found` when the
    exam is not found.
  - The patient must be active to **start** an exam: otherwise 409 `errors.patient_inactive`, as with plans.
  - Writes other than reopen need `status = draft`: otherwise 409 `errors.perio_exam_not_editable`.
  - Transitions go through `PERIO_TRANSITIONS = { draft: ['completed'], completed: ['draft'] }` and
    `assertPerioTransition`, which gives 409 `errors.invalid_perio_transition`.
  - The per-exam lock is `withExamLock` (`SELECT … FOR UPDATE`) on complete, reopen and tooth save.
- **Examiner**:
  - It defaults to the actor when the actor is a provider.
  - Otherwise `examiner_id` is required, and it must be an active provider of the organisation (400
    `errors.perio_examiner_invalid`).
- **Encounter link**: optional. The encounter must be the same patient's and not cancelled (400
  `errors.encounter_patient_mismatch` / `errors.encounter_not_linkable`), the same shape as documents use.

## R3 — Shared perio rules (`server/src/shared/perio.ts`, mirrored in `client/src/components/perio/metrics.ts`)

| Export | What it does |
|---|---|
| `SITE_CODES` | `['mb','b','db','ml','l','dl']` |
| `BUCCAL` / `LINGUAL` | The first three and last three site codes |
| `furcationEntrances(n)` | Universal upper molars 1, 2, 3, 14, 15, 16 → `['b','m','d']`; lower molars 17, 18, 19, 30, 31, 32 → `['b','l']`; upper first premolars 5, 12 → `['m','d']`; otherwise `[]` (P3) |
| `attachmentLevel(pd, gm)` | `pd + gm` when both are set, else `null` (P2) |
| `summarize(teeth)` | The P6 figures over measured sites: `bop_pct` rounded to one decimal, means rounded to one decimal, the counts |
| `compareExams(a, b)` | Per tooth and site: `delta_pd = b − a` and `flag` (`worse` when ≥ +2, `better` when ≤ −2), plus summary deltas (P9) |
| `PROBING_ORDER` | The ordered `(tooth, side)` path of P5 over Universal numbers: 1→16 buccal, 16→1 palatal, 17→32 lingual, 32→17 buccal. Within a tooth, sites run in the direction of travel |

- **Parity**: one JSON fixture, `server/tests/fixtures/perio-reference.json`, is copied to
  `client/src/test/fixtures/`. The server and client tests assert the same `summarize` and `compareExams` outputs,
  following the TS/SQL parity pattern of 013's phone numbers.

## R4 — Saving a tooth (P4, FR-006) and concurrency

- **Decision**: `PUT /perio-exams/:id/teeth/:toothNumber` with body `{ skipped?, mobility?, furcation?: { b?, l?, m?,
  d? }, notes?, sites?: { mb?: { probing_depth?, gingival_margin?, bleeding?, suppuration? }, … },
  expected_updated_at? }`.
- **Transaction**:
  1. Take the exam lock.
  2. Check draft status.
  3. Validate the ranges and entrances (P3).
  4. Update the reading.
  5. Upsert each given site.
  6. Recompute nothing server-side; the summary is computed on read and fixed on completion.
- **Response**: 200 with the tooth reading, its sites, `attachment_level` per site, and `overwritten: true` when
  `expected_updated_at` differs from the stored `updated_at`. On an overwrite the save still happens (last write
  wins, per the spec edge case), and the client shows a notice on that tooth.
- **Audit**: the path has five segments, so the service records the audit itself:
  `auditService.record({ action: 'update', entity_type: 'perio_tooth_reading', entity_id, description:
  \`perio:${examId}\`, changes })`. `changes` is the per-field diff, including sites as `sites.mb.probing_depth`
  before and after.

## R5 — Audit of the other routes

- **Decision**: a registry entry
  `{ route: 'perio-exams', entityType: 'perio_exam', model: 'perioExam', sensitiveRead: true, softDelete: true }`,
  with the model union extended.
- **How each route is recorded**:
  - `POST /patients/:id/perio-exams` resolves to the registered route and is recorded as a **create** of
    `perio_exam`.
  - `PUT /perio-exams/:id` is an update with a diff.
  - `POST /:id/complete` and `/:id/reopen` are updates with a before-snapshot; the diff covers `status`, `summary`
    and `completed_*`, so a reopen keeps the previous summary in the trail (P8).
  - `DELETE` is a soft delete with a before-snapshot.
- **Test**: `server/tests/perio/registry.test.ts` (the 010 registry-test pattern).

## R6 — Entry screen (FR-007, clarified `+` prefix)

- **Decision**: `client/src/components/perio/PerioEntryGrid.tsx` is a `role="grid"` built from `div`s with roving
  focus.
  - It has no raw `<input>` or `<button>`, which satisfies constitution IV and `design-system.test`.
  - Each cell is a `role="gridcell"` with `aria-label` (tooth, side, site, row, value).
- **Rows per side** (buccal, then lingual/palatal) and per arch:
  - **PD** (depth)
  - **GM** (margin)
  - **BOP/SUP** markers
  - a per-tooth **Mobility** row
  - a per-tooth **Furcation** row, with only the entrances of P3 as cells

  The layout is 16 columns (patient right on the left) using 016's `columnOf`, from `teeth.ts`, and it is `dir="ltr"`.
- **Keys**, handled on the grid with `event.code` so they work the same on an Arabic keyboard layout:
  - **Digits** (`Digit0–9`, `Numpad0–9`, Arabic-Indic digits via `event.key`) set the current cell. On PD and GM
    rows they then advance along `PROBING_ORDER`.
  - **`+`** (`Equal` with Shift, or `NumpadAdd`) followed by `0–5` enters 10–15 on a PD cell.
  - **`-`** (`Minus` / `NumpadSubtract`) followed by a digit gives a negative GM.
  - **`KeyB` / `KeyS`** toggle bleeding or suppuration on the **last entered** site.
  - **`KeyG`** switches the entry pass between depth and margin (a `SegmentedControl` shows the pass).
  - **Arrow keys** move freely; Home/End go to the arch ends.
  - **`Delete` / `Backspace`** clears the cell.
  - **`KeyX`** toggles *skipped* on the current tooth.
- **Saving**: a tooth is saved when the cursor leaves it, and on `blur`, `visibilitychange` (hidden) and unmount. A
  "dirty teeth" set is flushed. Failed saves keep the values on screen, mark the tooth with the `data-save="error"`
  hook and an `Alert`, and retry on the next move or with *Retry*.
- **Reference values** (FR-008): the previous completed exam's PD shows as a faint superscript in each PD cell.

## R7 — Graph (FR-009)

- **Decision**: `client/src/components/perio/PerioGraph.tsx` reuses 016's
  `components/dental/anatomical/toothSideShapes` (`SIDE_TEMPLATE_OF`, `SideArt`, `cejY`) and `teeth.ts`'s
  `columnOf`. The perio page is lazy-loaded, so the artwork stays out of the main chunk.
- **Rows**, 16 columns each: upper buccal, upper palatal, lower lingual, lower buccal.
  - Upper rows have roots up and lower rows roots down, with 016's quadrant transforms.
  - The palatal and lingual rows use the buccal art mirrored horizontally. Their site x-positions keep mesial
    toward the midline.
- **Millimetre scale**: `MM_PER_UNIT[template]` is computed from `(height of art) / TYPICAL_LENGTH_MM[template]`.
  The typical lengths are a documented constant table (e.g. central incisor 23.5, molar 20.5).
- **Per tooth, in the side's frame**:
  - the CEJ reference is `y = cejY`;
  - the GM line runs through the three sites at `cejY ∓ gm·scale`, toward the root when positive;
  - the pocket line is GM ∓ `pd·scale`;
  - the area between the two lines is filled `fill-danger opacity-40` where `pd ≥ 5`;
  - bleeding is shown as `fill-danger` dots and suppuration as `fill-warning` dots at the gingival margin;
  - furcation is a triangle glyph with the grade, and mobility is a number under the label;
  - skipped teeth are drawn at `opacity-30`.
- **Styling**: tokens only; the graph is `dir="ltr"`.
- **Rationale**: this is the owner's "graph on 016's art" decision, and there is no new artwork.

## R8 — Pages, sections and entry points

- **Patient profile**: `PatientPerioSection` sits in the *Periodontal* section (a ProfileSectionBar entry `perio`)
  when the user has `perio_chart:read`.
  - Its `DetailCard` lists exams: date, examiner, status `Badge`, BOP %, sites ≥ 4 mm.
  - It offers *New exam* (write) and *Compare* (enabled when two or more exams are completed).
- **Exam page**: `pages/PerioExam.tsx` at `/patients/:patientId/perio/:examId`
  (`RequirePermission perio_chart:read`, lazy route). It contains:
  - the header: date, examiner, visit link, status, and *Complete* / *Reopen* / *Delete draft* by permission and
    state;
  - `PerioEntryGrid` (read-only when completed);
  - `PerioGraph`;
  - `PerioSummary` (`StatCard`s).
- **Compare page**: `pages/PerioCompare.tsx` at `/patients/:patientId/perio/compare?a=&b=`. It has two exam
  `Select`s, a grid with deltas (`data-flag="worse|better"`) and summary deltas. `compareExams` runs on the client.
- **Visit entry point** (018's *Chart* step): *New perio exam* for `perio_chart:write` on an open visit. It creates
  the exam with `encounter_id` and navigates to it.

## R9 — Timeline (FR-013)

- **Decision**: a new `perio.timeline.ts` source, `{ type: 'perio_exam', permission: 'perio_chart:read' }`.
  - It includes completed exams only.
  - It passes `title_params { date, bop_pct, sites_4mm }`.
  - The client key is `timeline.perio_exam`, and the link goes to the exam page.

## R10 — Tests (constitution IX)

**Server**
- `tests/perio/`:
  - **`rules.test.ts`**: `furcationEntrances` for every tooth, `attachmentLevel`, `summarize` and `compareExams`
    against the fixture, and every step of `PROBING_ORDER`.
  - **`exams.test.ts`**:
    - start: skipped teeth from the chart; with no chart, none skipped and no chart created;
    - the examiner defaults and must be valid;
    - the encounter link must be valid;
    - an inactive patient gives 409.
  - **`teeth.test.ts`**:
    - saving a tooth with its sites;
    - ranges (depth 0–15, margin −5…+10, grades 0–3);
    - a furcation entrance that doesn't exist is refused;
    - a completed exam gives 409;
    - `overwritten` is flagged;
    - the audit entry carries the site diff.
  - **`lifecycle.test.ts`**:
    - complete fixes the summary;
    - reopen needs `perio_chart:reopen` (doctor 403, admin 200), keeps the old summary in the audit, and completing
      again gives a new summary;
    - delete works only for never-completed drafts;
    - every invalid transition gives 409.
  - **`timeline.test.ts`**, **`registry.test.ts`**, and the migration data step (017 pattern).
- **Permission replays**: `rbac/matrix.test.ts` adds the 8 routes, and `architecture/auth-matrix.test.ts` adds them
  to `CONTRACT`.

**Client**
- `test/components/perio/`:
  - **`metrics.test.ts`**: parity with the fixture.
  - **`PerioEntryGrid.test.tsx`**:
    - digits advance in probing order;
    - skipped teeth are passed;
    - `+2` enters 12;
    - `-1` enters a negative GM;
    - `KeyB` / `KeyS` toggle the last site;
    - `KeyG` switches the pass;
    - arrow keys move;
    - Arabic-Indic digits work;
    - saving on leaving a tooth, with an error kept and retried;
    - reference values are shown;
    - read-only when completed.
  - **`PerioGraph.test.tsx`**: lines through the sites, the fill where depth ≥ 5, BOP/SUP dots, furcation glyphs,
    mobility, the skipped opacity, and `dir="ltr"`.
  - **`PerioSummary.test.tsx`**.
- `test/pages/PerioExam.test.tsx` (buttons by permission and state), `test/pages/PerioCompare.test.tsx`, and
  `test/pages/PatientProfile.test.tsx` (section and bar entry).
