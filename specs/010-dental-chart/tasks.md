# Tasks: Dental Chart (Odontogram)

**Input**: `/specs/010-dental-chart/` — [spec.md](./spec.md), [plan.md](./plan.md),
[research.md](./research.md) (R1–R12), [data-model.md](./data-model.md),
[contracts/endpoints.md](./contracts/endpoints.md), [quickstart.md](./quickstart.md)

**Tests**: required — constitution IX gates the feature; SC-001/SC-003/SC-005 name server tests, SC-007 the locale guard.

**Format**: `- [ ] TID [P?] [Story?] description with file path` · `[P]` = different files, no unfinished dependency.

---

## Phase 1: Setup (shared infrastructure)

- [X] T001 Mark the three Phase 3 dental items in `phases.md` (lines 58–60: "Dental Chart backend", "Dental Chart UI (Odontogram)", "Tooth conditions & procedures") as in progress for `010-dental-chart` using the file's existing in-progress convention, before any code change (constitution II; `CLAUDE.md` "update it before and after every feature")
- [X] T002 Add to `server/prisma/schema.prisma` the enums `DentalChartType` (`adult|child`), `ToothStatus` (`present|missing|implant|impacted|unerupted`), `ToothConditionType` (`caries|fracture|abscess|periodontitis|erosion|other`), `ToothConditionSeverity` (`mild|moderate|severe`), `ToothConditionStatus` (`active|treated|monitoring`) and the models from data-model.md, `@@map`ped to snake_case plural tables: `DentalChart` (`dental_charts`: `patient_id` uuid **@unique** FK → patients, `chart_type` default `adult`, `notes` Text nullable, `last_updated_at` `@updatedAt`, `created_at` default now), `ToothRecord` (`tooth_records`: `dental_chart_id` FK, `tooth_number` Int, `status` default `present`, `notes` Text nullable, `created_at`, `updated_at @updatedAt`, **`@@unique([dental_chart_id, tooth_number])`** §19), `ToothCondition` (`tooth_conditions`: `tooth_record_id` FK, `encounter_id` uuid nullable FK → encounters, `condition`, `surfaces String[]` default `[]`, `severity`, `description` Text nullable, `status` default `active`, `diagnosed_at` default now, `resolved_at` nullable, `created_at`, `updated_at`, `@@index([tooth_record_id])`, `@@index([encounter_id])`), `ToothProcedure` (`tooth_procedures`: `tooth_record_id` FK, `procedure_id` uuid **@unique** FK → procedures, `surfaces String[]`, `material` VarChar(100) nullable, `shade` VarChar(20) nullable, `notes` Text nullable, `performed_at`, `deleted_at` nullable, `created_at`, `updated_at`, `@@index([tooth_record_id])`); back-relations `Patient.dental_chart`, `Encounter.tooth_conditions`, `Procedure.tooth_procedure`
- [X] T003 Create the migration with `cd server; npm run prisma:migrate -- --name dental_chart` (never `db push`), check the generated `server/prisma/migrations/<ts>_dental_chart/migration.sql` contains the five enum types, four tables, both unique indexes and the FK indexes, then `npm run prisma:deploy`
- [X] T004 [P] Create `server/src/shared/teeth.ts` (R4/R5): a `TEETH` table keyed by stored number — permanent 1–32 (Universal label `"1"`…`"32"`, FDI 18…11, 21…28, 38…31, 41…48) and deciduous 51–55, 61–65, 71–75, 81–85 (Universal letters A–J upper right→left = 55,54,53,52,51,61,62,63,64,65; K–T lower left→right = 75,74,73,72,71,81,82,83,84,85) — each with `dentition` (`permanent|deciduous`), `arch` (`upper|lower`), `type` (`incisor|canine|premolar|molar`), `universal_label`, `fdi`, display order; export `PERMANENT_TEETH`, `DECIDUOUS_TEETH`, `TOOTH_SURFACES = ['M','O','D','B','L','I']`, `isValidToothNumber(n)`, `surfacesFor(n)` (M,D,B,L + `I` for incisors/canines, `O` for premolars/molars), `dedupeSurfaces(arr)`
- [X] T005 Repoint `server/src/modules/encounter/encounter.constants.ts` and `encounter.validator.ts` to `shared/teeth.ts` (remove the local `TOOTH_NUMBER_RANGES`, `TOOTH_SURFACES`, `isValidToothNumber`); this **tightens** the procedure tooth range — update the 009 expectations in `server/tests/encounters/procedures.test.ts` so 56/60/86 are rejected and 55/61/85 accepted
- [X] T006 [P] Add server locale keys to `server/src/config/locales/{en,ar}/translation.json` in lockstep: `errors.dental_chart_not_found`, `errors.dental_chart_exists`, `errors.tooth_not_found`, `errors.tooth_condition_not_found`, `errors.surface_not_on_tooth`, `errors.encounter_not_linkable`, `errors.condition_not_resolvable`, plus `fields.*` for `chart_type`, `status`, `condition`, `severity`, `surfaces`, `encounter_id`, `material`, `shade`, `resolves_condition_ids` (reuse `errors.patient_inactive`, do not re-add)
- [X] T007 [P] Add the client namespace `dental.*` (section title, empty state, initialise, chart types, tooth statuses, condition types, severities, condition statuses, surface names M/O/D/B/L/I, `tooth_aria` with `{{label}}`/`{{status}}`, label modes Universal/FDI, panel headings, procedure history columns, settings dialog, material/shade/resolves-conditions labels, success toasts) and `encounter.dental_chart` to `client/public/locales/{en,ar}/translation.json`
- [X] T008 [P] Create `client/src/components/dental/teeth.ts` mirroring T004 (numbers, labels, FDI, arch, type, display order, `surfacesFor`) — pure data, no React

