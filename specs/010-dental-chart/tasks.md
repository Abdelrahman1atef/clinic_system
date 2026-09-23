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

---

# Amendment — 2026-09-23: tooth-drawing surface picker (FR-024) and condition edit (FR-025)

**Input**: spec § Clarifications (session 2026-09-23), FR-024, FR-025, US2 scenarios 2 and 9; plan
§ Amendment; research R13–R18; [contracts/surface-picker.md](./contracts/surface-picker.md);
quickstart steps 10–12. **Client only** — no server, schema or API change (data-model § Amendment:
"empty list = whole tooth" unchanged; `condition`, `encounter_id`, `tooth_record_id` stay immutable).
**Tests**: required (constitution IX).

## Phase A1: Setup

- [X] T050 [P] Add locale keys to `client/public/locales/{en,ar}/translation.json` in lockstep: `dental.surface_picker.whole_tooth` ("Whole tooth" / "السن كاملة"), `dental.surface_picker.hint` ("Click the tooth to pick the affected surfaces" / "انقر على السن لاختيار الأسطح المصابة"), `dental.surface_picker.selected` ("Selected: {{surfaces}}" / "المحدد: {{surfaces}}"), `dental.surface_picker.existing` ("Tinted areas are already charted" / "المناطق الملوّنة مسجلة مسبقًا"), `dental.condition_dialog.edit_title` ("Edit condition" / "تعديل الحالة"); reuse `dental.surface.*` for full names and `common.edit` for the row action

## Phase A2: Foundational (blocks both stories)

- [X] T051 Extract the shared geometry from `client/src/components/dental/Odontogram.tsx` into `client/src/components/dental/geometry.ts` (R14): `Severity`, `severityForSurface`, `toothSeverity`, `placementOf` (quadrant 1–4 and slot 1–8 from the FDI code, deciduous 5–8 → 1–4), `zonesFor(crown)` with the `CROWN_BY_SLOT`/`ZONES` maps, and a new `crownForToothNumber(n)` returning `{ crown, quadrant, mirrored: quadrant === 2 || quadrant === 3 }` via `TEETH`; `Odontogram.tsx` imports them — no visual change (`Odontogram.test.tsx` must stay green)
- [X] T052 Create `client/src/components/dental/SurfacePicker.tsx` per the contract: props `toothNumber`, `value`, `onChange`, `conditions?`, `excludeConditionId?`, `label?`, `error?`; SVG (`dir="ltr"`, about 200 px wide) drawing the crown from `crownForToothNumber` inside `scale(mirrored ? -1 : 1, 1) rotate(θ) translate(-cx, -cy)` with θ = −90° − atan2(outward.y, outward.x) so B points up and M faces the midline (right for Q1/Q4, left for Q2/Q3); base crown `fill-surface stroke-text-faint`, shade and highlight lines as on the chart; one zone per `surfacesFor(toothNumber)` from `zonesFor`, clipped to the outline (clip id from `useId`), each `role="button" tabIndex={0} aria-pressed aria-label={t('dental.surface.X')} data-surface="X"` with a `<title>` and click/Enter/Space toggle, hover `fill-primary-soft`, selected `fill-primary` at about 0.55 opacity; a tint beneath for zones covered by open conditions other than `excludeConditionId` (`data-existing="active"` → `fill-danger`, `"monitoring"` → `fill-warning`, about 0.25 opacity; a condition with no surfaces tints every zone; treated never); when `value` is empty highlight the whole crown; upright letters drawn outside the transformed group — B top, L bottom, M/D on the sides by `mirrored`, O/I centre — with `data-letter` and `data-side` (`top|bottom|left|right|centre`); a kit `Button` (`variant="secondary" size="sm" aria-pressed={value.length === 0}`) *Whole tooth* that emits `[]` and is inert when already pressed; a summary line (`dental.surface_picker.selected` with translated names, or the whole-tooth label), the hint, and the `existing` note when a tint is shown; emit values in canonical order M, O, D, B, L, I
- [X] T053 [P] `client/src/test/components/dental/SurfacePicker.test.tsx`: tooth 8 offers M, D, B, L, I and no O; tooth 14 offers O and no I; clicking M then O emits `["M"]` then `["M","O"]` (controlled re-render) and clicking M again removes it; Enter on a focused zone toggles; *Whole tooth* is pressed for `[]` and clicking it on a selection emits `[]`; the M letter's `data-side` is `right` for teeth 3 (Q1) and 30 (Q4) and `left` for teeth 14 (Q2) and 19 (Q3); an active caries on M, O tints exactly those zones `data-existing="active"`, a monitoring whole-tooth condition tints every zone, a treated one tints nothing, and `excludeConditionId` removes its tint; deciduous tooth 55 renders; the SVG keeps `dir="ltr"` in Arabic

**Checkpoint**: picker works in isolation; odontogram unchanged.

## Phase A3: User Story 2 — pick surfaces on the tooth; edit a condition (FR-024, FR-025) 🎯

**Goal**: *Add condition* uses the picker; each condition row gets *Edit* (writers). **Independent test**: quickstart steps 10 and 12.

