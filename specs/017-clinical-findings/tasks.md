---
description: "Task list for 017 clinical findings"
---

# Tasks: Clinical Findings

**Input**: design documents in `specs/017-clinical-findings/`:
- plan.md, spec.md (clarified 2026-09-29), research.md (R1–R12), data-model.md, contracts/endpoints.md,
  contracts/ui.md and quickstart.md.
- MVP spec v1.10 is commit `7f0f0c2`, and `seed_key` was added in `c017ebf`.
- This feature depends on 016 (branch chain) for `ToothPickerDialog` and `PickOnChartButton`.

**Tests**: required (constitution IX). Write each story's tests first and watch them fail. Existing diagnosis tests
(`server/tests/encounters/diagnoses.test.ts`, `client/src/test/pages/Encounter.test.tsx`) are updated in the task
that changes the behaviour they cover.

**Organization**: by the spec's user stories. The FR or research decision is in brackets after each task.

**Constraints**:
- **Nothing is copied from `dental-chart/`.** It is a UX reference only.
- **Runs and tooling**:
  - One server Jest run at a time (`npx jest --runInBand --forceExit`).
  - Stop the API dev server before `prisma generate` (Windows EPERM).
- **Code rules**:
  - Every UI string goes through `t()`, with keys in both `client/public/locales/{en,ar}/translation.json`.
  - API messages are keys in `server/src/config/locales/{en,ar}/translation.json`.
  - Only `components/ui` primitives and token classes.
  - Raw SQL only in repositories, as parameterised `$queryRaw`.
- **Route registration**: every new route goes into `CONTRACT` in `server/tests/architecture/auth-matrix.test.ts`
  and `ROUTES` in `server/tests/rbac/matrix.test.ts`, in the task that creates it.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Baseline:
  - Record the rehearsal baseline in the scratchpad: `SELECT count(*) FROM diagnoses`, `SELECT count(*) FROM role_permissions`, and the list of organisations.
  - Confirm Postgres (5433) and Redis are up.
  - Confirm the server and client suites are green on this branch.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: schema, permissions, Arabic folding, the catalogue module with seed and search, and the kit
`Combobox`. Every story depends on this phase.

- [X] T002 Schema and migration [data-model.md, R1, R2]:
  - **`server/prisma/schema.prisma`**:
    - enums `ClinicalFindingKind`, `DiagnosisCertainty` and `ClinicalCodeSystem`, each with a `/// Spec §9 (v1.10)` comment;
    - model `ClinicalCatalogItem` with `@@map("clinical_catalog_items")`, all columns and the four indexes of data-model.md, including GIN `search_text(ops: raw("gin_trgm_ops"))`;
    - `Diagnosis` gains `kind`, `certainty`, `catalog_item_id` (relation `onDelete: Restrict`), `name_ar @db.VarChar(255)`, `tooth_numbers Int[] @default([])`, `@@index([catalog_item_id, created_at])`;
    - `type DiagnosisType?` with no default;
    - back-relations on `Organization`.
  - **Migration**: `npm run prisma:migrate -- --name clinical_findings`, then append the hand-written data step to its `migration.sql` (R2):
    - insert the 3 `permissions` pairs `ON CONFLICT (resource, action) DO NOTHING`;
    - insert system-role `role_permissions` by slug: `clinical_catalog:read` for owner/admin/doctor/assistant, scope `all`; `clinical_catalog:write` for owner/admin, `all`; `encounters:record_findings` for owner/admin `all`, doctor `own`, assistant `all`;
    - `ON CONFLICT DO NOTHING`.
  - **Checks**:
    - Apply with `npm run prisma:deploy` on the test DB.
    - Run `prisma generate`.
    - `prisma migrate diff` against the shadow DB is empty.
- [X] T003 [P] `server/src/config/permissions.ts` [R2]:
  - Add `row('clinical_catalog','read', true,true,true,true,false,false)`, `row('clinical_catalog','write', true,true,false,false,false,false)` and `row('encounters','record_findings', true,true,'own',true,false,false)`.
  - Add the client labels `resources.clinical_catalog` and `actions.record_findings` in both locales.
  - `server/tests/rbac/role-permissions.test.ts` and the matrix spot checks stay green.
- [X] T004 [P] Migration grant test `server/tests/migrations/clinical-findings-grants.test.ts` [FR-006, R2]:
  - Create an organisation with system roles as they were **before** the pairs existed: delete the 3 pairs' `role_permissions`.
  - Re-run the migration's data-step SQL, read from the migration file.
  - Assert the defaults above, including doctor `own`.
  - Assert that a second run changes nothing.
  - Assert that a pre-existing custom grant is left untouched.