---

## Phase 2: Foundational (blocks every user story)

- [X] T009 Create `server/src/shared/clinical-hooks.ts` (R1): typed registry `registerClinicalHooks({ onEncounterOpened?, beforeProcedureSave?, onProcedureSaved? })` and runners `runEncounterOpened(ctx)`, `runBeforeProcedureSave(ctx)` (awaits each, lets `AppError`s propagate — nothing has been written yet), `runProcedureSaved(ctx)`; the two after-save runners (`runEncounterOpened`, `runProcedureSaved`) await each handler inside `try/catch`, **never rethrow**, and `logger.error` the hook name, encounter/procedure id and error (research R1 failure policy); contexts carry `actor` (`id`, `organization_id`, `branch_id`), `encounter` (`id`, `patient_id`, `branch_id`, `status`), `procedure` (after save) and the raw `dental` body object; no import from any module
- [X] T010 Call the hooks from `server/src/modules/encounter/encounter.service.ts`: `runEncounterOpened` after `repo.create` in `createEncounter`; `runBeforeProcedureSave` before the write and `runProcedureSaved` after it in `addProcedure` and `updateProcedure` (pass `body.dental`, the resulting `tooth_number`/`tooth_surface`, and the existing procedure on update); the encounter module must not import `modules/dental`
- [X] T011 [P] Create `server/src/modules/dental/dental.constants.ts`: enum value arrays from `$Enums` (`DENTAL_CHART_TYPES`, `TOOTH_STATUSES`, `TOOTH_CONDITION_TYPES`, `TOOTH_CONDITION_SEVERITIES`, `TOOTH_CONDITION_STATUSES`), `CONDITION_TRANSITIONS` (every edge among `active`, `monitoring`, `treated` valid, R9), `ADULT_AGE_THRESHOLD = 12`, and field lists `CHART_UPDATE_FIELDS = ['notes','chart_type']`, `TOOTH_UPDATE_FIELDS = ['status','notes']`, `CONDITION_CREATE_FIELDS = ['condition','severity','surfaces','description','encounter_id']`, `CONDITION_UPDATE_FIELDS = ['surfaces','severity','description','status']`
- [X] T012 Create `server/src/modules/dental/dental.repository.ts` (only file touching Prisma for dental): `findPatient(patient_id, organization_id)` (via `branch.organization_id`), `findChartByPatient`, `findChartById(id, organization_id)` (via `patient.branch.organization_id`), `createChartIfAbsent({ patient_id, chart_type, teeth })` in one `$transaction` using `dentalChart.createMany({ skipDuplicates: true })` then — only when count = 1 — `toothRecord.createMany({ skipDuplicates: true })`, returning `{ created: boolean, chart }` (R3); `addMissingTeeth(chart_id, numbers)` (`createMany skipDuplicates`); `touchChart(chart_id)`; tooth/condition/tooth-procedure finders scoped by organisation; `listTeeth(chart_id)` including all conditions (newest first, with `encounter { id, encounter_number }`) and `_count` of tooth procedures where `deleted_at: null` and `procedure.status != cancelled`
- [X] T013 Create `server/src/modules/dental/dental.service.ts` core: `Actor` type, `defaultChartType(date_of_birth, today)` (`adult` iff age ≥ 12 or no DOB, rule 2), `ensureChart(patient_id, actor, { source: 'http' | 'hook', reason, chart_type? })` (calls `createChartIfAbsent`, seeds `PERMANENT_TEETH` or `DECIDUOUS_TEETH`, returns `{ created, chart }`; **only when `source === 'hook'` and `created`** records an audit entry via `auditService.record` — action `create`, entity `dental_chart`, description naming `reason`; the manual HTTP path is audited by the middleware alone, so each creation yields exactly one entry — research R11), `assertPatientWritable(patient)` → 409 `errors.patient_inactive`, serializers adding `dentition`, `type`, `universal_label`, `fdi`, `valid_surfaces` from `shared/teeth.ts`; every write path ends with `repo.touchChart` (R10)
- [X] T014 [P] Create `server/src/modules/dental/dental.validator.ts`: `uuidParam('id')`/`uuidParam('patientId')`; chart create (`chart_type` optional enum), chart update (`notes` optional string ≤ 5000 nullable, `chart_type` optional enum); tooth update (`status` optional enum, `notes` optional string ≤ 2000 nullable, at least one present); condition create (`condition` required enum, `severity` required enum, `surfaces` optional array ⊆ `TOOTH_SURFACES`, `description` optional ≤ 2000, `encounter_id` optional uuid); condition update (`surfaces`, `severity`, `description`, `status` optional enum); exported `validateProcedureDental` chain (`dental` optional object, `dental.material` ≤ 100, `dental.shade` ≤ 20, `dental.notes` ≤ 2000, `dental.resolves_condition_ids` optional uuid array) — messages via the shared `msg()` helper
- [X] T015 Register dental in `server/src/modules/audit/audit.registry.ts` (R11): routes `dental-chart` and `dental-charts` → `dental_chart` (model `dentalChart`), `teeth` → `tooth_record` (model `toothRecord`), `conditions` and `tooth-conditions` → `tooth_condition` (model `toothCondition`), all `sensitiveRead: false`; extend the `model` union; make `ENTITY_TYPES` unique and append `tooth_procedure`; add a registry test case to `server/tests/audit/*` asserting `POST /patients/:id/dental-chart` resolves to *create dental_chart* and `POST /teeth/:id/conditions` to *create tooth_condition*
- [X] T016 Create `server/src/modules/dental/dental.{controller,routes}.ts` skeleton and mount in `server/src/app.ts`: `/api/v1/patients/:patientId/dental-chart` (router with `mergeParams`, mounted **before** `/api/v1/patients`), `/api/v1/dental-charts`, `/api/v1/teeth`, `/api/v1/tooth-conditions`; every route `authenticate` + `requirePermission('dental_chart', 'read'|'write')` + validator + `validateRequest`; responses only via `successResponse`/`createdResponse`; create `server/src/modules/dental/dental.hooks.ts` now as an empty `registerClinicalHooks({})` stub and import it from `dental.routes.ts` (T021/T037 fill it in — the build stays green between phases)
- [X] T017 [P] Create `client/src/api/dental.ts` (through `api/client.ts` only): types `DentalChart`, `Tooth`, `ToothCondition`, `ToothProcedureItem`; helpers `getChart(patientId)` (resolves `null` on 404 `dental_chart_not_found`), `initChart(patientId, body)`, `updateChart(id, body)`, `listTeeth(chartId)`, `updateTooth(id, body)`, `addCondition(toothId, body)`, `updateCondition(id, body)`, `toothProcedures(toothId)`; extend the `Procedure` type in `client/src/api/encounters.ts` with `dental: { tooth_procedure_id, material, shade, notes } | null` and the create/update body with `dental?`

