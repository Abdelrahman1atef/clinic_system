---
description: "Task list for 019 periodontal charting"
---

# Tasks: Periodontal Charting

**Input**: design documents in `specs/019-periodontal-charting/`:
- plan.md
- spec.md (clarified 2026-09-29)
- research.md (R1–R10)
- data-model.md
- contracts/endpoints.md and contracts/ui.md
- quickstart.md

MVP spec v1.12 is commit `1ec066d`. This feature depends on 016 (`toothSideShapes`, `columnOf`) and 018 (the visit
*Chart* step), through the branch chain.

**Tests**: required (constitution IX). Write each story's tests first and see them fail.

**Organization**: by the spec's user stories. FR, rule (P1–P9) or research IDs are in brackets.

**Constraints**:
- **Rebased on the current `master` (2026-09-30, analyze pass)**: 016, 017, 018, the gender-required rule (MVP v1.14)
  and the walk-in check-in are in. 019 keeps its own amendment number, v1.12; 020 takes v1.15.
- **Gender**: any test that creates a patient through `POST /patients` sends `gender` (required since v1.14). Tests
  that seed patients with Prisma are unaffected.
- Run one server Jest run at a time (`npx jest --runInBand --forceExit`). Stop the API dev server before
  `prisma generate`.
- Put every UI string in `client/public/locales/{en,ar}` and every API message in `server/src/config/locales/{en,ar}`.
- Use kit components and token classes only. The grid uses `div role="grid"`, never raw inputs or buttons.
- Add every new route to `CONTRACT` in `server/tests/architecture/auth-matrix.test.ts` and to `ROUTES` in
  `server/tests/rbac/matrix.test.ts`, in the task that creates it.
- Nothing is copied from `dental-chart/` or from React-Advanced-Odontogram's perio code. Use ideas only.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Baseline:
  - Record the `role_permissions` count and the list of organisations in the scratchpad.
  - Confirm Postgres and Redis are up.
  - Confirm the suites are green on this branch (016–018 and `master` merged in).

---

## Phase 2: Foundational

**Purpose**: schema and permissions, the shared rules with a parity fixture, the module skeleton, and the client
API, metrics and locale keys.

- [X] T002 Schema and migration [data-model.md, R1]:
  - In `server/prisma/schema.prisma`:
    - enums `PerioExamStatus` and `PerioSiteCode`;
    - models `PerioExam` (`@@map("perio_exams")`), `PerioToothReading` (`perio_tooth_readings`) and `PerioSite`
      (`perio_sites`), with the columns and indexes in data-model.md;
    - back-relations on `Branch`, `Patient`, `Encounter` and `User` (examiner, completed_by).
  - Run `npm run prisma:migrate -- --name perio_charting`.
  - Append the hand-written permission data step:
    - `perio_chart` read/write/reopen;
    - system-role grants per data-model.md;
    - `ON CONFLICT DO NOTHING`.
  - Deploy to the test DB, run `prisma generate`, and check the diff is empty.
- [X] T003 [P] `server/src/config/permissions.ts`: add three rows:
  - `row('perio_chart','read', true,true,true,true,false,false)`
  - `row('perio_chart','write', true,true,true,true,false,false)`
  - `row('perio_chart','reopen', true,true,false,false,false,false)`

  Add the client labels `resources.perio_chart` and `actions.reopen` in both locales. Test
  `server/tests/migrations/perio-grants.test.ts` follows the pattern of 017's T004:
  - existing organisation roles get the defaults;
  - running it twice is a no-op;
  - custom grants are untouched.
