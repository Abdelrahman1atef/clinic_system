# Implementation Plan: Prescriptions — phase 1 (1a core, 1b prescribing speed)

**Branch**: `053-prescriptions` | **Date**: 2026-10-28 | **Spec**: [spec.md](spec.md) | **Amendment**: [mvp-amendment.md](mvp-amendment.md)

## Summary

A core *records* module `core.prescriptions` on every plan: a per-clinic drug catalogue (seeded for dental clinics through
the 038 specialty-seeder seam), prescriptions drafted and issued inside a visit by its licensed provider, numbered
`RX-YYYY-NNNNN` at issue, linked to the visit's diagnoses, checked by a pure rule table that **warns** (high warnings need one
recorded *Issue anyway*), printed as a bilingual A5 PDF with a QR code and filed in documents. Phase **1b** adds sets, child
dosing from the intake weight, repeat, the hub card and on-course chip, the front-desk hand-over (print / send as text),
the allergy status and the pregnancy flag. MVP **v1.51**, new **§28**. Phase 2 (pharmacy sending) is out.

## Technical Context

**Language/Version**: TypeScript 5 (Node 24 server; React 19 + Vite client; console locale only)
**Primary Dependencies**: existing only — Express, Prisma, @react-pdf, `qrcode-generator` (already lazy-loaded,
`PlatformInvoiceReport.tsx:102-104`); no new package
**Storage**: PostgreSQL — 1a: 4 tables + `organizations.prescription_paper_size`; 1b: 1 table + 4 patient columns; documents
storage for saved prints (category `prescription`, already in `DocumentCategory`, `schema.prisma:426-429`)
**Testing**: Jest + Supertest (own test DB, one folder / file per process, AGENTS.md §3), Vitest + RTL, migration replay,
fixture parity (server ↔ client), e2e journey `e2e/prescription.spec.ts` (project `journeys`)
**Performance Goals**: visit list < 150 ms p95 (one query per table, no N+1); safety evaluation pure, < 5 ms per draft;
drug search uses the GIN trigram index (`20260930070553_clinical_findings/migration.sql:45` pattern)
**Constraints**: issued rows immutable; numbering only after the compare-and-set (AGENTS.md §9); every write in the
member's branches (`encounter.service.ts:142` `getEncounterForAction`, 047); no core import of the module (one-way hooks);
light-island print; prescription screens and the PDF lazy so the client stays within `build:check`
**Scale/Scope**: 1a ≈ 70 files / 6.5k lines (≈ 3.4k source); 1b ≈ 35 files / 3k lines (038 was 97 files / 8.3k)

## Constitution Check (1.4.4)

| Gate | Status |
|---|---|
| I Spec §§ cited; v1.51 §28 written and merged **before** code (`mvp-amendment.md`); names match | ✅ |
| II `phases.md` items identified (spec header); ticked honestly per phase | ✅ |
| III Every string `en` + `ar` (server `config/locales`, client `public/locales`, admin module name); API keys via `req.t()` | ✅ |
| IV Kit only (Combobox, Chip, Card, Modal, SuggestedTextarea); print and chips from tokens; PDF is a light island | ✅ |
| V Responses only via `utils/response.ts` | ✅ |
| VI Five-file modules; validator on every write; Prisma only in `*.repository.ts`; recorded migrations; Prisma enums | ✅ |
| VII `authenticate` + `requirePermission*` §20 pairs; audit registry entries; sensitive read; support-session deny | ✅ |
| VIII UUIDs, timestamps, soft delete (drafts, sets), org/branch scoping, §19 indexes in the creating migration, snapshots | ✅ |
| IX State machine (draft → issued → cancelled) every transition; each §21 case; acceptance → tests; parity fixtures | ✅ |
| 1.2.0 migrations additive (`-- rollback-safe` on the enum and backfill files); no clinical text in logs | ✅ |
| 1.3.0 organisation in every repository call; ids resolved with the org; two-organisation tests per route | ✅ |
| 1.4.0 forced RLS on 5 tables; resources mapped to `core.prescriptions`; entitlement tests both sides; support sessions | ✅ |
| New runtime dependencies | none |