- [X] T005 [P] `server/src/shared/arabic.ts` exporting `foldSearchText(s)`, plus `server/tests/shared/arabic.test.ts` [R5]:
  - each mapping (أ إ آ ٱ→ا, ة→ه, ى→ي, ؤ→و, ئ→ي);
  - diacritics U+064B–U+065F and U+0670, and tatweel;
  - Arabic-Indic digits;
  - lower-casing;
  - whitespace collapse.

  Mirror it in `client/src/utils/arabic.ts` with `client/src/test/utils/arabic.test.ts`, using the same table-driven cases.
- [X] T006 [P] `server/src/middleware/role.middleware.ts`: `requireAnyPermission(...pairs)` [R3]:
  - It passes when the caller holds any pair and sets `req.permission` to the best matched grant plus `req.permissions` (all matched).
  - Otherwise it answers 403 `errors.forbidden`.
  - Unit test in `server/tests/middleware/role.middleware.test.ts`.
- [X] T007 Catalogue seed data `server/src/modules/clinical-catalog/clinical-catalog.seed.ts` [R6, FR-002, FR-003]:
  - A frozen, typed array: every billable ICD-10-CM FY2026 code in K00–K14, with its official English title.
  - Plus about 25 symptoms, 25 signs and 25 chronic conditions. Chronic conditions use ICD-10-CM codes where one exists (E11.9, I10, D68.9, J45.909, I25.10, N18.9, E03.9, K21.9, M81.0, B20…); others are `local` with no code.
  - Every entry has `seed_key` (code, or `local:<slug>`), `kind`, `code_system`, `name`, `name_ar` and `synonyms` (EN + AR).
  - The chart mapping follows the research R6 table.
  - The header comment cites the CMS source file and date.
  - Unit test `server/tests/clinical-catalog/seed-data.test.ts`:
    - unique seed keys;
    - every entry has both names;
    - codes match `^K(0\d|1[0-4])\.` for K entries;
    - a mapping only on diagnosis kinds;
    - never both mappings;
    - every `dental_condition` / `tooth_status` is a valid enum value.
- [X] T008 Catalogue module `server/src/modules/clinical-catalog/` (`routes`, `controller`, `service`, `repository`, `validator`, `constants`) [contracts/endpoints.md, R5, R11]:
  - **Repository**:
    - `search(orgId, terms, kind)` and `mostUsed(orgId, kind, since)`, both as `$queryRaw`;
    - `list` (paginated admin), `findById`, `create`, `update`, `setActive`;
    - `existingSeedKeys(orgId)`, `createMany`.
  - **Service**:
    - `search`, `list`, `create`, `update` (the seeded-field rule; `search_text` recomputed on every write);
    - `setActive`;
    - `seedOrganization(orgId)`: insert-only, with missing seed keys.
  - **Validator**: per contract, including the `synonyms` limits and one-mapping rule.
  - **Mounting and audit**:
    - Mount at `/api/v1/clinical-catalog` in `server/src/app.ts`.
    - Audit registry entry `{ route: 'clinical-catalog', entityType: 'clinical_catalog_item', model: 'clinicalCatalogItem' }`, with the model union extended in `server/src/modules/audit/audit.registry.ts`.
  - **Locales**: `errors.catalog_*`, `messages.catalog_item_*`.
  - **Seeding hooks**:
    - `organization.service.createOrganization`;
    - `permission.service.provisionAllOrganizations` (after roles);
    - `server/scripts/seed.ts`.
  - Register the 5 routes in `auth-matrix.test.ts` and `rbac/matrix.test.ts`.
- [X] T009 [P] Catalogue tests in `server/tests/clinical-catalog/`:
  - **`seed.test.ts`**:
    - a new organisation is seeded;
    - a second seed adds nothing;
    - an edited seeded entry is not overwritten;
    - boot provisioning seeds an existing organisation.
  - **`search.test.ts`**:
    - code prefix "k02";
    - English word;
    - Arabic word in every letter form (أسنان / اسنان / إسنان);
    - synonym;
    - kind filter;
    - inactive hidden;
    - code match ranked first;
    - ≤ 20 results;
    - another organisation's entries never returned.
  - **`most-used.test.ts`**:
    - top 10 by count over 90 days, per kind;
    - older and deleted findings ignored;
    - free text ignored;
    - empty → `[]`.
  - **`crud.test.ts`**:
    - clinic entry create/update;
    - seeded entry: only `name_ar`/`synonyms`/mapping change; the rest give 400 `errors.catalog_system_field`;
    - code clash 409;
    - both mappings 400;
    - deactivate/activate idempotent;
    - audit entries (create, update with diff);
    - doctor write 403, doctor read 200, receptionist read 403.