- [X] T004 [P] `server/src/shared/perio.ts` [FR-005, R3, P2–P6, P9]:
  - exports `SITE_CODES`, `BUCCAL`, `LINGUAL`, `furcationEntrances`, `attachmentLevel`, `summarize`,
    `compareExams` and `PROBING_ORDER`.
  - Fixture `server/tests/fixtures/perio-reference.json`: two exams with hand-computed summaries and deltas,
    including skipped teeth, unmeasured sites, a `+`-range depth (12) and a negative margin.
  - Test `server/tests/perio/rules.test.ts`:
    - entrances for all 32 teeth (upper molars b/m/d, lower molars b/l, 5 and 12 m/d, others none);
    - CAL only when both values exist;
    - `summarize` and `compareExams` equal the fixture;
    - `PROBING_ORDER` is the full 4-pass path, with sites in the direction of travel.
- [X] T005 [P] Client mirror `client/src/components/perio/metrics.ts` and `client/src/test/components/perio/metrics.test.ts`:
  - copy the fixture to `client/src/test/fixtures/perio-reference.json`;
  - assert identical `summarize` / `compareExams` / `PROBING_ORDER` / `furcationEntrances` results.
- [X] T006 Module skeleton `server/src/modules/perio/`:
  - files: `perio.routes`, `perio.controller`, `perio.service`, `perio.repository`, `perio.validator`,
    `perio.constants`;
  - `perio.constants`: `PERIO_TRANSITIONS`, `assertPerioTransition`, `EXAM_FIELDS`;
  - `perio.repository`: `withExamLock`;
  - `perio.validator`: ranges, `toothNumber` param 1–32, `expected_updated_at` ISO.
  - Mount `patientPerioRoutes` (with `mergeParams`) at `/api/v1/patients/:patientId/perio-exams` before
    `/api/v1/patients`, and `perioRoutes` at `/api/v1/perio-exams`, in `server/src/app.ts`.
  - Audit registry entry `{ route: 'perio-exams', entityType: 'perio_exam', model: 'perioExam', sensitiveRead: true,
    softDelete: true }`, with the model union extended.
  - Server locale keys from contracts/ui.md §7.
  - Register the 8 routes in `auth-matrix.test.ts` and `rbac/matrix.test.ts`: reopen for owner and admin only; the
    rest for owner, admin, doctor and assistant.
- [X] T007 [P] Client `client/src/api/perio.ts`: types and helpers per data-model.md. Add every client key of
  contracts/ui.md §7 to both locales; `locales.test` stays green.

**Checkpoint**: migration applied with grants backfilled, the rules match on both sides, and the routes are mounted
and guarded.

---

## Phase 3: User Story 1 — Record a periodontal exam quickly with the keyboard (Priority: P1) 🎯 MVP

**Goal**: start an exam (skipping missing teeth), enter the whole mouth by keyboard in probing order, with
per-tooth saves that never lose values.

**Independent Test**: spec US1. Keyboard-only entry of the upper buccal side visits the teeth in order, skips
missing teeth and saves every value.

### Tests for User Story 1 (write first)

- [X] T008 [P] [US1] `server/tests/perio/exams.test.ts` [FR-001, FR-002, P1]:
  - Start:
    - 32 readings, with the chart's missing teeth skipped and implant teeth flagged `implant`;
    - without a chart, none are skipped and no chart is created;
    - the examiner defaults to a provider actor;
    - a non-provider actor without `examiner_id` gets 400, as does an invalid examiner;
    - encounter link: same patient is OK; another patient or a cancelled encounter gets 400;
    - an inactive patient gets 409.
  - List and detail:
    - a list row per exam with a live summary;
    - the detail has teeth, sites and `attachment_level`;
    - a foreign organisation gets 404.
  - Header update: allowed only while the exam is a draft.
- [X] T009 [P] [US1] `server/tests/perio/teeth.test.ts` [FR-003, FR-004, FR-006, P3, P4, R4]:
  - saving a tooth with sites (`null` clears a value, omitted fields are unchanged);
  - range limits: depth 16, margin −6 or 11, and grade 4 each get 400;
  - `furcation.l` on an upper molar, any furcation on 8, and any furcation on a tooth flagged `implant` each get
    400 `errors.perio_furcation_entrance`;
  - `toothNumber` 33 gets 404;
  - a completed exam gets 409 `errors.perio_exam_not_editable`;
  - a stale `expected_updated_at` still saves and returns `overwritten: true`;
  - one audit entry `update perio_tooth_reading` with a site-level diff.