- [X] T054 [US2] In `client/src/components/dental/ConditionDialog.tsx` replace the surface `Checkbox` group with `SurfacePicker`; change props to `tooth: dentalApi.Tooth` (drop `toothId`/`validSurfaces`) plus optional `condition?: dentalApi.ToothCondition`; pass `tooth.conditions` for the tint; update the call site in `client/src/components/dental/DentalChartSection.tsx`
- [X] T055 [US2] Add edit mode to `ConditionDialog.tsx` (FR-025, R18): when `condition` is set use title `dental.condition_dialog.edit_title`, prefill severity, description and surfaces, show the condition type as a disabled `Select`, pass `excludeConditionId={condition.id}`, and submit `dentalApi.updateCondition(condition.id, { surfaces, severity, description })` — never `condition`, `encounter_id` or `status`; add mode unchanged (`addCondition`, with `encounter_id` when given)
- [X] T056 [US2] In `client/src/components/dental/ToothPanel.tsx` add an actions column with a kit `Button` (`variant="ghost" size="sm"`, label `common.edit`) per condition row, rendered only when `canWrite`, calling a new `onEditCondition(condition)` prop; in `DentalChartSection.tsx` replace `conditionDialogOpen` with `{ open, condition: ToothCondition | null }`, open add (`null`) and edit modes, toast `dental.tooth_panel.condition_added` / `condition_updated`, reload teeth after save
- [X] T057 [P] [US2] `client/src/test/components/dental/ConditionDialog.test.tsx` (mock `api/dental`): add mode — clicking zones M and O on tooth 14 and saving posts `{ condition, severity, surfaces: ["M","O"] }` (with `encounter_id` when given); with nothing picked it posts `surfaces: []`; edit mode — prefilled, type select disabled, changing surfaces to D and severity to severe calls `updateCondition(id, { surfaces: ["D"], severity: "severe", description })` and not `addCondition`; extend `client/src/test/pages/PatientProfile.test.tsx`: with a chart and a selected tooth that has a condition, *Edit* is shown to a writer and absent for a reader

## Phase A4: User Story 3 — procedure surfaces on the tooth (FR-024)

**Goal**: the procedure form picks `tooth_surface` on the drawing. **Independent test**: quickstart step 11.

- [X] T058 [US3] In `client/src/components/encounters/ProcedureDialog.tsx` replace the six surface checkboxes with `SurfacePicker` (`toothNumber`, `value={draft.tooth_surface}`, `conditions` of the loaded tooth) rendered only when `isValidToothNumber(n)` (from `components/dental/teeth.ts`); when the tooth number changes keep only surfaces in `surfacesFor(newTooth)`, when it is cleared or invalid set `tooth_surface` to `[]`; submit unchanged (`tooth_surface`)
- [X] T059 [P] [US3] Extend `client/src/test/pages/Encounter.test.tsx`: no surface picker before a tooth number; typing 14 shows zones including O; picking M then O and saving posts `tooth_surface: ["M","O"]`; switching the tooth from 8 (with I picked) to 14 drops I

## Phase A5: Polish

- [X] T060 Run `npm test`, `npm run lint`, `npm run build` in `client/` (all green, incl. `tokens`, `design-system`, `architecture`, `locales` guards); server untouched — run `npx jest tests/dental` as a regression smoke
- [X] T061 Walk quickstart steps 10–12 in the browser (EN and AR) and record the outcome in `docs/status-report.md` (Dental chart UI row, client test count, feature-log line "010 amendment: surface picker & condition edit"); update the Status line in `spec.md` (FR-024/FR-025 implemented)
- [X] T062 Commit (Conventional Commits), merge `010-dental-chart` into `master` with `git merge --no-ff`, push both branches

## Dependencies (amendment)

- T050 and T051 first (parallel); T052 needs T051; T053 needs T052.
- US2 (T054–T057) and US3 (T058–T059) both need T052 and are independent of each other; T055 needs T054; T056 needs T055's `condition` prop.
- Polish (T060–T062) last; T062 strictly after T060–T061.

## Parallel opportunities (amendment)

- T050 ∥ T051; T053 ∥ T054 once T052 lands; T057 ∥ T058; T059 ∥ T056.

## Implementation strategy (amendment)

1. **MVP**: T050–T054 — *Add condition* picks surfaces on the tooth drawing.
2. **+Edit** (T055–T057) and **+Procedure form** (T058–T059), in either order.
3. Polish, walk-through, merge (T060–T062).

---

# Amendment A — chart quick wins (FR-026–FR-031, User Stories 4-ext, 5, 6; MVP spec v1.2)

**Input**: plan.md § Amendment A, research R19–R25, data-model.md § Amendment A,
[contracts/endpoints.md](./contracts/endpoints.md) § Amendment A,
[contracts/odontogram-selection.md](./contracts/odontogram-selection.md), quickstart steps 13–18.
**Tests**: required (constitution IX).

## Phase Q1: Setup

- [X] T063 In `phases.md` add a sub-note under Phase 3 "Dental Chart UI (Odontogram)" / "Tooth conditions & procedures": "010 amendment A (Palmer, summary, multi-select + bulk conditions, v1.2 condition types) — in progress", following the file's existing note style (constitution II)
- [X] T064 In `server/prisma/schema.prisma` append to `enum ToothConditionType` the values `pulpitis`, `pulp_necrosis`, `periapical_lesion`, `root_caries`, `attrition`, `abrasion`, `abfraction`, `calculus`, `discoloration`, `resorption`, `retained_root` (after `other`, order as listed); run `cd server; npm run prisma:migrate -- --name tooth_condition_types` (never `db push`) and check `server/prisma/migrations/<ts>_tooth_condition_types/migration.sql` holds exactly 11 `ALTER TYPE "ToothConditionType" ADD VALUE` statements and nothing else
- [X] T065 [P] Server locales `server/src/config/locales/{en,ar}/translation.json` in lockstep: `messages.conditions_added` ("Conditions added" / Arabic), `fields.tooth_ids`
- [X] T066 [P] Client locales `client/public/locales/{en,ar}/translation.json` in lockstep (R19–R24): `dental.label_mode.palmer` (the existing `dental.toggle_label_mode` labels the Select); `dental.condition_type.<pulpitis|pulp_necrosis|periapical_lesion|root_caries|attrition|abrasion|abfraction|calculus|discoloration|resorption|retained_root>`; `dental.summary.{title,present,missing,implant,impacted_unerupted,teeth_with_open,open_by_type,no_open,type_count}`; `dental.filters.{label,upper,lower,ur,ul,ll,lr,anterior,posterior,clear}`; `dental.selection.{title,count,add_condition,clear,hint}`; `dental.condition_dialog.{bulk_title,bulk_whole_tooth}`; `dental.tooth_panel.conditions_added`

