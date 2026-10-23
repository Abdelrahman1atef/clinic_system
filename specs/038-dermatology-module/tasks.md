# Tasks: Dermatology module — the second specialty, in beta (038)

**Input**: `specs/038-dermatology-module/` — spec.md (US1–US6), plan.md, research.md (R1–R16), data-model.md,
contracts/derm-api.md, quickstart.md. Tests are part of every story (constitution: tests first-class). Server tests run
on the session's own test database with the chunked runner.

## Phase 1: Setup

- [X] T001 Schema: 14 `Derm*` enums and 6 models in `server/prisma/schema.prisma` exactly as data-model.md (e.g.
  `number` int UNIQUE with `patient_id`; `size_mm` numeric(4,1) "0.1–999.9"; `pos_x`/`pos_y` numeric(4,3) "0–1";
  `cancel_reason` varchar(300); `settings` jsonb; `lesion_ids` uuid[]; `organization_id` default from
  `app.organization_id`), relations on Patient, Encounter, Procedure, Document, User, Organization, ClinicalCatalogItem
- [X] T002 Migration `server/prisma/migrations/20261023120000_dermatology_module/migration.sql`: enums, tables, FKs,
  indexes (incl. the partial follow-up index on `derm_biopsies`), `ENABLE`/`FORCE ROW LEVEL SECURITY` + `tenant_isolation`
  policy per table; DATA STEPS — `derm_chart` read/write/observe permissions + system-role grants per §27.5 (perio
  pattern, `ON CONFLICT DO NOTHING`), `plans.module_keys` += `derm.chart` where missing, `feature_flags` row `derm.chart`
  enabled, `specialties` dermatology → `beta` + `module_keys` + coverage + `specialty_status_changes` row only `WHERE
  slug = 'dermatology' AND status = 'requested'`; drift check clean

## Phase 2: Foundational (blocks every story)

- [X] T003 [P] `server/src/config/modules.ts`: `ModuleSpecialty` += `'dermatology'`, `mod('derm.chart', 'records',
  'dermatology', ['derm_chart'])`; module name keys in `server/src/config/locales/{en,ar}/translation.json`
- [X] T004 [P] `server/src/config/permissions.ts`: rows `derm_chart` read (O,A,D,As), write (O,A,D), observe (O,A,D,As)
- [X] T005 [P] `server/src/shared/specialty-seeders.ts` (registerSpecialtySeeder, runSpecialtySeeders — errors logged per
  seeder, never thrown into the caller) + call sites in `specialty.service` (`setForOrganization`, `assignInitial`) and
  `permission.service` `provisionAllOrganizations`
- [X] T006 [P] `clinical-catalog.service.ts` `seedEntries(org, entries)` (generalises `seedOrganizationIn`; insert-only by
  seed_key) and `service.service.ts` `seedBranchServiceList(branch, org, list)` (insert-only by name per branch)
- [X] T007 [P] `server/src/shared/tenant-tables.ts`: six Derm models in `DELETE`
- [X] T008 Module skeleton `server/src/modules/derm/` — `derm.constants.ts` (BODY_SITES with BAD code, views, side flag;
  thresholds; settings schemas), `derm.repository.ts`, `derm.service.ts`, `derm.validator.ts`, `derm.controller.ts`,
  `derm.routes.ts`; mounted in `server/src/app.ts` (procedure settings router before `procedureRoutes`); audit registry
  entries + model union in `modules/audit/audit.registry.ts`
- [X] T009 Architecture tests: `tests/architecture/modules.test.ts` (22 modules, dermatology modules `['derm.chart']`,
  Enterprise check over every later migration), `auth-matrix.test.ts` CONTRACT routes, `rls.test.ts` /
  `tenant-tables.test.ts` green; `tests/migrations/derm-grants.test.ts` (data step replay: grants, plans, flag, registry
  guard keeps an edited row); client `resources.derm_chart` + `modules.derm.chart` labels (en/ar)

## Phase 3: US1 — Map a patient's skin lesions (P1)

**Goal**: lesions on a body map in the visit and the *Skin* tab. **Test**: three lesions, one resolved, dental clinic
sees nothing.