- [X] T010 [P] [US1] `client/src/test/components/perio/PerioEntryGrid.test.tsx` [FR-007, FR-008, SC-001, R6]:
  - Structure: `role="grid"`, `dir="ltr"`, and the cell aria labels.
  - Depth entry:
    - digits fill and advance along `PROBING_ORDER`, including across the midline and from buccal to palatal;
    - skipped teeth are passed over;
    - `+` then `2` gives 12;
    - Arabic-Indic `٤` gives 4.
  - Marks and passes:
    - `KeyB` / `KeyS` toggle marks on the last entered site without moving;
    - `KeyG` switches to the margin pass, where `-` then `1` gives −1.
  - Other keys:
    - the mobility and furcation rows accept 0–3 and have no cells for missing entrances;
    - arrow keys and Home/End move;
    - `KeyX` toggles skip.
  - Saving:
    - leaving a tooth calls `onSaveTooth` once with that tooth's changes;
    - a rejected save keeps the values, shows *Retry*, and retrying succeeds;
    - blur and `visibilitychange` flush unsaved teeth;
    - an `overwritten` result shows the notice.
  - Display:
    - reference values show when `previous` is given;
    - `readOnly` ignores keys.

### Implementation for User Story 1

- [X] T011 [US1] Server start, read and tooth save in `perio.service.ts` / `perio.repository.ts` / `perio.controller.ts`
  [R2, R4, contracts/endpoints.md]:
  - `startExam`:
    - skipped and implant teeth come from a new read helper
      `dentalService.toothStatusesByNumber(patientId)` in `server/src/modules/dental/dental.service.ts`, which
      returns `Map<number, ToothStatus>` or an empty map when there is no chart, so perio has no direct Prisma
      access to dental tables;
    - check the examiner and the encounter;
    - create the exam and its 32 readings in one transaction.
  - `listExams` and `getExam`, each with the live `summarize`.
  - `updateHeader`.
  - `saveTooth`:
    - takes the lock and checks the exam is a draft;
    - validates ranges and entrances;
    - updates the reading and upserts its sites;
    - reports `overwritten`;
    - records the audit through `auditService.record` after commit.

  T008 and T009 pass.
- [X] T012 [US1] `client/src/components/perio/PerioEntryGrid.tsx` [contracts/ui.md §1]: T010 passes.
- [X] T013 [US1] Pages and entry points:
  - **`client/src/pages/PerioExam.tsx`**: a lazy route `/patients/:patientId/perio/:examId` in `client/src/App.tsx`
    behind `RequirePermission perio_chart:read`. For now it holds the header, the draft edit form and the grid.
  - **`client/src/components/perio/PatientPerioSection.tsx`**: the exam list and *New exam*.
  - **`client/src/pages/PatientProfile.tsx`**: section `perio` (an id-anchored block like `plans`, `chart` and `documents`) and its `ProfileSectionBar` entry, gated by
    `perio_chart:read`.
  - **Tests** (any patient created through the API sends `gender`): `client/src/test/pages/PerioExam.test.tsx` (load, then the grid; draft header edit) and
    `client/src/test/pages/PatientProfile.test.tsx` (section and entry shown only with read access; *New exam*
    only with write).

**Checkpoint**: quickstart steps 1–3 pass.

---

## Phase 4: User Story 2 — See the gums: graph and summary (Priority: P1)

**Goal**: a buccal and lingual graph on 016's artwork, and the P6 summary.

**Independent Test**: spec US2. With known values, pockets of 5 mm or more are highlighted and the summary figures
are as expected.