**Checkpoint**: schema migrated, shared tooth table, hook seam, dental module mounted with guards.

---

## Phase 3: User Story 1 — the doctor sees the patient's odontogram (P1) 🎯 MVP

**Goal**: a chart with a full dentition exists from the first encounter (or manual init) and renders as an odontogram on the patient profile. **Independent test**: quickstart steps 1–2, 7 (read side), 8.

### Tests (write first, expect red)

- [X] T018 [P] [US1] `server/tests/dental/chart.test.ts`: first encounter creates an `adult` chart with 32 `present` teeth 1–32; patient under 12 → `child` with the 20 deciduous numbers; no DOB → adult; second encounter creates no second chart; `POST /patients/:id/dental-chart` → 201 (optional `chart_type` honoured) and again → 409 `errors.dental_chart_exists` with `details.dental_chart_id`; `GET` without chart → 404 `errors.dental_chart_not_found`; foreign-org patient → 404; inactive patient POST → 409 `errors.patient_inactive`; **ten concurrent** `POST /encounters` for one chart-less patient (walk-ins) → exactly one chart and 32 tooth records (SC-001); **exactly one** audit entry `create dental_chart` per creation on both the manual and the auto path (`tests/setup/audit.ts` helpers); **hook failure policy** — with the dental `onEncounterOpened` handler forced to throw (jest spy on `dentalService.ensureChart`), `POST /encounters` still answers 201 with the encounter and no chart exists, and the next encounter for that patient creates it; **SC-004 performance** — seed a chart with 50 conditions and 50 tooth procedures, `GET /dental-charts/:id/teeth` returns all of them in one request within 2000 ms (and the repository issues a single teeth query with included conditions and `_count`, no per-tooth queries)
- [X] T019 [P] [US1] Extend `server/tests/rbac/matrix.test.ts` with the 8 dental routes: read routes allowed for owner/admin/doctor/assistant, write routes for owner/admin/doctor, receptionist/accountant 403 on all (SC-005)
- [X] T020 [P] [US1] `server/tests/dental/teeth-table.test.ts` (unit): `shared/teeth.ts` — 52 valid numbers, 56/60/66/70/76/80/86/0/33 invalid; FDI and Universal labels for 1, 8, 9, 16, 17, 24, 25, 32, 55, 51, 61, 65, 75, 71, 81, 85; `surfacesFor` gives `I` only to incisors/canines and `O` only to premolars/molars; `defaultChartType` boundary at exactly 12 years