- [X] T010 [P] Kit `client/src/components/ui/Combobox.tsx`, exported from `ui/index.ts` [R7, contracts/ui.md §1]:
  - Tests in `client/src/test/ui/Combobox.test.tsx`:
    - aria roles and attributes;
    - ↑/↓/Home/End/Enter/Escape;
    - debounce (fake timers);
    - stale response dropped;
    - `minChars=0` loads on focus;
    - footer option selectable by keyboard;
    - the live region count;
    - RTL rendering.
  - Gallery entry in `client/src/pages/dev/Gallery.tsx` (en/ar); `gallery.test.tsx`, `design-system.test.ts` and `tokens.test.ts` stay green.
- [X] T011 [P] Client API and locales:
  - **`client/src/api/clinical-catalog.ts`**: `search`, `mostUsed`, `list`, `create`, `update`, `deactivate`, `activate`, `CatalogItem` type.
  - **`client/src/api/encounters.ts`**: `FindingKind`, `DiagnosisCertainty`; `Diagnosis`/`DiagnosisInput` gain `kind`, `certainty`, `catalog_item_id`, `name_ar`, `tooth_numbers`; `type` becomes nullable.
  - **Locales**: every key of contracts/ui.md §7 in `client/public/locales/{en,ar}/translation.json`; `client/src/test/locales.test.ts` is green.

**Checkpoint**: the migration is applied and grants are backfilled, the catalogue is seeded and searchable over the
API, and the `Combobox` is in the kit.

---

## Phase 3: User Story 1 — Record findings from a bilingual catalogue (Priority: P1) 🎯 MVP

**Goal**: pick coded, bilingual diagnoses from the catalogue (or type them), with one-click role and certainty.

**Independent Test**: spec US1. "K02.52" is found by code, "pulpitis" by English and "التهاب اللب" by Arabic. Role and
certainty are set, and the saved findings show the code and both names in both languages.

### Tests for User Story 1 (write first)

- [X] T012 [P] [US1] `server/tests/encounters/findings.test.ts` [FR-007–FR-010, FR-014, R1]:
  - **Defaults**: `kind` defaults to `diagnosis`; certainty defaults to `confirmed` for diagnoses and is `null` for other kinds.
  - **Kind-only fields**: `certainty` on a symptom gives 400 `errors.certainty_diagnosis_only`; `type` on a sign gives 400.
  - **Catalogue link**:
    - the server copies `code`/`name`/`name_ar` from the item, ignoring a sent `name`;
    - an inactive item gives 400 `errors.catalog_item_inactive`;
    - another organisation's item gives 404;
    - a kind mismatch gives 400.
  - **Immutability**: updating `kind` or `catalog_item_id` gives 400 `errors.finding_kind_immutable`; `name` can change only on free-text findings.
  - **Snapshot**: a catalogue edit after recording leaves the finding unchanged (SC-006).
  - **Rules kept**: a completed visit gives 409; soft delete; audit entries.
  - Update the existing `server/tests/encounters/diagnoses.test.ts` expectations for the new fields (existing tests otherwise unchanged).
- [X] T013 [P] [US1] `client/src/test/components/encounters/EncounterFindingsCard.test.tsx` [FR-012, FR-013, SC-001]:
  - focus shows the most used;
  - typing "k02" lists results with code, name and the other-language name;
  - picking adds a diagnosis, the first as primary;
  - certainty and role one-click call `updateDiagnosis`, and roll back with the server message on refusal;
  - the free-text footer opens `FindingDialog` with the typed name;
  - results already on the visit are tagged;
  - a closed visit is read-only (badges, no controls).
  - Update `client/src/test/pages/Encounter.test.tsx`: the diagnoses card is replaced by the findings card, the existing diagnosis dialog tests move to `FindingDialog`, and the remove-confirm flow is kept.

### Implementation for User Story 1