### Tests for User Story 2 (write first)

- [X] T014 [P] [US2] `client/src/test/components/perio/PerioGraph.test.tsx` [FR-009, R7]:
  - four rows, `dir="ltr"`, and 16 columns in `columnOf` order;
  - per tooth, `data-line="cej"`, `"gm"` and `"pocket"` pass through three sites per side;
  - `data-deep-site` appears only where depth ≥ 5;
  - `data-bop` / `data-sup` dots, `data-furcation` with its grade, and `data-mobility`;
  - skipped teeth are faded;
  - a positive margin moves the gum line toward the root on both the upper and the lower rows.
- [X] T015 [P] [US2] `client/src/test/components/perio/PerioSummary.test.tsx` [FR-010, SC-003]: the figures from
  the fixture, and the *live* label on drafts.

### Implementation for User Story 2

- [X] T016 [US2] `client/src/components/perio/PerioGraph.tsx`:
  - imports `SIDE_TEMPLATE_OF` / `SIDE_TEMPLATES` from `components/dental/anatomical/toothSideShapes` (016) and
    `columnOf` from `components/dental/teeth.ts`;
  - `TYPICAL_LENGTH_MM` constant table per template, with its source noted in a comment.

  T014 passes.
- [X] T017 [US2] `client/src/components/perio/PerioSummary.tsx` (kit `StatsGrid` / `StatCard`). Wire the graph and
  summary into `PerioExam.tsx`. T015 passes.

**Checkpoint**: quickstart step 4 passes. US1 and US2 together are the MVP.

---

## Phase 5: User Story 3 — Complete an exam and compare over time (Priority: P2)

**Goal**: complete (fixing the summary), Owner/Admin reopen, delete of never-completed drafts, the timeline entry,
compare, reference values and the visit entry point.

**Independent Test**: spec US3. Two completed exams; *Compare* flags the ≥ 2 mm changes and shows the summary
deltas.

### Tests for User Story 3 (write first)

- [X] T018 [P] [US3] `server/tests/perio/lifecycle.test.ts` [FR-011, FR-012, FR-012a, P7, P8]:
  - Complete: fixes `summary`, `completed_*` and `was_completed`, and can complete a partly measured exam.
  - Transitions:
    - completing an already completed exam gets 409 `errors.invalid_perio_transition`;
    - a doctor's reopen gets 403;
    - an admin's reopen returns the exam to draft with `completed_*` cleared.
    - The audit entry for the reopen includes the old summary, and completing again gives a new summary.
  - Delete:
    - a never-completed draft is soft-deleted;
    - a completed or reopened exam gets 409 `errors.perio_exam_not_deletable`.
  - Assistant: may start, save, complete and delete a draft, and gets 403 on reopen.
- [X] T019 [P] [US3] `server/tests/perio/timeline.test.ts` [FR-013] and `server/tests/perio/registry.test.ts`
  [R5]:
  - only completed exams appear in the timeline, with their params;
  - the timeline is hidden without `perio_chart:read`;
  - the registry audits create, update, complete, reopen and delete.
- [X] T020 [P] [US3] Client [FR-014, FR-015, FR-016, SC-004]:
  - **`client/src/test/pages/PerioExam.test.tsx`**:
    - *Complete* with a confirm (write, draft);
    - *Reopen* only with `perio_chart:reopen` on a completed exam;
    - *Delete draft* only when the exam was never completed;
    - completed exams are read-only.
  - **`client/src/test/pages/PerioCompare.test.tsx`**:
    - defaults to the two latest completed exams;
    - flags only on changes of 2 mm or more;
    - summary deltas.
  - **`client/src/test/pages/Encounter.test.tsx`**: *New perio exam* in the *Chart* step with write access on an
    open visit creates the exam with `encounter_id` and navigates to it.

### Implementation for User Story 3