### Implementation

- [X] T021 [US1] Create `server/src/modules/dental/dental.hooks.ts` with `registerClinicalHooks({ onEncounterOpened: ({ encounter, actor }) => dentalService.ensureChart(encounter.patient_id, actor, { source: 'hook', reason: 'encounter:' + encounter.id }) })` (R2) — replacing the T016 stub
- [X] T022 [US1] Implement in `dental.service.ts` + controller + routes: `GET /patients/:patientId/dental-chart` (→ `{ id, patient_id, chart_type, notes, last_updated_at, created_at, counts: { teeth, active_conditions } }`) and `POST /patients/:patientId/dental-chart` (via `ensureChart(…, { source: 'http' })`, `chart_type` default by age, 409 on existing with `details.dental_chart_id`, inactive patient 409) and `GET /dental-charts/:id/teeth` (ordered upper right → upper left → lower left → lower right, permanent before deciduous; each tooth with `conditions`, `procedure_count`, labels, `valid_surfaces`)
- [X] T023 [P] [US1] Create `client/src/components/dental/Odontogram.tsx` (R12): inline SVG with `dir="ltr"`, two arches from `teeth.ts` display order (patient's right on the viewer's left), each tooth a `<g role="button" tabIndex={0}>` with Enter/Space + click → `onSelect(tooth)`, `aria-label={t('dental.tooth_aria', …)}`, `aria-pressed` for the selected tooth; five surface polygons per tooth (B top, L bottom, M/D toward/away from the midline, O/I centre) filled by the most severe **active** condition per surface (`fill-danger` active, `fill-warning` monitoring, `fill-surface` none) with `stroke-border`; empty surface list colours the whole tooth; status glyphs for `missing` (cross, faded), `implant`, `impacted`, `unerupted`; a `fill-primary` dot when `procedure_count > 0`; label under each tooth by `labelMode` prop (`universal|fdi`); token utilities only (no hex/rgb)
- [X] T024 [US1] Create `client/src/components/dental/DentalChartSection.tsx`: loads `getChart` + `listTeeth` for a patient; `Skeleton` while loading; `EmptyState` with *Initialise chart* `Button` when `can('dental_chart','write')` (calls `initChart`, toasts, reloads) or a plain notice for read-only users; otherwise a `Card` with `PageHeader`-style title, the `Odontogram`, and a slot for the tooth panel (US2); read-only mode hides every edit control when `!can('dental_chart','write')`
- [X] T025 [US1] Mount `DentalChartSection` in `client/src/pages/PatientProfile.tsx` only when `can('dental_chart','read')` (receptionist/accountant see no dental section)
- [X] T026 [P] [US1] `client/src/test/components/dental/Odontogram.test.tsx`: renders 32 (adult) / 20 (child) teeth with Universal labels; keyboard Enter selects a tooth; missing status gets the missing glyph and label; active caries on M,O colours those two surfaces with the danger fill; SVG root keeps `dir="ltr"` when i18n language is `ar`; extend `client/src/test/pages/PatientProfile.test.tsx`: section shown for doctor, hidden for receptionist, empty state + *Initialise chart* for writer, notice only for assistant