- [X] T014 [US1] Server findings rules [R1, contracts/endpoints.md]:
  - **Validator** (`server/src/modules/encounter/encounter.validator.ts`): `kind`, `certainty`, `catalog_item_id`, `name_ar`, `tooth_numbers` (validated with `isValidToothNumber`, deduped, ≤ 52), and the kind rules.
  - **Constants** (`encounter.constants.ts`): `FINDING_KINDS`, `CERTAINTIES`; `DIAGNOSIS_FIELDS` += new fields; `DIAGNOSIS_UPDATE_IMMUTABLE`.
  - **Service** (`encounter.service.ts`, `addDiagnosis` / `updateDiagnosis`):
    - load and check the catalogue item through `clinicalCatalogService.findActiveForOrg`;
    - snapshot the item's fields;
    - defaults (`type`/`certainty` per kind);
    - immutability;
    - the free-text-only name edits.
  - **Repository** (`encounter.repository.ts`): select the new columns.
  - T012 passes.
- [X] T015 [US1] `client/src/components/encounters/FindingDialog.tsx` (rename and evolve `DiagnosisDialog.tsx`) [contracts/ui.md §3]:
  - kind heading;
  - free-text name, code and `name_ar`;
  - role and certainty for diagnoses;
  - teeth via the documents `TeethPicker`, which includes *Pick on chart* since 016 (FR-013);
  - severity, description, notes;
  - the chronic hint;
  - `useFieldErrors`.
- [X] T016 [US1] `client/src/components/encounters/findings/EncounterFindingsCard.tsx` and `FindingRow.tsx` [contracts/ui.md §2]:
  - the kind `SegmentedControl` and the `Combobox` (search / most used via `api/clinical-catalog`);
  - groups;
  - one-click role and certainty with rollback;
  - the "on this visit" tag (`catalog_item_id` match);
  - picking a diagnosis sends `type: 'primary'` when the visit has no primary diagnosis yet (US1 scenario 3, the 014
    S009-3 rule);
  - *Edit* and *Remove* hooks.

  In `client/src/pages/Encounter.tsx`, replace the Diagnoses card (keeping `upsertById`, the remove modal, and `hasPrimary`). T013 passes.

**Checkpoint**: quickstart steps 2–3 pass.

---

## Phase 4: User Story 2 — Symptoms, signs and chronic conditions (Priority: P1)

**Goal**: the four kinds, the chronic condition added to the patient (audited, without `patients:update`), and
assistants recording symptoms and signs on the in-progress visits of their branch.

**Independent Test**: spec US2. An assistant records a symptom and a sign; the doctor records "Type 2 diabetes"; the
alerts on the profile and the next visit show the bilingual entry.

### Tests for User Story 2 (write first)

- [X] T017 [P] [US2] `server/tests/encounters/chronic.test.ts` [FR-015, FR-016, R4, SC-004]:
  - a doctor **without** `patients:update` records E11.9, and `chronic_conditions` gains "Type 2 diabetes mellitus without complications / <ar>";
  - a single-name free-text chronic condition adds that name;
  - skipped when the list already holds the EN name, the AR name or the combined form (in any case or spacing);
  - one audit entry `update patient` with before/after lists and description `finding:<id>`, and none when skipped;
  - `invalidatePatient` is called (the patient cache key is gone);
  - editing or deleting the finding leaves the patient list unchanged;
  - atomic: a forced failure after the append rolls both back;
  - an archived (inactive) patient's open visit still appends (spec edge case).
- [X] T018 [P] [US2] `server/tests/encounters/assistant-findings.test.ts` [FR-014a, R3]:
  - **Visibility**:
    - an assistant lists `GET /encounters` and sees in-progress visits of their branch only (not completed, not other branches);
    - `GET /encounters/:id` of a completed visit → 404.
  - **Allowed**: symptom and sign create/update/delete → 201/200.
  - **Inactive patient**: a chronic finding on an archived patient's open visit still appends (spec edge case; covered
    in T017).
  - **Refused**:
    - diagnosis or chronic create → 403 `errors.finding_kind_forbidden`;
    - updating a doctor's diagnosis → 403;
    - `PUT /encounters/:id` (notes), procedures, complete and cancel → 403.
  - **Scopes**:
    - a doctor with own scope still cannot reach another doctor's visit (404);
    - a receptionist → 403.
  - **Replays**: `rbac/matrix.test.ts` marks the 3 finding routes `any: true` with `['encounters:update','encounters:record_findings']` and supports the flag in its replay helper.
