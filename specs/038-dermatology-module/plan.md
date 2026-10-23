# Implementation Plan: Dermatology module — the second specialty, in beta

**Branch**: `038-dermatology-module` | **Date**: 2026-10-23 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/038-dermatology-module/spec.md`

## Summary

Add the second specialty as a module on the existing core: a `derm.chart` *records* module tied to the `dermatology`
specialty (registry `requested` → `beta`), six own tables (lesions, observations, photo links, biopsies, procedure
settings, photo consents) under forced row-level security, a body map with BAD body sites, ABCDE + manual warning flags,
photographs through the documents service with a three-choice consent, biopsies tracked until the patient is told
(follow-up rows + overdue alerts), procedure settings on ordinary visit procedures, courses on treatment plans, two
bilingual prints, and a specialty-seeder seam that inserts the dermatology catalogue and services once per clinic that
holds the specialty. MVP spec amendment **v1.34** (§27). Dental clinics see nothing new.

## Technical Context

**Language/Version**: TypeScript 5 (Node 24 server; React 19 + Vite client and console; Astro landing)
**Primary Dependencies**: existing only — Express, Prisma, multer (documents), @react-pdf (reports); no new package
**Storage**: PostgreSQL — six new tables + enums in one migration with data steps (permissions/grants, plans, flag,
registry row); documents storage (local / S3) for photographs, unchanged
**Testing**: Jest + Supertest on the session's own test database (chunked runner), Vitest + RTL (client, console,
landing), migration grant replay, headless walk (one dermatology clinic, one dental clinic)
**Target Platform**: API container behind Caddy; clinic app; console; public site snapshot
**Performance Goals**: `GET /patients/:id/skin` < 150 ms p95 for a patient with 100 lesions (one query per table, no N+1);
the body map renders 100 markers without layout shift; the follow-up source adds one indexed query
**Constraints**: no core table gains a dermatology column (FR-027); module imports one-way (core never imports `derm`);
photographs only through `documentService.upload`; every write audited and validated; every string EN/AR; body map is a
light island and `dir="ltr"`; client bundle stays within the 267 KB budget (dermatology screens lazy)
**Scale/Scope**: 1 migration, 1 new server module (`derm`, ~8 files), 1 new seam (`shared/specialty-seeders.ts`), small
changes in modules / permissions / specialty / clinical-catalog / service / follow-up rendering / audit registry /
tenant-tables; client: 1 component folder (~12 components), hub tab, visit panel, procedure settings, 2 reports; console:
mirror type; landing: fallback snapshot row

## Constitution Check

| Principle | Status |
|---|---|
| Spec-driven (spec, clarify, plan, tasks, analyze; MVP spec v1.34 §27 before code) | ✅ |
| Bilingual (every new string EN/AR, prints right-to-left in Arabic, logical utilities) | ✅ |
| Design system (kit components only; body map colours from tokens; light island for the drawing) | ✅ |
| API envelope (`utils/response.ts`; file uploads through the documents middleware) | ✅ |
| Layering (validators on every write; Prisma only in `derm.repository.ts`; documents and catalogue reached through their services) | ✅ |
| Security / RBAC (§20 rows for `derm_chart`; photographs follow documents' grants; support sessions read-only; module gate on writes) | ✅ |
| Audit (registry entries + service-recorded entries for photos, consents, settings; photograph reads stay sensitive reads) | ✅ |
| Tenancy (organisation in every look-up; six tables with forced RLS; two-clinic isolation tests) | ✅ |
| Migrations (one recorded migration, data steps idempotent and guarded, safety check comment where needed) | ✅ |
| Tests first-class (server, client, console, landing, migration replay, architecture inventories, walk) | ✅ |

**Post-design re-check**: ✅ — the only generic changes are a module/specialty enum value, a seeder seam and data rows;
no core table changes shape.

## Project Structure

### Documentation (this feature)

```text
specs/038-dermatology-module/
├── spec.md, plan.md, research.md (R1–R16), data-model.md, quickstart.md
├── contracts/derm-api.md
├── checklists/requirements.md
└── tasks.md            (/speckit-tasks)
```

### Source Code (repository root)

```text
server/prisma/schema.prisma                         + 14 Derm* enums, 6 models, relations on Patient/Encounter/Procedure/Document/User/Organization
server/prisma/migrations/20261023120000_dermatology_module/migration.sql
                                                    tables, indexes, RLS + policies; DATA STEPS: derm_chart pairs + grants,
                                                    plans += derm.chart, feature flag, registry row → beta (guarded)