**Checkpoint**: US1 independently demonstrable — MVP.

---

## Phase 4: User Story 2 — tooth status and conditions (P1)

**Goal**: select a tooth, change its status, add/edit conditions (optionally tied to the open encounter). **Independent test**: quickstart step 3, 7 (write side), 9.

### Tests

- [X] T027 [P] [US2] `server/tests/dental/teeth.test.ts`: `PUT /teeth/:id { status: "missing", notes }` → 200 + audit `update tooth_record` with diff; invalid status → 400; empty body → 400; assistant → 403; foreign tooth → 404 `errors.tooth_not_found`; inactive patient → 409; chart `last_updated_at` moves
- [X] T028 [P] [US2] `server/tests/dental/conditions.test.ts`: create caries M,O moderate → 201 `active`, `diagnosed_at` set; with `encounter_id` of an in-progress encounter of the same patient → linked; encounter of another patient / completed / cancelled → 400 field `encounter_id` `errors.encounter_not_linkable`; surface `X` → 400; `I` on tooth 14 and `O` on tooth 8 → 400 `errors.surface_not_on_tooth`; duplicate surfaces collapsed; unknown condition/severity → 400; `PUT /tooth-conditions/:id` through **every** `CONDITION_TRANSITIONS` edge — entering `treated` sets `resolved_at`, leaving clears it; `condition`/`encounter_id` in the update body ignored; doctor may chart another doctor's patient (no own qualifier); audit `create`/`update tooth_condition`