- [X] T010 [US1] Server: `GET /patients/:patientId/skin`, `POST /patients/:patientId/lesions` (number via
  `nextSequenceTx`), `GET/PATCH/DELETE /derm-lesions/:id` (DM4 deletion rule, status/status_on rule, site move keeps
  number, clinical_concern doctors only, `expected_updated_at` → `overwritten: true` when another save came first), module gate on writes, support sessions refused, audit
- [X] T011 [P] [US1] Server tests `tests/derm/lesions.test.ts` (numbering never reused, validation, deletion rule, status
  dates, two-clinic isolation, dental clinic 403 not_entitled on write / empty read, support session read-only, audit rows)
  and RBAC matrix routes in `tests/rbac/matrix.test.ts`
- [X] T012 [US1] Client: `client/src/api/derm.ts`; `components/derm/{bodySites.ts, bodyMapShapes.ts, BodyMap.tsx}`
  (original SVG front/back drawn in code, light island, `dir="ltr"`, site buttons + keyboard site list, numbered
  markers, status and warning styles), `LesionDialog`, `LesionList`, `SkinTab`; hub tab `skin` in `hubTabs.ts` +
  `PatientHub.tsx`; visit panel `skin` (`EncounterSkinCard`) in `Encounter.tsx`; en/ar strings
- [X] T013 [P] [US1] Client tests `client/src/test/components/derm/{BodyMap,LesionDialog,SkinTab}.test.tsx` (keyboard
  path, markers, RTL not mirrored, gating by `can('derm_chart','read')`, hub tab and visit panel hidden without it)

## Phase 4: US2 — Follow a lesion with photographs (P1)

**Goal**: observations, ABCDE flag, photographs, compare. **Test**: two observations + photographs, compare, flag.

- [X] T014 [US2] Server: `POST /derm-lesions/:id/observations` (DM5 recompute, lesion size update),
  `POST /derm-lesions/:id/photos` (documents `uploadSingle`, consent check DM6 with `verbal_consent`,
  `documentService.upload` category `photo`, link row, self-audited), `DELETE /derm-lesions/:id/photos/:photoId`,
  photo consent routes (list, create, withdraw), lesion detail with observations/photos
- [X] T015 [P] [US2] Server tests `tests/derm/observations.test.ts`, `tests/derm/photos.test.ts` (flag rules incl. size ≥ 6
  and clearing, consent required / verbal / withdrawn, file type and size refusals, photo visible in documents for
  doctor/assistant only, receptionist sees none, assistant observe-only)
- [X] T016 [US2] Client: `ObservationDialog`, `PhotoUploadDialog` (consent prompt with verbal confirmation),
  `LesionPanel` (gallery via documents download, observations), `CompareDialog` (two photographs side by side, dates,
  sizes), `PhotoConsentCard` + `PhotoConsentDialog`, `flags.ts` (client mirror of DM5 for live hint)
- [X] T017 [P] [US2] Client tests for observation, photo upload consent flow, compare, consent card

## Phase 5: US3 — Biopsy and pathology result (P2)

**Goal**: biopsy tracked until the patient is told. **Test**: follow-up row, overdue alert, result, notification.

- [X] T018 [US3] Server: biopsy routes (create, result, notified, cancel — state machine, DM7 lesion effects),
  `derm.follow-up.ts` (follow-up kind `biopsy`, alert `biopsy_overdue`, own scope), `derm.timeline.ts`, `derm.summary.ts`
- [X] T019 [P] [US3] Server tests `tests/derm/biopsies.test.ts` (transitions and refusals, follow-up rows until told,
  overdue at > 14 days with a fixed clock, alert audience, warning flag cleared, excisional + clear → excised, timeline
  and summary entries, catalogue diagnosis from another clinic refused)
- [X] T020 [US3] Client: `BiopsyDialog`, `BiopsyResultDialog` (catalogue Combobox or text), `BiopsyNotifyDialog`; follow-up
  row rendering for `biopsy` in `FollowUps`; bell text `alerts.biopsy_overdue`; hub summary line; timeline labels
- [X] T021 [P] [US3] Client tests for the biopsy dialogs and the follow-up row