**Post-design re-check**: ✅ — the only generic changes are enum values, a `ReportDocument` page-size prop, a `ReportMenu`
category prop, the QR helper moved to `reports/qr.ts`, and existing seams (seeders, hooks, timeline, summary, Today field).

## Data, security and registry decisions

| Item | Decision | Where |
|---|---|---|
| Tables (1a) | `drug_catalog_items`, `prescriptions`, `prescription_items`, `prescription_diagnoses` | `data-model.md` |
| Tables (1b) | `prescription_sets`; `patients.allergy_status`, `pregnancy_status`, `pregnancy_status_on`, `pregnancy_due_on` | `data-model.md` |
| RLS | `organization_id` default from `app.organization_id` (`schema.prisma:1302`), ENABLE + FORCE + `tenant_isolation` per table (`…_dermatology_module/migration.sql:291-323`); `rls-check` and `tests/architecture/rls.test.ts` list them | migrations |
| Tenant-tables | all five models in **DELETE** (exported, deleted with the clinic) | `shared/tenant-tables.ts:36-50` |
| Module | `mod('core.prescriptions', 'records', 'core', ['prescriptions', 'drug_catalog'])` after `core.plans` | `config/modules.ts:26,39` |
| Entitlement | plan data step + `feature_flags` row enabled (an absent flag also passes, `entitlement.service.ts:48-62`; the row lets the platform pause it until the clinical review) | migration |
| Permissions | `prescriptions` read (O A D As), write (O A D(own)), print (O A D As; Rc from 1b), `drug_catalog` write (O A) | `config/permissions.ts:46-150` |
| Scopes | write `own` for the Doctor = visits they provide (encounters pattern `encounter.service.ts:125-136`); print-only = issued, today, own branches (`branch.service.ts:71` `worksIn`) | service |
| Issue guard | `assertProvider` (`encounter.service.ts:108`) + `license_number` (`schema.prisma:734`) | service |
| Numbering | `nextSequenceTx(tx, org, yearlySequenceName('prescription', issued_at, tz))` (`shared/sequence.ts:26,41`) after `updateMany({ where: { id, status: 'draft', updated_at } })` | repository |
| Support sessions | `/prescriptions/*` writes, `/encounters/:id/prescriptions` POST, send → deny list | `config/support-session.ts:16` |
| Audit | `prescriptions` (sensitiveRead, nested under `encounters`), `drug-catalog`, `prescription-sets` (softDelete); issue / cancel / correct as updates; send self-audited by messages | `modules/audit/audit.registry.ts:97,143,150` |
| Report kind | `prescription` → `prescriptions:print` | `clinical-exchange.constants.ts:6-10,51` |
| Seed | dentistry family slugs (`specialty.seed.ts:72,84,94,108,116` — `dentistry` and its `parent: 'dentistry'` rows) register one insert-only seeder (`shared/specialty-seeders.ts:14`), run by `seedHeldSpecialties` (`specialty.service.ts:218`) at console change, provisioning (`platform-tenant.service.ts:466`) and boot (`permission.service.ts:156`) | `drug-catalog.seed.ts` |
| Migrations | 1a: `<ts>_prescriptions_enum` (TextSuggestionContext += `prescription_instructions`, `prescription_notes`) then `<ts+1>_prescriptions`; 1b: `<ts>_prescriptions_speed_enum` (`MessageTemplateType`, `MessageRelatedType` += `prescription`, `schema.prisma:2521,2558`) then `<ts+1>_prescriptions_speed` — enum values in their own file (039 `20261023130000` pattern) | `server/prisma/migrations/` |

## Project Structure

### Documentation (this feature)