### Implementation

- [X] T029 [US2] Implement `PUT /teeth/:id`, `POST /teeth/:id/conditions`, `PUT /tooth-conditions/:id` in `server/src/modules/dental/dental.{service,controller,routes}.ts`: organisation scoping via the chart's patient (404s), `assertPatientWritable`, surfaces checked against `surfacesFor(tooth_number)` and de-duplicated (R5), encounter link check (R8: exists in org, same `patient_id`, `status === 'in_progress'`), `resolved_at` rule (R9), `touchChart`
- [X] T030 [P] [US2] Create `client/src/components/dental/ToothPanel.tsx`: `DetailCard` with the tooth label (Universal + FDI), status `Select` + notes `Textarea` + *Save* (writers only), conditions `Table` (type, surfaces, severity `Badge`, status `Badge`, diagnosed/resolved dates, encounter number) with a status `Select` per row for writers, *Add condition* `Button`; procedure history table placeholder filled in US3
- [X] T031 [P] [US2] Create `client/src/components/dental/ConditionDialog.tsx` (`Modal`): condition `Select`, severity `Select`, surface `Checkbox` group limited to the tooth's `valid_surfaces`, description `Textarea`; optional `encounterId` prop sent as `encounter_id`; field errors through `useFieldErrors`
- [X] T032 [US2] Wire `ToothPanel` + `ConditionDialog` into `DentalChartSection.tsx` (selected tooth state, reload teeth after each save, success toasts); add an `encounterId` prop passed down to `ConditionDialog`
- [X] T033 [US2] Add a *Dental chart* `Button` to `client/src/pages/Encounter.tsx` (visible with `can('dental_chart','read')`) opening a wide `Modal` that renders `DentalChartSection` for the encounter's patient with `encounterId` set only while the encounter is `in_progress`
- [X] T034 [P] [US2] `client/src/test/components/dental/ToothPanel.test.tsx`: selecting a tooth shows its conditions; status change calls `updateTooth`; `ConditionDialog` offers `I` but not `O` for tooth 8 and posts `encounter_id` when given; assistant sees no edit controls; extend `client/src/test/pages/Encounter.test.tsx` for the *Dental chart* modal

---

## Phase 5: User Story 3 — procedures land on the tooth (P1)

**Goal**: a procedure with a tooth number creates/moves/soft-removes its tooth-procedure entry, carries material/shade and can resolve conditions. **Independent test**: quickstart steps 4–5.

### Tests

- [X] T035 [P] [US3] `server/tests/dental/procedures.test.ts`: procedure with `tooth_number: 14, tooth_surface: ["M","O"], dental: { material: "composite", shade: "A2" }` → one `tooth_procedures` row on tooth 14 with those values and `performed_at` = procedure's; response `dental` populated; patient without chart → chart created first; tooth 55 on an adult chart → deciduous record added on demand and holds the row; `dental.resolves_condition_ids` with one `active` and one `monitoring` condition → both `treated` + `resolved_at`; with the dental `onProcedureSaved` handler forced to throw → procedure still 201, next update of the procedure reconciles the tooth row; condition of another tooth / already treated / other patient → 400 field `dental.resolves_condition_ids` `errors.condition_not_resolvable` **and no procedure is written**; `tooth_surface: ["I"]` on tooth 14 → 400 `errors.surface_not_on_tooth`, no procedure written; update tooth 14 → 15 moves the same row; clearing `tooth_number` sets `deleted_at` (history empty), setting it again restores the same row id; cancelling the procedure keeps the row, `GET /teeth/:id/procedures` shows `procedure.status: cancelled`, `procedure_count` drops, resolved conditions stay treated; procedure without tooth → no dental rows; `tooth_surface: ["M","M","O"]` → tooth row stores `["M","O"]`; patient set `inactive` while the encounter is open → procedure with a tooth still creates the tooth row, but with `dental.resolves_condition_ids` → 409 `errors.patient_inactive` and no procedure written; `GET /teeth/:id/procedures` newest first with procedure/encounter/provider; audit entries `tooth_procedure` create/update and `tooth_condition` update recorded by the hook