## Phase Q2: Foundational (blocks US4-ext, US5, US6)

- [X] T067 [P] `client/src/api/dental.ts`: extend `ToothConditionType` with the 11 v1.2 values; add `BulkConditionInput { tooth_ids: string[]; condition: ToothConditionType; severity: Severity; description?: string | null; encounter_id?: string | null }` and `addConditionsBulk(chartId, body)` → `POST /dental-charts/:chartId/conditions/bulk`, returning `{ items: ToothCondition[] }` through `api/client.ts` (no axios import)
- [X] T068 [P] `client/src/components/dental/teeth.ts` (R19): export `type LabelMode = 'universal' | 'fdi' | 'palmer'` (move it out of `Odontogram.tsx`, re-export there for compatibility), `toothLabel(tooth: { universal_label: string; fdi: number }, mode)` — universal → `universal_label`, fdi → `String(fdi)`, palmer → quadrant `q = Math.floor(fdi / 10)`, position `p = fdi % 10`, deciduous (`q ≥ 5`) folds `q - 4` and `p` → `'ABCDE'[p - 1]`; q1 `${p}┘`, q2 `└${p}`, q3 `┌${p}`, q4 `${p}┐`; and `CONDITION_TYPE_ORDER` (R23: caries, root_caries, fracture, attrition, abrasion, abfraction, erosion, discoloration, calculus, pulpitis, pulp_necrosis, periapical_lesion, abscess, periodontitis, resorption, retained_root, other)
- [X] T069 [P] `client/src/components/dental/geometry.ts` (R21): `type RegionFilter = 'upper' | 'lower' | 'ur' | 'ul' | 'll' | 'lr' | 'anterior' | 'posterior'`, `inRegion(fdi, filter)` (quadrant 1 UR, 2 UL, 3 LL, 4 LR with deciduous 5–8 folded; anterior = position ≤ 3, posterior = position ≥ 4) and `selectRegion(teeth, filters: ReadonlySet<RegionFilter>)` → ids of teeth with `status !== 'missing'` matching **every** filter (empty set → `[]`)
- [X] T070 [P] Create `client/src/components/dental/summary.ts` (R20): `summarizeChart(teeth)` → `{ present, missing, implant, impacted_unerupted, teeth_with_open, by_type: { condition, teeth }[] }`; open = `active | monitoring`; a tooth counts once per type; `by_type` sorted by `teeth` desc then `CONDITION_TYPE_ORDER`
- [X] T071 [P] `client/src/test/components/dental/labels.test.ts`: `toothLabel` for all 52 teeth of `TEETH` in each mode (Palmer spot checks 3 → `6┘`, 14 → `└6`, 19 → `┌6`, 30 → `6┐`, 8 → `1┘`, 9 → `└1`, 51 → `A┘`, 65 → `└E`, 75 → `┌E`, 85 → `E┐`; all 52 Palmer labels distinct); `inRegion`/`selectRegion` (upper+anterior on an adult chart = Universal 6–11; lower+anterior = 22–27; missing teeth excluded; deciduous 53/63 anterior, 54/64 posterior); `client/src/test/components/dental/summary.test.ts` for `summarizeChart` (the spec US6 example: present 29 / missing 2 / implant 1 / open 3 / caries 3; treated not counted; two caries on one tooth count once)

**Checkpoint**: helpers green; nothing visible changed yet.

## Phase Q3: User Story 5 — one finding on several teeth (P2) 🎯 FR-028–FR-030

**Goal**: multi-select + region filters + bulk add. **Independent test**: quickstart steps 15–17.