```text
specs/053-prescriptions/ — spec.md, plan.md, data-model.md, tasks.md, mvp-amendment.md (→ docs/mvp-specification-v1.md);
                           still to write when implementing: research.md (R1 seed list + sources from brief §8–§9, R2 rule
                           table, R3 SA / EG print fields), quickstart.md (walk scenarios + gate numbers)
```

### Source Code — Phase 1a

```text
server/prisma/schema.prisma                       7 enums, 4 models, Organization.prescription_paper_size, relations
server/prisma/migrations/<ts>_prescriptions_enum/ + <ts+1>_prescriptions/migration.sql   tables, FKs, §19 indexes, RLS,
                                                  DATA STEPS grants (derm :326 pattern), plans += key + flag (:345-350)
server/src/config/{modules,permissions,support-session}.ts; config/locales/{en,ar}/translation.json
server/src/shared/prescription-safety.ts          NEW pure: SAFETY_CLASSES, term maps (folded AR/EN), RULES, evaluate()
server/src/shared/dose.ts                         NEW pure: timesPerDay, quantityFor, courseEnd (1b: doseFromWeight)
server/src/shared/tenant-tables.ts                four models in DELETE
server/src/modules/drug-catalog/                  NEW routes, controller, service (search / most used, locked seeded
                                                  fields), repository, validator, constants, seed (≈30, none controlled)
server/src/modules/prescription/                  NEW routes (encounterPrescriptionRoutes, patientPrescriptionRoutes,
                                                  prescriptionRoutes), controller, service (draft / issue / cancel / correct,
                                                  scopes, snapshots), repository, validator, constants,
                                                  prescription.hooks.ts (onEncounterCancelled, `clinical-hooks.ts:96,104`),
                                                  prescription.timeline.ts (`patient.timeline.ts:45`)
server/src/modules/intake/intake.service.ts       latestWeightForPatient (next to `latestForPatient`, :196) — one-way import
server/src/modules/organization/{constants,validator}.ts   prescription_paper_size (`organization.constants.ts:13`)
server/src/modules/text-suggestion/text-suggestion.seed.ts  starter Arabic / English directions
server/src/modules/clinical-exchange/clinical-exchange.constants.ts   kind + permission
server/src/modules/audit/audit.registry.ts; server/src/app.ts (encounter router before :197, patient router before
                                                  :192, /prescriptions and /drug-catalog beside :229)
server/tests/{prescriptions,drug-catalog}/*.test.ts, tests/shared/{prescription-safety,dose}.test.ts,
  tests/fixtures/{prescription-safety,dose}-reference.json, tests/migrations/prescriptions-grants.test.ts,
  tests/rbac/matrix.test.ts, tests/architecture/{modules,auth-matrix,rls,tenant-tables}.test.ts,
  tests/isolation/tenant-routes.test.ts, tests/entitlements/routes.test.ts, tests/support-sessions/*

client/src/api/{prescriptions,drug-catalog}.ts; api/report-events.ts (kind)
client/src/components/prescriptions/              NEW PrescriptionPanel, PrescriptionEditor, ItemRow, DrugCombobox,
                                                  DiagnosisChips, SafetyWarnings (Issue anyway + reason), IssuedCard,
                                                  CancelDialog, safety.ts + dose.ts (mirrors), labels.ts
client/src/pages/Encounter.tsx                    PANEL_ORDER += 'prescription' after 'diagnosis' (`:72-73`, 051), icon Pill,
                                                  count / tick (`:668-676`, `VisitPanelBar.tsx:6-13`)
client/src/components/encounters/{findings/FindingRow,VisitSummaryCard,NextStepsPanel}.tsx   *Prescribe* (`FindingRow.tsx:41-47`),
                                                  summary line, *Print prescription* (`NextStepsPanel.tsx:32`)
client/src/reports/{PrescriptionReport.tsx NEW, ReportDocument.tsx (size + watermark props; `:125-127` fixed A4),
                    qr.ts NEW (from PlatformInvoiceReport `:102`), VisitReport.tsx}
client/src/components/reports/ReportMenu.tsx      `category` prop (`:71` hard-codes `report`)
client/src/components/users/UserDetailsDialog.tsx licence + specialty (absent today, `:59-135`); pages/AdminOrg.tsx licence +
                                                  paper size (`:160-176`); pages/AdminDrugs.tsx NEW (/admin/drugs, lazy as `App.tsx:87,187`,
                                                  nav `layout/navigation.ts:82`); TimelineTab label; help topics (`helpTopics.ts`)
client/public/locales/{en,ar}/translation.json, help.json; admin/ locales module name
```