### Implementation

- [X] T036 [US3] Add to `server/src/modules/dental/dental.repository.ts`: `upsertToothProcedure(procedure_id, data)` (by unique `procedure_id`, sets `deleted_at: null`), `softRemoveToothProcedure(procedure_id)`, `findConditionsForResolve(ids)`, `resolveConditions(ids, at)`, `ensureToothRecord(chart_id, tooth_number)` (`createMany skipDuplicates` then find), `listToothProcedures(tooth_record_id)` (non-deleted, `performed_at desc`, with `procedure { id, name, status, performed_at, encounter { id, encounter_number }, provider }`)
- [X] T037 [US3] Implement in `dental.service.ts` and register in `dental.hooks.ts`: `beforeProcedureSave` — validate `tooth_surface` ⊆ `surfacesFor(tooth_number)`; if the encounter's patient is not `active` and `dental.resolves_condition_ids` is non-empty → 409 `errors.patient_inactive` (spec Edge Cases — the tooth-procedure sync itself still runs for inactive patients); if `dental.resolves_condition_ids` present, require `dental_chart:write` via `permissionService.effectivePermissions` (403) and check every id is a non-`treated` condition on that tooth of the encounter's patient (400 field error); `onProcedureSaved` — reconcile per R6 (surfaces passed through `dedupeSurfaces`, ensure chart → ensure tooth record → upsert row with surfaces/material/shade/notes/performed_at, or soft-remove when `tooth_number` is null), resolve listed conditions, `touchChart`, and `auditService.record` for each side effect (`tooth_procedure` create/update, `tooth_condition` update); `ensureChart` is called with `source: 'hook'`
- [X] T038 [US3] Expose `dental` on procedures: include `tooth_procedure: { where: { deleted_at: null } }` in the procedure includes of `server/src/modules/encounter/encounter.repository.ts` (`DETAIL_INCLUDE`, `createProcedure`, `updateProcedure`, `findProceduresByEncounter`) and map it in `serializeProcedure` (`encounter.service.ts`) to `dental: { tooth_procedure_id, material, shade, notes } | null`; append `validateProcedureDental` to the procedure routes in `encounter.routes.ts`
- [X] T039 [US3] Implement `GET /teeth/:id/procedures` in `dental.{service,controller,routes}.ts` and render the history `Table` in `client/src/components/dental/ToothPanel.tsx` (date, name, status `Badge` — cancelled muted, encounter number, provider, surfaces, material, shade)
- [X] T040 [US3] Extend `client/src/components/encounters/ProcedureDialog.tsx`: when a tooth number is set, show `material` and `shade` `Input`s and — if `can('dental_chart','write')` — a *Resolves conditions* `Checkbox` list of that tooth's `active`/`monitoring` conditions (loaded through `getChart` + `listTeeth`, no request when the patient has no chart); send them as `dental`; prefill from `procedure.dental` on edit
- [X] T041 [P] [US3] Extend `client/src/test/pages/Encounter.test.tsx` (or a new `client/src/test/components/encounters/ProcedureDialog.test.tsx`): picking tooth 14 reveals material/shade and lists the tooth's active caries; submitting posts `dental.resolves_condition_ids`; the list is hidden for a user without `dental_chart:write`

---

## Phase 6: User Story 4 — chart settings and numbering display (P3)

**Goal**: edit chart notes/type, switch Universal/FDI labels. **Independent test**: quickstart step 6.