server/src/config/modules.ts                        ModuleSpecialty += 'dermatology'; mod('derm.chart', 'records', 'dermatology', ['derm_chart'])
server/src/config/permissions.ts                    derm_chart read / write / observe rows (§27.5)
server/src/config/locales/{en,ar}/translation.json  modules.derm.chart.name, errors.*, derm messages
server/src/shared/specialty-seeders.ts              NEW: registerSpecialtySeeder / runSpecialtySeeders
server/src/shared/tenant-tables.ts                  six Derm* models in DELETE
server/src/modules/specialty/{specialty.service,specialty.seed,specialty.constants}.ts
                                                    run seeders after assignment; dermatology seed row beta + coverage; COVERAGE_KEYS skin_map, lesion_photos
server/src/modules/permission/permission.service.ts provisionAllOrganizations → runSpecialtySeeders per organisation
server/src/modules/clinical-catalog/clinical-catalog.service.ts  seedEntries(org, entries) (generalised insert-only seeding)
server/src/modules/service/service.service.ts       seedBranchServiceList(branch, org, list) (generalised insert-only)
server/src/modules/derm/                            NEW module:
  derm.constants.ts   body sites, enums, thresholds, settings schemas, report kinds
  derm.seed.ts        DERM_CATALOG_SEED, DERM_SERVICES, registerSpecialtySeeder('dermatology', …)
  derm.repository.ts  Prisma only here
  derm.service.ts     lesions, observations (flag rules), photos (consent + documentService.upload), biopsies (state
                      machine), settings, consents, overview
  derm.validator.ts, derm.controller.ts, derm.routes.ts (patientDermRoutes, dermLesionRoutes, dermBiopsyRoutes,
                      dermConsentRoutes, procedureDermRoutes)
  derm.timeline.ts, derm.summary.ts, derm.follow-up.ts (follow-up 'biopsy' + alert 'biopsy_overdue')
server/src/app.ts                                   mount the derm routers (procedure settings before procedureRoutes)
server/src/modules/audit/audit.registry.ts          derm-lesions / derm-biopsies / derm-photo-consents entries, model union
server/src/modules/clinical-exchange/clinical-exchange.constants.ts  REPORT_KINDS += skin_summary, photo_consent
server/tests/derm/*.test.ts                         NEW suites; rbac/matrix, architecture/{modules,auth-matrix}, registry,
                                                    migrations/derm-grants updated / added

client/src/api/derm.ts                              endpoint helpers + types
client/src/components/derm/                         BodyMap (+ bodyMapShapes.ts, bodySites.ts), LesionDialog, LesionList,
                                                    LesionPanel, ObservationDialog, PhotoUploadDialog, CompareDialog,
                                                    BiopsyDialog, BiopsyResultDialog, BiopsyNotifyDialog, PhotoConsentCard,
                                                    PhotoConsentDialog, DermSettingsSection, SkinTab, EncounterSkinCard, flags.ts
client/src/components/patients/hub/hubTabs.ts       'skin' tab
client/src/pages/{PatientHub,Encounter}.tsx         skin tab panel; visit panel 'skin'
client/src/components/encounters/ProcedureDialog.tsx  DermSettingsSection when derm.chart and a DERM- service
client/src/pages/FollowUps.tsx (+ row component)    'biopsy' kind rendering
client/src/reports/{SkinSummaryReport,PhotoConsentReport}.tsx; api/report-events.ts kinds
client/public/locales/{en,ar}/translation.json      derm.*, hub.tabs.skin, encounter.panels.skin, alerts.biopsy_overdue,
                                                    follow_ups.kinds.biopsy, resources.derm_chart, modules.derm.chart
admin/src/api/plans.ts                              ModuleSpecialty mirror += 'dermatology'; admin locales module name
landing/src/data/snapshot.fallback.json             dermatology beta row
```

**Structure Decision**: the existing web-application layout (server / client / admin / landing); the dermatology code
lives in one new server module and one new client component folder, reached through the existing seams.

## Delivery order

1. Foundation: schema + migration (tables, RLS, data steps), modules/permissions/locales, seeder seam, tenant-tables,
   architecture tests green.
2. US1 lesions + body map (server, client) → US2 observations, flags, photos, consent → US3 biopsies + follow-up + alert →
   US4 services seed + settings + courses → US5 prints → US6 enablement (seeders, registry, landing fallback, removal).
3. Docs (status report, todo-later owner items, CLAUDE.md block, user stories EN/AR, coworker guide), gate, walk, merge.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| New seam `shared/specialty-seeders.ts` | the specialty module must not import a specialty module (one-way imports) and no hook exists when a clinic gains a specialty | seeding inside `specialty.service` would import `derm`; a migration cannot fold Arabic search text |
| `modules.test.ts` Enterprise check widened to every later migration | the test hard-wires the 034 migration file | adding another hard-wired file per feature does not scale |