- [X] T072 [US5] `server/src/modules/dental/dental.validator.ts`: `validateBulkConditions` = `uuidParam('id')`, `body('tooth_ids')` required array with **1–52** entries, each a uuid (`validation.invalid_value` / `validation.invalid_uuid` on field `tooth_ids`), `enumIn('condition', TOOTH_CONDITION_TYPES, false)`, `enumIn('severity', TOOTH_CONDITION_SEVERITIES, false)`, `optionalString('description', 2000)`, `uuidBody('encounter_id', true)`; add `CONDITION_BULK_FIELDS = ['tooth_ids','condition','severity','description','encounter_id']` to `dental.constants.ts`
- [X] T073 [US5] `server/src/modules/dental/dental.repository.ts`: `findChartWithPatient(id, organization_id)` (chart + `patient { id, status }`, org-scoped like `findChartById`), `findTeethInChart(ids, dental_chart_id)` (`select id, tooth_number`), `createConditionsBulk(rows)` = `prisma.$transaction((tx) => tx.toothCondition.createManyAndReturn({ data: rows }))`
- [X] T074 [US5] `server/src/modules/dental/dental.service.ts`: `addConditionsBulk(chartId, body, actor, meta: { ip_address, user_agent })` per R22 — 404 `errors.dental_chart_not_found`; `assertPatientWritable`; de-duplicate `tooth_ids`; any id not in this chart → 404 `errors.tooth_not_found` (nothing written); encounter link exactly like `addCondition` (400 `errors.encounter_not_linkable`); `createConditionsBulk` with `surfaces: []`, `description ?? null`; `touchChart` once; then one `auditService.record({ action: 'create', entity_type: 'tooth_condition', entity_id, description: 'bulk:<chartId>', ip_address, user_agent })` per created row; return the rows ordered like the chart (by their tooth's display order)
- [X] T075 [US5] `dental.controller.ts` `addConditionsBulk` (passes the client IP — first `x-forwarded-for` entry or `req.ip` — and `user-agent`, responds `createdResponse(res, { items }, 'messages.conditions_added')`) and `dental.routes.ts` `router.post('/:id/conditions/bulk', requirePermission('dental_chart','write'), validateBulkConditions, validateRequest, c.addConditionsBulk)` on `dentalChartRoutes`
- [X] T076 [P] [US5] `server/tests/dental/conditions-bulk.test.ts` (same harness as `conditions.test.ts`): 3 teeth + in-progress encounter → 201, three active whole-tooth conditions linked to the encounter, chart `last_updated_at` moved; duplicate ids collapse to one condition; `[]` and 53 ids → 400 field `tooth_ids`; a tooth id from another patient's chart → 404 and **zero** new conditions on either chart (SC-009); another org's chart → 404; completed / other-patient encounter → 400 `errors.encounter_not_linkable`; inactive patient → 409; audit: exactly N `create tooth_condition` rows (wait for the queue as other audit tests do); `resolveRoute('POST', '/api/v1/dental-charts/<uuid>/conditions/bulk')` is `null`
- [X] T077 [P] [US5] `server/tests/rbac/matrix.test.ts`: add a row for `POST /api/v1/dental-charts/:dentalChartId/conditions/bulk` with permission `dental_chart:write` and body `{ tooth_ids: [toothId], condition: 'calculus', severity: 'mild' }` (adapt to the file's row/body signature)
- [X] T078 [US5] `client/src/components/dental/Odontogram.tsx` (R21): props `selectedToothIds: string[]` and `onSelect(tooth, additive: boolean)` replacing `selectedToothId`; `additive = e.ctrlKey || e.metaKey` on click and on Enter/Space keydown; every tooth whose id is in `selectedToothIds` gets the selected outline, `aria-pressed="true"` and the primary label colour
- [X] T079 [US5] Create `client/src/components/dental/SelectionCard.tsx` (R24): kit `Card` titled `dental.selection.title` with `dental.selection.count`, one `Badge` per selected tooth labelled with `toothLabel(tooth, labelMode)` wrapped `dir="ltr"`, *Add condition to selected* (`Button`, only when `canWrite`) and *Clear selection* (`Button variant="ghost"`)
- [X] T080 [US5] `client/src/components/dental/ConditionDialog.tsx`: optional `bulk?: { chartId: string; teeth: Tooth[] }` — title `dental.condition_dialog.bulk_title` with the count, the `SurfacePicker` replaced by the `bulk_whole_tooth` note, submit `dentalApi.addConditionsBulk(bulk.chartId, { tooth_ids, condition, severity, description, encounter_id })`; `tooth` becomes optional when `bulk` is set; field errors via `useFieldErrors`
- [X] T081 [US5] `client/src/components/dental/DentalChartSection.tsx`: replace `selectedToothId` with `selectedIds: string[]` and `filters: Set<RegionFilter>`; plain select → `[id]` + clear filters; additive → toggle + clear filters; a `FilterBar` of kit `Button` chips (`aria-pressed`, `variant` primary when on) for the 8 regions + *Clear*, recomputing `selectRegion(teeth, filters)`; 1 selected → `ToothPanel`, ≥ 2 → `SelectionCard`; bulk dialog wiring (toast `dental.tooth_panel.conditions_added`, reload, clear selection); clear selection and filters inside `load()`
- [X] T082 [P] [US5] Tests: `client/src/test/components/dental/Odontogram.test.tsx` — ctrl-click and ctrl+Enter call `onSelect(tooth, true)`, plain click `false`, several `aria-pressed="true"`; `ConditionDialog.test.tsx` — bulk mode posts `{ tooth_ids, condition: 'calculus', severity: 'mild' }` via `addConditionsBulk` and shows no surface picker; new `client/src/test/components/dental/DentalChartSection.test.tsx` (mock `api/dental`, `usePermissions`) — *Lower* + *Anterior* selects 6 teeth and shows the selection card; a missing tooth is skipped; *Clear* empties; reader sees no add action

## Phase Q4: User Story 6 — whole-mouth summary (P3) FR-027

**Goal**: counts at a glance. **Independent test**: quickstart step 14.

- [X] T083 [US6] Create `client/src/components/dental/DentalSummary.tsx` (kit `DetailCard` + `DetailRow` rows present / missing / implants / impacted-unerupted / teeth with open findings, then `Badge` chips `dental.summary.type_count` with `t('dental.condition_type.X')` or `dental.summary.no_open`) from `summarizeChart(teeth)`; render it in `DentalChartSection.tsx` between the odontogram and the panel/card
- [X] T084 [P] [US6] `DentalChartSection.test.tsx`: summary shows the counts for a seeded teeth list and updates after the teeth reload with a treated condition

## Phase Q5: User Story 4 (extended) — Palmer label mode (P3) FR-026

**Goal**: third label mode. **Independent test**: quickstart step 13.

- [X] T085 [US4] Use `toothLabel` in `Odontogram.tsx` (visible label + tooltip/aria), `ToothPanel.tsx` (title, new `labelMode` prop) and `SelectionCard.tsx`; in `DentalChartSection.tsx` `readLabelMode` accepts `universal|fdi|palmer` (else universal) and a kit `Select` (`dental.toggle_label_mode`, three options) replaces the two-state `Toggle`
- [X] T086 [P] [US4] Tests: `Odontogram.test.tsx` Palmer mode renders `6┘` for tooth 3 and `└6` for tooth 14 and keeps `dir="ltr"` in Arabic; `DentalChartSection.test.tsx` choosing Palmer writes `localStorage['dental.labelMode'] = 'palmer'` and a stored `palmer` is read back

## Phase Q6: User Story 2 (extended) — v1.2 condition types FR-031

- [X] T087 [US2] `ConditionDialog.tsx` builds the type `Select` options from `CONDITION_TYPE_ORDER` (17 types, `dental.condition_type.*`); `server/tests/dental/conditions.test.ts` adds a case that `calculus` and `retained_root` are accepted and an unknown type is still 400; `ConditionDialog.test.tsx` asserts 17 options in the add mode

## Phase Q7: Polish

- [X] T088 Run in `server/`: `npm test`, `npm run lint`, `npm run build`; in `client/`: `npm test`, `npm run lint`, `npm run build` — all green (incl. `tokens`, `design-system`, `architecture`, `locales`, §20 matrix)
- [X] T089 Walk quickstart steps 13–18 in the browser (EN and AR); record outcomes and new test totals in `docs/status-report.md` (feature log "010 amendment A: chart quick wins", owner checklist for steps 13–18); mark the Amendment A note in `phases.md` done; update the Status line in `spec.md` (FR-026–FR-031 implemented)
- [X] T090 Commit (Conventional Commits, server and client separately), merge `010-dental-chart` into `master` with `git merge --no-ff`, push both branches

## Dependencies (Amendment A)

- T063–T066 first (T065 ∥ T066; T064 before any server test). T067–T071 (all parallel) before any story.
- US5: T072 → T073 → T074 → T075; T076 ∥ T077 after T075; T078 → T081; T079, T080 before T081; T082 after T081.
- US6: T083 after T070 (and T081 for placement); T084 after T083.
- US4-ext: T085 after T068 and T081; T086 after T085. US2-ext: T087 after T067/T068.
- Polish T088–T090 last; T090 strictly after T088–T089.

## Parallel opportunities (Amendment A)

- T065 ∥ T066; T067 ∥ T068 ∥ T069 ∥ T070 ∥ T071; server US5 (T072–T077) ∥ client US5 (T078–T080); T076 ∥ T077; T084 ∥ T086 ∥ T087.

## Implementation strategy (Amendment A)

1. **MVP**: Q1–Q3 — multi-select, filters and the bulk add (the biggest time saver, SC-008).
2. **+Summary** (Q4) and **+Palmer** (Q5) and **+types** (Q6), in any order.
3. Polish, walk-through, merge (Q7).

---

# Amendment B — procedure kinds drawn on the chart (FR-032–FR-040, User Stories 7–9; MVP spec v1.2)

**Input**: plan.md § Amendment B, research R26–R35, data-model.md § Amendment B,
[contracts/endpoints.md](./contracts/endpoints.md) § Amendment B,
[contracts/odontogram-work.md](./contracts/odontogram-work.md), quickstart steps 19–25.
**Tests**: required (constitution IX).

## Phase K1: Setup

- [X] T091 In `phases.md` change the open sub-note "010 amendment B — procedure kinds drawn on the odontogram, extraction/implant status rules (next)" to end with "— in progress (FR-032–FR-040)" (constitution II)
- [X] T092 `server/prisma/schema.prisma` (R26): add `enum DentalProcedureKind { filling sealant crown veneer inlay_onlay root_canal post_core extraction implant bridge_abutment bridge_pontic scaling other }` (exactly this order) next to the other §10 enums; `ToothProcedure.kind DentalProcedureKind @default(other)` (NOT NULL DEFAULT `'other'`); `Service.dental_kind DentalProcedureKind?` (nullable). Run `cd server; npm run prisma:migrate -- --name dental_procedure_kinds --create-only` (never `db push`); confirm the generated `migration.sql` holds only `CREATE TYPE "DentalProcedureKind"` and the two `ADD COLUMN`s, then append the R30 data steps: (1) `UPDATE "services" SET "dental_kind" = CASE "name" WHEN 'Dental cleaning (scaling)' THEN 'scaling' WHEN 'Composite filling' THEN 'filling' WHEN 'Root canal treatment (anterior)' THEN 'root_canal' WHEN 'Root canal treatment (molar)' THEN 'root_canal' WHEN 'Tooth extraction (simple)' THEN 'extraction' WHEN 'Surgical extraction' THEN 'extraction' END::"DentalProcedureKind" WHERE "dental_kind" IS NULL AND "name" IN ('Dental cleaning (scaling)', 'Composite filling', 'Root canal treatment (anterior)', 'Root canal treatment (molar)', 'Tooth extraction (simple)', 'Surgical extraction')`; (2) `UPDATE "tooth_procedures" tp SET "kind" = s."dental_kind" FROM "procedures" p JOIN "services" s ON s."id" = p."service_id" WHERE tp."procedure_id" = p."id" AND s."dental_kind" IS NOT NULL AND tp."kind" = 'other'` — no statement touches `tooth_records`. Note dev row counts of `services`/`tooth_procedures`, apply with `npm run prisma:migrate`, re-check counts unchanged, and `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url postgresql://postgres:mysecretpassword@localhost:5433/clinic_system_shadow` → no difference
- [X] T093 [P] Server locales `server/src/config/locales/{en,ar}/translation.json` in lockstep: `fields.kind` ("Procedure kind" / «نوع الإجراء»)
- [X] T094 [P] Client locales `client/public/locales/{en,ar}/translation.json` in lockstep: `dental.procedure_kind.<filling|sealant|crown|veneer|inlay_onlay|root_canal|post_core|extraction|implant|bridge_abutment|bridge_pontic|scaling|other>` (en: Filling, Sealant, Crown, Veneer, Inlay / onlay, Root canal, Post & core, Extraction, Implant, Bridge abutment, Bridge pontic, Scaling, Other; ar: حشوة، سادّ الشقوق، تاج، قشرة تجميلية، حشوة مصبوبة (إنلاي/أونلاي)، علاج العصب، وتد وقلب، خلع، زرعة، دعامة جسر، سن جسر معلّق، إزالة الجير، أخرى); `dental.procedure_fields.{kind,kind_hint_extraction,kind_hint_implant}` ("Kind of work", "Saving marks the tooth as missing.", "Saving marks the tooth as an implant."); `dental.procedure_columns.kind`; `dental.legend.{restoration,crown,veneer,pulp,pontic,bridge}` (Filling / restoration, Crown, Veneer, Root canal, Pontic, Bridge); `dental.summary.{existing_work,no_work}` ("Existing work", "No recorded work")

## Phase K2: Foundational (blocks US7, US8, US9)

- [X] T095 [P] `server/src/modules/dental/dental.constants.ts`: `DENTAL_PROCEDURE_KINDS = Object.values($Enums.DentalProcedureKind)`, `type DentalProcedureKind = $Enums.DentalProcedureKind`, and `STATUS_BY_KIND: Partial<Record<DentalProcedureKind, ToothStatus>> = { extraction: 'missing', implant: 'implant' }` (§10 rule 8)
- [X] T096 `server/src/shared/clinical-hooks.ts`: `ProcedureContext` gains `service_id: string | null` and `status: string`; `server/src/modules/encounter/encounter.service.ts` passes them in both `runProcedureSaved` calls (`created.service_id/status`, `updated.service_id/status`) and in `existingProcedure` of the update before-hook (`existing.service_id/status`); `serializeProcedure`'s `dental` object adds `kind: tooth_procedure.kind` (type widened accordingly)
- [X] T097 [P] Client types (contracts § Amendment B): `client/src/api/dental.ts` — `export type DentalProcedureKind` (13-value union, enum order), `ToothWorkItem { id: string; kind: DentalProcedureKind; surfaces: string[] }`, `Tooth.procedures: ToothWorkItem[]`, `ToothProcedureItem.kind: DentalProcedureKind`; `client/src/api/services.ts` — `Service.dental_kind: DentalProcedureKind | null`; `client/src/api/encounters.ts` — `Procedure.dental.kind: DentalProcedureKind`, `ProcedureInput.dental.kind?: DentalProcedureKind`. Add `procedures: []` to every `Tooth` literal in `client/src/test/components/dental/fixtures.ts`, `Odontogram.test.tsx`, `ConditionDialog.test.tsx` and `client/src/test/pages/PatientProfile.test.tsx` so `tsc -b` stays green

**Checkpoint**: `cd server; npm run build` and `cd client; npm run build` compile; no behaviour change yet.

## Phase K3: User Story 7 — the doctor records what was done to the tooth (P2) 🎯 FR-032–FR-036

**Goal**: every tooth procedure carries a kind, chosen/pre-filled in the procedure form. **Independent test**: quickstart steps 19–20.

- [X] T098 [US7] Create `server/tests/dental/procedure-kinds.test.ts` (R35, set-up like `tests/dental/procedures.test.ts`): `dental.kind: 'crown'` stored on the tooth row and echoed in `data.dental.kind`; with a service whose `dental_kind = 'filling'` and no `dental.kind` → `filling`; no service, no kind → `other`; `PUT` changing only `notes` keeps the kind; `PUT` with `dental.kind: 'veneer'` replaces it; status-only `PUT { status: 'cancelled' }` keeps `kind`, `material`, `shade`, `notes`; `dental.kind: 'bogus'` → 400 with a field error on `dental.kind` and no procedure written; `GET /dental-charts/:id/teeth` returns `procedures: [{ id, kind, surfaces }]` for live entries only (a cancelled procedure and one whose tooth number was cleared are absent) with `procedure_count === procedures.length`; `GET /teeth/:id/procedures` items carry `kind`; `GET /services` items carry `dental_kind` (`null` when unset)
- [X] T099 [US7] `server/src/modules/dental/dental.validator.ts`: append to `validateProcedureDental` `body('dental.kind').optional({ values: 'null' }).isIn(DENTAL_PROCEDURE_KINDS).withMessage(msg('validation.invalid_value', 'kind'))`
- [X] T100 [US7] `server/src/modules/dental/dental.repository.ts` (R31): `findServiceKind(service_id)` → `prisma.service.findUnique({ where: { id }, select: { dental_kind: true } })`; in `TEETH_LIST_INCLUDE` replace `_count` with `procedures: { where: { deleted_at: null, procedure: { status: { not: 'cancelled' } } }, select: { id: true, kind: true, surfaces: true }, orderBy: { performed_at: 'asc' } }`; `server/src/modules/dental/dental.service.ts` — `serializeTooth` sets `procedure_count: tooth.procedures.length` (keeps `procedures`), `serializeToothProcedure` adds `kind`
- [X] T101 [US7] `server/src/modules/dental/dental.service.ts` `reconcileProcedure` (R27): `kind = dental?.kind ?? existing?.kind ?? (await repo.findServiceKind(procedure.service_id))?.dental_kind ?? 'other'` (query the service only when the first two are absent and `service_id` is set); when `dental` is null/absent and `existing` exists, write `material`, `shade`, `notes` from `existing` instead of null; pass `kind` to `upsertToothProcedure`
- [X] T102 [P] [US7] `server/src/modules/service/service.service.ts`: list items add `dental_kind: s.dental_kind ?? null`
- [X] T103 [P] [US7] `server/scripts/seed.ts` (R29): `DEFAULT_SERVICES` entries gain `dental_kind` (Dental cleaning (scaling) → `scaling`, Composite filling → `filling`, both Root canal treatment → `root_canal`, Tooth extraction (simple) and Surgical extraction → `extraction`, Consultation / Periapical X-ray → none) and four new entries: Porcelain crown (90 min, 1500, `crown`), Bridge unit (90 min, 1400, `bridge_abutment`), Dental implant (120 min, 5000, `implant`), Fissure sealant (15 min, 150, `sealant`); create with the kind; for an existing row found by name, `update` `dental_kind` only when it is null (never overwrite, never duplicate)
- [X] T104 [US7] `client/src/components/encounters/ProcedureDialog.tsx` (R33, contract odontogram-work.md § Procedure dialog): draft `kind` (new → `'other'`, edit → `procedure.dental?.kind ?? 'other'`); `pickService` also sets `kind: service?.dental_kind ?? 'other'`; when `validTooth`, a kit `Select name="kind"` labelled `dental.procedure_fields.kind` with the 13 kinds in enum order (`dental.procedure_kind.*`) next to material/shade, plus a `text-sm text-text-secondary` hint for `extraction` / `implant` (`kind_hint_*`); submit sends `dental: { kind, material, shade, resolves_condition_ids }` whenever `tooth_number` is set (replacing the `hasDental` condition)
- [X] T105 [P] [US7] `client/src/components/dental/ToothPanel.tsx`: procedure-history table gains a *Kind* column (`dental.procedure_columns.kind`, cell `t('dental.procedure_kind.<kind>')`) after the name
- [X] T106 [US7] Client tests: `client/src/test/pages/Encounter.test.tsx` — kind picker absent until a valid tooth is typed; choosing a service with `dental_kind: 'filling'` pre-fills *Filling*, switching to one with `crown` → *Crown*, one with `null` → *Other*; the extraction hint shows for *Extraction*; the submitted body carries `dental.kind`; `client/src/test/components/dental/DentalChartSection.test.tsx` — the tooth panel's history shows the kind column value

**Checkpoint**: kinds are stored, pre-filled, returned and listed; the chart looks unchanged.

## Phase K4: User Story 8 — existing work drawn on the odontogram (P2) FR-036–FR-038

**Goal**: draw work by kind with legend, tooltip and summary counts. **Independent test**: quickstart steps 21–22 and 24.

- [X] T107 [P] [US8] Create `client/src/components/dental/work.ts` (R32): `DENTAL_PROCEDURE_KINDS` (enum order), `DRAWN_KINDS` (filling, sealant, inlay_onlay, crown, veneer, root_canal, post_core, implant, bridge_abutment, bridge_pontic), `workOf(tooth)` → `{ fill: Set<ToothSurface> | 'whole' | null, ring, veneer, pulp, pontic, bridge, generic, kinds }` (fill kinds union their surfaces, any empty-surface fill → `'whole'`; ring ← crown/implant/bridge_abutment/bridge_pontic (MVP §10 "crown ring for … pontic"); pulp ← root_canal/post_core; bridge ← abutment or pontic; missing tooth → everything false/null except `pontic`, `bridge` and the pontic's `ring`; `generic` = has live work but no drawn kind and not missing; `kinds` distinct in enum order) and `bridgeConnectors(teeth)` → `[Tooth, Tooth][]` for anatomically adjacent teeth (same arch, same dentition: upper order q1 8…1 then q2 1…8, lower q4 8…1 then q3 1…8, deciduous positions 1–5 likewise via `placementOf(fdi)`) that both have `bridge`
- [X] T108 [P] [US8] Create `client/src/test/components/dental/work.test.ts`: flags for each of the 13 kinds; surfaces of two fillings union; a whole-tooth filling → `'whole'`; missing tooth with a filling → nothing, with a pontic → `pontic` and `ring`; generic only when no drawn kind; connectors 29–30–31 (2 pairs), 8–9 across the midline, never 16–17 (arches) nor a permanent–deciduous pair, a gap (30 without bridge kind) breaks 29–31
- [X] T109 [US8] `client/src/components/dental/Odontogram.tsx` `Crown` (contract odontogram-work.md § Layers): restoration fill polygons (`ZONES`, clipped by `clipId`, `fill-accent`, opacity 0.55, `data-work="fill"`, `data-surface`) drawn **before** the condition zones (whole → the outline path with `data-work="fill" data-surface="whole"`); after the outline: ring (outline path, `transform` scale 1.14 about `crown.center`, `fill-none stroke-accent`, `data-work="ring"`), veneer arc (quadratic path `pointOn(crown, -0.7r, 0.95r)` → control `pointOn(crown, 0, 1.2r)` → `pointOn(crown, 0.7r, 0.95r)`, `stroke-accent` width 3, `data-work="veneer"`), pulp (circle r 5 at the centre, `fill-surface stroke-accent`, `data-work="pulp"`); pontic → outline filled `fill-accent-soft` + `stroke-accent`, no missing cross, no `opacity-40` (`data-work="pontic"`), plus the ring; the blue `data-marker="procedure"` dot only when `work.generic`; `<title>` appends the translated `work.kinds`
- [X] T110 [US8] `client/src/components/dental/Odontogram.tsx`: after the rings (on top — revised in the walk-through, see R32), draw `bridgeConnectors(teeth)` as `pointer-events-none` `<line>`s over the middle half of the segment between the two crowns' centres in arch coordinates (`mirror(crown.center, quadrant, height)`, through `toInner` for inner-ring teeth), `stroke-accent`, width 6, round caps, `data-connector="<fdiA>-<fdiB>"`; `Legend` adds restoration (`bg-accent`), crown (`rounded-full border-2 border-accent`), veneer, root canal, pontic (`bg-accent-soft border border-accent`) and bridge (`h-1 bg-accent`) entries (`dental.legend.*`), keeping the existing *Procedure recorded* entry
- [X] T111 [P] [US8] `client/src/components/dental/summary.ts` (R34): `ChartSummary.by_kind: { kind, teeth }[]` over `DRAWN_KINDS` via `workOf` (tooth counted once per kind; missing-tooth rule), sorted by `teeth` desc then enum order; `client/src/components/dental/DentalSummary.tsx`: an *Existing work* row (`dental.summary.existing_work`) of `Badge` chips `type_count` with `dental.procedure_kind.*`, or `dental.summary.no_work`
- [X] T112 [US8] Client tests: `Odontogram.test.tsx` — a tooth with filling M+O renders two `[data-work="fill"]` zones, crown → `[data-work="ring"]`, veneer, root canal → `pulp`, pontic on a missing tooth → `pontic` + `ring` and no cross, connectors counted by `[data-connector]` for 29–30–31, the blue marker only for an `other`-only tooth, legend lists the six new entries, tooltip includes the kind names, `dir="ltr"` kept in Arabic; `summary.test.ts` — `by_kind` counts and ordering; `DentalChartSection.test.tsx` — the summary shows *Existing work* chips from seeded `procedures`

**Checkpoint**: MVP of Amendment B — kinds recorded and drawn (US7 + US8).

## Phase K5: User Story 9 — extractions and implants update the tooth status (P3) FR-039

**Goal**: §10 rule 8. **Independent test**: quickstart step 23.

- [X] T113 [US9] Create `server/tests/dental/status-rule.test.ts` (R35): extraction on a present tooth → `missing` and exactly one audit entry `update tooth_record` with `changes.status = { before: 'present', after: 'missing' }` and `description procedure:<id>` (use `waitForAudit` from `tests/setup/audit.ts`); implant on a missing tooth → `implant`; extraction on an already-missing tooth → no tooth audit entry; moving an extraction from tooth 2 to 3 → 3 `missing`, 2 unchanged; `PUT` kind `other` → `extraction` applies; cancelling does not revert; after a manual `PUT /teeth/:id { status: 'present' }`, a notes-only re-save of the extraction leaves it `present`; filling/crown never change status; chart `last_updated_at` moves; inactive-patient edge case — set the patient `inactive` while the encounter is open (009 still accepts the procedure), record an extraction → the entry lands with kind `extraction` and the tooth still becomes `missing`
- [X] T114 [US9] `server/src/modules/dental/dental.service.ts` `reconcileProcedure` (R28): compute `landed = !existing || existing.deleted_at !== null || existing.tooth_record_id !== tooth.id || existing.kind !== kind`; if `landed && procedure.status !== 'cancelled'` and `STATUS_BY_KIND[kind]` differs from `tooth.status`, call `repo.updateTooth(tooth.id, { status })` and `auditService.record({ organization_id, branch_id, user_id, action: 'update', entity_type: 'tooth_record', entity_id: tooth.id, description: 'procedure:<id>', changes: { status: { before, after } } })`; no permission check beyond the procedure write (FR-039)

**Checkpoint**: all three stories done.

## Phase K6: Polish

- [X] T115 Run in `server/`: `npm test`, `npm run lint`, `npm run build`; in `client/`: `npm test`, `npm run lint`, `npm run build` — all green (incl. `tokens`, `design-system`, `architecture`, `locales`, §20 matrix, migrations test); no second server suite running against the same Postgres
- [X] T116 Run `cd server; npm run seed` twice (no duplicate services), restart the API dev server so it loads the regenerated Prisma client, then walk quickstart steps 19–25 in the browser (EN and AR); record outcomes and new test totals in `docs/status-report.md` (feature log "010 amendment B: procedure kinds on the chart", §3 server/client rows, §4 owner checklist M19 for steps 19–25, test totals); tick the Amendment B sub-note in `phases.md`; update the Status line in `specs/010-dental-chart/spec.md` (FR-032–FR-040 implemented and merged, tasks T091–T117); in `CLAUDE.md` update the schema line (enum count, `dental_procedure_kinds` migration) and add `work.ts` to the `components/dental/` list
- [ ] T117 Commit (Conventional Commits — server, client and docs separately), merge `010-dental-chart` into `master` with `git merge --no-ff`, push both branches

## Dependencies (Amendment B)

- K1 first (T093 ∥ T094; T092 before any server test or code). K2: T095 ∥ T097; T096 after T092/T095.
- US7: T098 → T099 → T100 → T101; T102 ∥ T103 after T092; T104 and T105 after T097/T094; T106 after T104/T105.
- US8 (client) needs only T094/T097: T107 ∥ T108 → T109 → T110; T111 after T107; T112 after T109–T111. It can run in parallel with the US7 server work.
- US9: T113 → T114, after T101 (uses the derived kind).
- Polish T115–T117 last; T117 strictly after T115–T116.

## Parallel opportunities (Amendment B)

- T093 ∥ T094; T095 ∥ T097; server US7 (T098–T103) ∥ client US8 (T107–T112); T102 ∥ T103; T104 ∥ T105; T107 ∥ T108 ∥ T111.

## Implementation strategy (Amendment B)

1. **MVP**: K1–K4 — kinds recorded (US7) and drawn (US8); the chart becomes a clinical picture.
2. **+Status rule** (K5, US9).
3. Polish, walk-through, merge (K6).