### Source Code — Phase 1b

```text
server/prisma/... <ts>_prescriptions_speed_enum + <ts+1>_prescriptions_speed  prescription_sets, patient columns, backfill,
                                                  receptionist print grant
server/src/modules/prescription-set/              NEW five files + seed (six clinic-wide sets, insert-only, same seeder)
server/src/modules/prescription/                  create from `set_id` / `repeat_of`; child dosing; send (via
                                                  `message.service.ts:340` send, RelatedRef `:49`); prescription.summary.ts
                                                  (`patient.summary.ts:30`); prescription.today.ts (`appointment.today.ts:53`)
server/src/shared/{prescription-safety,dose}.ts   paediatric + pregnancy + allergy-status rules; doseFromWeight
server/src/shared/message-placeholders.ts         type + 3 placeholders (`:14,31,54`); message-template.seed.ts set (`:121`)
server/src/modules/patient/{validator,service,constants}.ts   allergy_status, pregnancy fields
client/src/components/prescriptions/              SetChips, SaveSetDialog, ChildDoseHint, SendDialog, RecentPrescriptionsCard,
                                                  OnCourseChip; pages/AdminPrescriptionSets.tsx NEW
client/src/components/{appointments/{useTodayActions,TodayCard,WaitingTable,AppointmentDialog},
  patients/{PatientForm,form-values,PatientStrip,medical-options}, patients/hub/{OverviewTab,PatientHubHeader}}.tsx
```

*As built (phase 1b, 2026-10-28)*: also `server/src/modules/prescription/prescription.{summary,today}.ts`, `POST
/prescriptions/:id/send/preview` beside the send, `modules/prescription-set/prescription-set.constants.ts`,
`modules/patient/patient.rules.ts` (`resolveAllergyStatus`, `checkPregnancy`), `modules/patient-import/patient-import.queue.ts`
(imported allergies → `listed`), `modules/message/{message.repository,message.render,message.validator,message.constants}.ts`
(related type `prescription`; the manual routes refuse it), `modules/drug-catalog` `findBySeedKeys`; the client adds
`api/prescription-sets.ts` and `components/patients/PatientStrip.tsx` `onCourse`. 1b was
written on top of the committed 1a before any merge (the two merge together).

**Structure Decision**: the existing layout; two new server modules (+ a third in 1b) and one client folder, reached
through existing seams (seeders, clinical hooks, timeline, summary, Today fields, report events, messages).

## Delivery order

1. **1a** foundation (schema, migration, registries, mirrors red → green) → US1 → US2 → US3 → US4 → docs → gate → merge
   (spec v1.51 amendment lands with 1a, its 1b rules marked "phase 1b").
2. **1b** on a fresh branch point of the same folder: migration → US5 → US6 → US7 → US8 → US9 → docs → gate → merge.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Separate `drug_catalog_items` (not `clinical_catalog_items`) | ~20 drug-only fields (strength, limits, classes) | widening the findings catalogue adds nullable columns to every finding row and its search |
| Two migrations per phase | Postgres enum values cannot be used in the transaction that adds them | one file fails on a fresh deploy |
| In-house rule table | the free RxNav interaction API retired (2024); a licensed base is H7 and paid | no checks at all would leave allergy matches unseen |