## Phase 6: US4 — Procedures, settings and courses (P2)

**Goal**: starter services, settings on procedures, courses on plans. **Test**: 6-session course, session 1 with settings.

- [X] T022 [US4] Server: `derm.seed.ts` (`DERM_CATALOG_SEED` ≈ 80 entries: ICD-10-CM L00–L99 common codes, D22/D23/C43/C44,
  symptoms, signs; `DERM_SERVICES` ≈ 16 with codes `DERM-…` and settings kind) registered with the seeder seam;
  `GET/PUT /procedures/:procedureId/derm-settings` (per-kind schema, lesions of the same patient, cancelled procedure 409)
- [X] T023 [P] [US4] Server tests `tests/derm/seed.test.ts` (seeded once on assignment, never for dental clinics, edits kept,
  boot run idempotent) and `tests/derm/settings.test.ts`; plan course with dermatology services through the existing plan
  routes (no plan rule change)
- [X] T024 [US4] Client: `DermSettingsSection` in `ProcedureDialog` (shown for `derm.chart` + `DERM-` service), settings shown
  in the procedure row and visit summary; lesion panel lists treating procedures
- [X] T025 [P] [US4] Client tests for the settings section

## Phase 7: US5 — Consent and printouts (P2)

- [X] T026 [US5] Client: `reports/SkinSummaryReport.tsx`, `reports/PhotoConsentReport.tsx` on `ReportDocument` (both
  languages, RTL), `ReportMenu` on the Skin tab; report kinds `skin_summary`, `photo_consent` in
  `client/src/api/report-events.ts` and `server/.../clinical-exchange.constants.ts`
- [X] T027 [P] [US5] Tests: report content builders (client), report-events kinds (server)

## Phase 8: US6 — Enable for design partners (P3)

- [X] T028 [US6] `specialty.seed.ts` dermatology row → beta, `modules: ['derm.chart']`, coverage lines (new
  `COVERAGE_KEYS` `skin_map`, `lesion_photos` → `derm.chart`); registry tests updated (`tests/registry/*`); sign-up keeps
  offering only available/partial
- [X] T029 [P] [US6] `landing/src/data/snapshot.fallback.json` dermatology beta row; landing tests; console mirror type
  `admin/src/api/plans.ts` + admin locale module name
- [X] T030 [P] [US6] Server test `tests/derm/enablement.test.ts` (assign via `PUT /platform/tenants/:id/specialties` → module
  in `/auth/status`, seeding; removal → read-only, writes 403)

## Phase 9: Polish

- [X] T031 Docs: CLAUDE.md 038 block, `docs/status-report.md` hand-off + feature log, `docs/todo-later.md` *038* owner items
  (specialty choice, catalogue clinical review, coverage wording, plan packaging, beta → available walk, turnaround
  setting), user stories EN/AR (dermatology doctor and assistant stories), `docs/coworker-setup-guide.md` step, §20 note
- [X] T032 Gate: server (chunked), client / console / kit / landing suites, lint, typecheck, builds (bundle budget), migration
  safety and drift, `rls-check`
- [X] T033 Headless walk (dermatology clinic + dental clinic, quickstart scenarios 1–8, Arabic pass) recorded in quickstart.md,
  with the click counts and timings of SC-001, SC-002 and SC-007
- [X] T034 Commit, `git merge --no-ff` into `master`, push both branches; memory notes

## Dependencies

T001–T002 → T003–T009 → US1 (T010–T013) → US2 (T014–T017) → US3 (T018–T021) → US4 (T022–T025) → US5 (T026–T027) → US6
(T028–T030) → polish. US4's seed (T022) can start after T005–T006; US5 needs US1–US3 data shapes.

## Parallel examples

- After T002: T003, T004, T005, T006, T007 touch different files.
- US1: T011 (server tests) and T013 (client tests) after T010 / T012.
- US6: T029 and T030 in parallel after T028.

## Implementation strategy

MVP = Phases 1–4 (lesions, map, observations, photographs, consent): a design-partner clinic can already document skin
examinations. US3 closes the safety loop; US4–US6 complete the commercial and enablement path. Each phase ends with its
tests green on the session's own test database.