- [X] T019 [P] [US2] Client tests:
  - **`EncounterFindingsCard.test.tsx`**:
    - kind filters (symptom, sign, chronic) put picks in the right group;
    - no role or certainty on non-diagnoses;
    - the chronic hint in the dialog;
    - after a chronic save, the page reloads the patient alerts.
  - **`client/src/test/pages/Encounter.test.tsx`**, assistant user (`record_findings`, no `encounters:update`):
    - the search offers *Symptoms*/*Signs* only;
    - no *Complete visit*, Actions card, notes save, follow-up save or *Add procedure*;
    - a symptom can be added.

### Implementation for User Story 2

- [X] T020 [US2] Chronic append in `server/src/modules/encounter/encounter.service.ts` and `encounter.repository.ts` [R4]:
  - Inside `addDiagnosis` for `chronic_condition`: one `prisma.$transaction` (create, then the patient row `FOR UPDATE` — repository `lockPatientChronic(tx, patientId)`, then the conditional update).
  - After commit: `auditService.record` for the patient update when changed, then `invalidatePatient`.
  - T017 passes.
- [X] T021 [US2] Assistant visibility and per-kind guard [R3]:
  - **Routes** (`encounter.routes.ts`): the 3 finding routes switch to `requireAnyPermission(['encounters','update'],['encounters','record_findings'])`.
  - **Service** (`encounter.service.ts`):
    - `scoped()` / `getEncounter` accept a `widenForFindings` flag, computed in the controller from `effectivePermissions` (own `encounters:read` + `record_findings` scope `all`), meaning `provider_id = actor` OR (`status = in_progress` AND `branch_id = actor.branch_id`);
    - the per-kind check against `req.permissions`: diagnosis/chronic need `encounters:update` in scope, else 403 `errors.finding_kind_forbidden`.
  - **Repository**: support the OR filter.
  - T018 passes.
- [X] T022 [US2] Client:
  - **`EncounterFindingsCard`**: `canDiagnose` / `canRecordFindings` gating of kinds (contracts/ui.md §2).
  - **`pages/Encounter.tsx`**:
    - the assistant view hides the controls listed in contracts/ui.md §4;
    - after a chronic save, re-fetch `encountersApi.get` for the alerts only, keeping drafts per §9 rule 10 — reuse the existing patch-in-place pattern.
  - T019 passes.

**Checkpoint**: quickstart steps 5–6 pass. US1 + US2 are the MVP.

---

## Phase 5: User Story 3 — Findings on teeth, and onto the chart (Priority: P2)

**Goal**: teeth on findings via *Pick on chart*, and *Add to chart* for mapped findings.

**Independent Test**: spec US3. K02.52 on 36 and 46, then *Add to chart*, gives active caries on both, linked to the
visit.

### Tests for User Story 3 (write first)

- [X] T023 [P] [US3] `client/src/test/components/encounters/addToChart.test.ts` and `EncounterFindingsCard.test.tsx` [FR-011, FR-017, FR-018, R9, SC-005]:
  - **Picking teeth**: *Pick on chart* opens `ToothPickerDialog` (multiple); confirming saves `tooth_numbers` and shows chips in the notation.
  - **Condition mapping**: *Add to chart* maps numbers to ids and calls `addConditionsBulk` with `{ condition: 'caries', severity: finding.severity ?? 'moderate', encounter_id }`.
  - **Status mapping**: calls `setStatusBulk(…, 'missing')`.
  - **No chart**: `initChart` with `defaultChartType(dob)`, then the bulk call.
  - **Missing teeth**: an error toast names the teeth in the notation, and no bulk call is made.
  - **Hidden**: the button is hidden without `dental_chart:write`, without teeth, without a mapping, or on a closed visit.
  - **After success**: the *Added to chart* badge shows.

### Implementation for User Story 3

- [X] T024 [US3] `client/src/components/encounters/findings/addToChart.ts` (pure orchestration over `api/dental`) and the row wiring in `FindingRow.tsx`:
  - **Teeth**: chips via `toothLabel` and `useToothLabelMode`; `PickOnChartButton` → `ToothPickerDialog` (016) with `patientId`/`patientDateOfBirth`; confirm → `updateDiagnosis({ tooth_numbers })`.
  - ***Add to chart***: per R9.

  T023 passes.

**Checkpoint**: quickstart step 4 passes.

---

## Phase 6: User Story 4 — Maintain the clinic's catalogue (Priority: P3)

**Goal**: an admin page to add clinic entries, correct seeded Arabic names, synonyms and mappings, and
deactivate/reactivate.

**Independent Test**: spec US4. A new clinic entry is found in a visit; a deactivated entry is not; old findings keep
their names.

### Tests for User Story 4 (write first)

- [X] T025 [P] [US4] `client/src/test/pages/AdminClinicalCatalog.test.tsx` [FR-005, contracts/ui.md §6]:
  - lists with filters and pagination;
  - add a clinic entry (both names, synonyms as chips, mapping);
  - editing a seeded entry disables code, English name and kind, showing the hint;
  - deactivate and reactivate;
  - a code-clash error on the code field;
  - a doctor sees the list without write controls;
  - the nav item is visible with `clinical_catalog:read` and hidden without it.

### Implementation for User Story 4

- [X] T026 [US4] `client/src/pages/AdminClinicalCatalog.tsx`, with the route in `client/src/App.tsx` (`RequirePermission clinical_catalog:read`) and the nav item in `client/src/layout/navigation.ts` (main section after *Treatment plans*, `BookMarked`) [R11]. T025 passes.

**Checkpoint**: quickstart step 1 and step 7 (snapshot) pass.

---

## Phase 7: Polish & Cross-Cutting

- [X] T027 [P] Timeline [FR-019, R10]:
  - **Server**: `server/src/modules/encounter/encounter.timeline.ts` passes `diagnoses` and `diagnoses_ar` (diagnosis kind, primary first; `diagnoses_ar` falls back to English). Test in `server/tests/encounters/timeline.test.ts` (or the existing timeline test).
  - **Client**: `client/src/pages/PatientProfile.tsx` uses `timeline.encounter_with_diagnoses` when present, with `diagnoses_ar` in Arabic. Test in `client/src/test/pages/PatientProfile.test.tsx`.
- [X] T028 Full suites:
  - `cd server && npx jest --runInBand --forceExit` (whole suite);
  - `cd client && npm test && npm run lint && npm run build`;
  - the server locale parity and client locale, token and design-system tests are green.
- [X] T029 Migration rehearsal on a copy of the dev DB with the T001 baseline:
  - the diagnoses count is unchanged;
  - every existing row has `kind = diagnosis`, `certainty IS NULL` and its `type` unchanged;
  - the grants are present per data-model.md;
  - the boot seed filled every organisation's catalogue;
  - a second boot adds nothing.
- [X] T030 Performance check [SC-003]: with 1,000 catalogue rows (fixture), `GET /clinical-catalog?q=…` answers in < 500 ms locally. Record it in the status report.
- [ ] T031 (owner, manual — recorded as M26 in docs/status-report.md) Owner review of the seeded Arabic names (quickstart step 1). Record it in `docs/status-report.md`.
- [ ] T032 (owner, manual — M26) Quickstart walk `specs/017-clinical-findings/quickstart.md` steps 1–9 in English and Arabic (owner, manual).
- [X] T033 Docs:
  - `phases.md`: tick "Clinical findings" with a summary.
  - `docs/status-report.md`.
  - `specs/README.md`: mark 017 implemented.
  - `CLAUDE.md` structure:
    - `modules/clinical-catalog`, `shared/arabic.ts`;
    - `requireAnyPermission`;
    - `ui/Combobox`, `components/encounters/findings/`;
    - `pages/AdminClinicalCatalog`;
    - the model and enum counts.
- [X] T034 Finish per CLAUDE.md: commit, `git merge --no-ff` into `master` (after 016 is merged), and push `master` and `017-clinical-findings`. **Only as the last step of an owner-started `/speckit-implement`.**

---

## Dependencies & Execution Order

- **Setup (T001)** comes before **Foundational (T002–T011)**.
  - T002 comes before T003/T004/T008.
  - T005, T006, T010 and T011 are independent.
  - T007 comes before T008, and T008 before T009.
- **US1 (T012–T016)** needs Foundational.
- **US2 (T017–T022)** needs US1 (T014 validators and service).
- **US3 (T023–T024)** needs US1 (T016 rows) and 016's picker.
- **US4 (T025–T026)** needs only Foundational (T008, T010, T011), so it can run in parallel with US1–US3.
- **Polish (T027–T034)** comes after the stories.

## Parallel Example: Foundational

```text
T003 permissions.ts | T005 arabic fold (server + client) | T006 requireAnyPermission | T010 Combobox | T011 API + locales
then T007 → T008 → T009
```

## Implementation Strategy

1. **MVP = Foundational + US1 + US2**: coded bilingual findings, the four kinds, chronic conditions reaching the
   patient, and the assistant intake of symptoms and signs.
2. **US3**: teeth and *Add to chart*.
3. **US4**: catalogue upkeep. It can land earlier in parallel.
4. **Polish**: timeline, rehearsal, the Arabic review, the walk and merge.