- [X] T042 [P] [US4] Add to `server/tests/dental/chart.test.ts`: `PUT /dental-charts/:id { notes }` → 200 + audit diff; child → adult adds teeth 1–32 and keeps all 20 deciduous records with their conditions/procedures; adult → child adds the deciduous set; invalid `chart_type` → 400; assistant → 403
- [X] T043 [US4] Implement `PUT /dental-charts/:id` in `dental.{service,controller,routes}.ts`: notes/chart_type update, `addMissingTeeth` for the new dentition, never removing records
- [X] T044 [P] [US4] Create `client/src/components/dental/ChartSettingsDialog.tsx` (`Modal`: chart type `Select`, notes `Textarea`) and open it from `DentalChartSection.tsx` for writers
- [X] T045 [US4] Add the Universal/FDI `Toggle` to `DentalChartSection.tsx`, persisted as `localStorage['dental.labelMode']` with every read/write in `try/catch` (default `universal`); extend `Odontogram.test.tsx` — toggle relabels tooth 1 as 18 and restores the choice on remount

---

## Phase 7: Polish & cross-cutting

- [X] T046 Run `npm run prisma:deploy`, `npm test`, `npm run lint`, `npm run build` in `server/` and `npm test`, `npm run lint`, `npm run build` in `client/` — all green, guard tests (`architecture`, `naming`, `design-system`, `tokens`, `locales`, RBAC matrix) included
- [X] T047 Walk `specs/010-dental-chart/quickstart.md` steps 1–9 and record the outcome in `docs/status-report.md` (verified section, manual checklist row for the owner, limitations — treatment plans 011, X-ray tagging 012, per-tooth invoicing 013 — and the feature log entry noting the tightened tooth-number range)
- [X] T048 Tick `phases.md` lines 58–60; mark 010 done in `specs/README.md`; review the constitution *Known drift* list (no new drift); refresh `CLAUDE.md` (dental module, `shared/{teeth,clinical-hooks}.ts`, `components/dental/`, `api/dental.ts`, `tests/dental/`, 4 new tables/5 enums, plan pointer → `specs/010-dental-chart/plan.md`)
- [X] T049 Commit (Conventional Commits, small commits per layer), merge `010-dental-chart` into `master` with `git merge --no-ff`, push both branches (CLAUDE.md finishing rule)

---

## Dependencies

- **T001 first** (roadmap). **Phase 1 → Phase 2 → Phases 3–6.** T002 → T003 block everything server-side; T004 blocks T005, T013, T014; T008 blocks T023.
- **Phase 2**: T009 → T010; T011 → T012 → T013; T014, T015, T017 parallel; T016 after T013/T014.
- **US1 (T018–T026)** is the MVP. **US2 (T027–T034)** needs US1's chart + teeth endpoints and `DentalChartSection`. **US3 (T035–T041)** needs US1 (`ensureChart`) and US2's `ToothPanel` for the history table (T039) and conditions for resolve (T037). **US4 (T042–T045)** needs US1 only.
- **Polish (T046–T049)** last; T049 strictly after T046–T048.

## Parallel opportunities

- Phase 1: T004, T006, T007, T008 together (separate files); T005 after T004.
- Phase 2: T011, T014, T015, T017 together; T009 alongside them.
- US1: tests T018, T019, T020 together; T023 (client) in parallel with T021/T022 (server).
- US2: T027/T028 together; T030/T031 together while T029 is built.
- US3: T035 first; T036 → T037 → T038 sequential (shared files); T040 in parallel with T039's server half.
- US4 can run in parallel with US3 (different files except `DentalChartSection.tsx` — sequence T045 after T032).

## Implementation strategy

1. **MVP** = Phases 1–3 (T001–T026): every patient gets a chart on their first visit and the odontogram renders in the profile, with RBAC and audit in place.
2. **+US2** (T027–T034): charting findings — the clinically usable increment.
3. **+US3** (T035–T041): procedures flow onto teeth; closes the §10 rule 4/5 loop with 009.
4. **+US4** (T042–T045): settings and FDI display.
5. Polish, docs, merge (T046–T049).