- [X] T021 [US3] Server:
  - `completeExam`, `reopenExam` (route guard `perio_chart:reopen`) and `deleteExam` in `perio.service.ts`;
  - the timeline source in `server/src/modules/perio/perio.timeline.ts`, imported by `perio.routes.ts`;
  - the client timeline string `timeline.perio_exam`, with a link from `PatientProfile.tsx`.

  T018 and T019 pass.
- [X] T022 [US3] Client:
  - lifecycle actions in `PerioExam.tsx`;
  - `client/src/pages/PerioCompare.tsx`, a lazy route `/patients/:patientId/perio/compare` using `compareExams`;
  - the previous completed exam passed as `previous` to the grid;
  - *Compare* in `PatientPerioSection`;
  - *New perio exam* in the 018 *Chart* step of `client/src/pages/Encounter.tsx`: a secondary `Button` in the row
    beside *Mark chart reviewed* (inside `#step-chart`, below the chart), shown on an open visit with
    `perio_chart:write`. A perio exam linked to the visit does **not** change any step tick (the *Chart* tick keeps
    018's rule: a condition or tooth procedure recorded in the visit, or *Mark chart reviewed*); the visit summary is
    unchanged.

  T020 passes.

**Checkpoint**: quickstart steps 5–8 pass.

---

## Phase 6: Polish & Cross-Cutting

- [X] T023 Full suites [FR-017, SC-006] (2026-09-30: server 92 suites / 1470 tests, client 97 files / 926 tests, lint no errors, build with lazy perio chunks):
  - `cd server && npx jest --runInBand --forceExit` (the whole suite);
  - `cd client && npm test && npm run lint && npm run build`.

  The token, design-system and locale guards stay green. The build must show the perio pages and artwork in lazy
  chunks.
- [X] T024 Migration rehearsal on a copy of the dev DB, starting from the T001 baseline:
  - the grants per data-model.md are present;
  - a second deploy changes nothing.
- [X] T025 Performance [SC-002, SC-005]: in the dev build, a full exam page opens in under 2 s and a tooth save
  round-trip takes under 1 s. Record the numbers in the status report.
- [~] T026 (agent walk 2026-09-30 in Arabic on a real browser: steps 1-6 and 9 verified; 7 (assistant login) and 8 (visit entry) covered by tests only; owner still walks English) Quickstart walk `specs/019-periodontal-charting/quickstart.md`, steps 1–9, in English and Arabic (owner,
  manual). Record it in `docs/status-report.md`.
- [X] T027 Docs:
  - `phases.md`: tick "Periodontal charting".
  - `docs/status-report.md`.
  - `specs/README.md`: mark 019 implemented.
  - `CLAUDE.md`: add `modules/perio`, `shared/perio.ts`, `components/perio/`, the perio pages, and the model and
    enum counts.
- [X] T028 Finish per CLAUDE.md:
  - commit;
  - `git merge --no-ff` into `master` (016–018 are already merged);
  - push `master` and `019-periodontal-charting`.

  **Only as the last step of an owner-started `/speckit-implement`.**

---

## Dependencies & Execution Order

- **Setup (T001)** → **Foundational (T002–T007)**: T002 before T003 and T006; T004 before T005; T007 is
  independent.
- **US1 (T008–T013)** needs Foundational.
- **US2 (T014–T017)** needs US1's page (T013) and 016's artwork.
- **US3 (T018–T022)** needs US1 (the service and page). It is independent of US2 except for the page composition.
- **Polish** comes after the stories.

## Parallel Example: Foundational

```text
T003 permissions + grant test | T004 shared rules + fixture | T007 client API + locales
then T005 (after T004) ; T006 (after T002)
```

## Implementation Strategy

1. **MVP = Foundational + US1 + US2**: record and see a full perio exam.
2. **US3**: lifecycle, timeline, compare and the visit entry point.
3. **Polish**: rehearsal, performance, walk, docs and merge.
