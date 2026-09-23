# Implementation Plan: Dental Chart (Odontogram)

**Branch**: `010-dental-chart` | **Date**: 2026-09-23 | **Spec**: [spec.md](./spec.md)

## Summary

A new server module `dental` (charts, teeth, conditions, tooth-procedure history — the eight §10
endpoints) plugged into the 009 clinical engine through a small shared hook registry
(`shared/clinical-hooks.ts`): opening an encounter ensures the chart; saving a procedure with a tooth
validates surfaces, reconciles its `tooth_procedures` row and resolves the conditions the doctor ticked.
Tooth numbering/anatomy/FDI lives in `shared/teeth.ts` and tightens the 009 tooth-number range. Client:
an SVG odontogram with a tooth panel in the patient profile and a *Dental chart* modal on the encounter
page; the procedure dialog gains material, shade and *Resolves conditions*. Decisions R1–R12:
[research.md](./research.md); artifacts: [data-model.md](./data-model.md),
[contracts/endpoints.md](./contracts/endpoints.md), [quickstart.md](./quickstart.md).

## Technical Context

TypeScript 5.9/6 · **no new dependencies** · PostgreSQL (4 tables, 5 enums, §19 unique
`(dental_chart_id, tooth_number)`, one migration) · no Redis use (no cache keys; audit queue only) ·
Jest + Supertest (`server/tests/dental/*`), Vitest + RTL (`client/src/test/components/dental/*`,
`client/src/test/pages/*`) · 8 new endpoints + 2 extended 009 endpoints · 1 server module, 2 shared
modules, 4 client feature components · constitution I–IX all apply. Target: odontogram with a year of
history visible < 2 s (SC-004) — one teeth query with conditions included, procedure counts via
`_count`.

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design — result unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities/endpoints/transitions match | ✅ | §10 entities (all fields kept; only constitution-mandated timestamps and a `deleted_at` on `tooth_procedures` added), all 8 §10 endpoint paths verbatim, rules 1–7, §19 tooth_records unique index, §20 Dental Chart rows, §22 item 12. §10's inconsistent deciduous numbering, `ToothProcedure.deleted_at` and the procedure `dental` fields were recorded by amending `docs/mvp-specification-v1.md` to **v1.1** before implementation (R4, R6, R7) |
| II | `phases.md` items identified | ✅ | Phase 3 lines 58–60 (Dental Chart backend, Dental Chart UI (Odontogram), Tooth conditions & procedures) |
| III | en + ar for every string; `req.t()` | ✅ | server `errors.*` (≈8 new keys: `dental_chart_not_found`, `dental_chart_exists`, `tooth_not_found`, `tooth_condition_not_found`, `surface_not_on_tooth`, `encounter_not_linkable`, `condition_not_resolvable`) + `fields.*`; client namespace `dental.*` (statuses, conditions, severities, surfaces, tooth aria labels, labels mode) + additions to `encounter.*`, `patient_profile.*` |
| IV | No raw form/button tags; new primitives in `components/ui/` | ✅ | odontogram teeth are SVG `<g role="button">`; panels/dialogs use Modal/DetailCard/Table/Select/Toggle/Checkbox/Badge/EmptyState/FormField/Input/Textarea/Button — **no new primitive**; SVG colours via token utilities (`fill-danger`, `stroke-border`, …) |
| V | All responses through `utils/response.ts` | ✅ | `successResponse` / `createdResponse` only |
| VI | Layers, validator on every write, migration, typed enums | ✅ | `dental.{routes,controller,service,repository,validator,constants,hooks}.ts`; Prisma only in `dental.repository.ts`; validators on POST chart, PUT chart, PUT tooth, POST/PUT condition and the `dental.*` procedure fields; migration `<ts>_dental_chart`; 5 Prisma enums; surfaces validated from `shared/teeth.ts` |
| VII | JWT + §20 RBAC on every route; audit every write | ✅ | `authenticate` + `requirePermission('dental_chart','read'|'write')` on all 8 routes; `resolves_condition_ids` additionally checks `dental_chart:write`; registry entries for the five dental route segments + direct `auditService.record` for hook side effects (R11) |
| VIII | UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes | ✅ | UUID PKs; `created_at`/`updated_at` (chart: `last_updated_at`); no hard delete anywhere (conditions have no delete, tooth procedures use `deleted_at`, tooth records never removed); scoping through `patient.branch.organization_id` (R10); §19 unique index + FK indexes in the introducing migration |
| IX | Tests for acceptance criteria, transitions and §21 edge cases | ✅ | every US1–US4 scenario and edge case mapped to `tests/dental/*`; condition state machine (all edges) unit-tested from `CONDITION_TRANSITIONS`; concurrency test for SC-001; RBAC matrix replay extended to the 8 routes; client tests for odontogram rendering, keyboard selection, RTL orientation, read-only mode, procedure-dialog dental fields |
| — | New runtime dependencies justified | ✅ | none added |

**Gate result**: PASS (no Complexity Tracking entries).

### Known-drift impact

None touched. The 009 `tooth_number` range is tightened (R4) — a correction, not a drift.

## Research decisions (summary — full text in research.md)

- **R1** plugin seam `shared/clinical-hooks.ts` (`onEncounterOpened`, `beforeProcedureSave`, `onProcedureSaved`), dental registers at import; before-hook throws, after-hooks log and never rethrow (idempotent, self-healing).
- **R2** every encounter is dental in the MVP; chart ensured on encounter open and on first tooth-linked procedure.
- **R3** race-safe creation: `createMany skipDuplicates` on unique `patient_id`, teeth seeded in the same transaction.
- **R4** `shared/teeth.ts`: Universal 1–32 permanent, FDI 51–85 deciduous (A–T labels), FDI mapping, tooth types; 009 range tightened.
- **R5** surfaces valid per tooth type, enforced for conditions and procedures.
- **R6** idempotent tooth-procedure reconcile per `procedure_id`; clearing the tooth soft-removes; cancelled derived.
- **R7** `dental` sub-object on the procedure API (material, shade, notes, resolves_condition_ids).
- **R8** condition ↔ encounter link: same patient, `in_progress`, immutable.
- **R9** condition states freely movable; `resolved_at` follows `treated`.
- **R10** scoping via patient → branch → organisation; inactive patient blocks writes; chart touched on child writes.
- **R11** audit registry entries + direct records for hook side effects only (manual chart init audited once, by the middleware); `ENTITY_TYPES` de-duplicated and gains `tooth_procedure`.
- **R12** SVG odontogram (`dir="ltr"`, token fills, keyboard-accessible), tooth panel, dialogs, label-mode toggle in `localStorage`.

## Project Structure

```text
specs/010-dental-chart/
├── plan.md  research.md  data-model.md  quickstart.md  contracts/endpoints.md  checklists/requirements.md

server/prisma/schema.prisma                               # 4 models + 5 enums + back-relations
server/prisma/migrations/<ts>_dental_chart/migration.sql
server/src/shared/teeth.ts                                # numbering, anatomy, FDI, surfacesFor, isValidToothNumber
server/src/shared/clinical-hooks.ts                       # hook registry (R1)
server/src/modules/dental/dental.{routes,controller,service,repository,validator,constants,hooks}.ts
server/src/modules/encounter/encounter.service.ts         # call hooks on create / add / update procedure; serialize `dental`
server/src/modules/encounter/encounter.{constants,validator,routes,repository}.ts   # tooth range → shared/teeth; dental.* chain; include tooth_procedure
server/src/modules/audit/audit.registry.ts                # dental-chart, dental-charts, teeth, conditions, tooth-conditions (+ tooth_procedure type)
server/src/config/locales/{en,ar}/translation.json
server/src/app.ts                                         # mount /patients/:patientId/dental-chart (before /patients), /dental-charts, /teeth, /tooth-conditions
server/tests/dental/{chart,teeth,conditions,procedures,teeth-table}.test.ts
server/tests/rbac/matrix.test.ts                          # + 8 dental routes

client/src/api/dental.ts
client/src/components/dental/{teeth.ts,Odontogram.tsx,ToothPanel.tsx,ConditionDialog.tsx,ChartSettingsDialog.tsx,DentalChartSection.tsx}
client/src/components/encounters/ProcedureDialog.tsx      # material, shade, resolves conditions
client/src/pages/PatientProfile.tsx                       # dental section (can dental_chart:read)
client/src/pages/Encounter.tsx                            # Dental chart modal (conditions carry encounter_id)
client/public/locales/{en,ar}/translation.json
client/src/test/components/dental/{Odontogram,ToothPanel}.test.tsx
client/src/test/pages/{PatientProfile,Encounter}.test.tsx # extended
```

**Structure Decision**: web application (existing `server/` + `client/` workspaces); dental is one new
server module and one new client component folder, following the 009 layout.

## Complexity Tracking

None — no new runtime dependency, no new UI primitive, no constitution deviation.

---

## Amendment — 2026-09-23: tooth-drawing surface picker and condition edit (FR-024, FR-025)

**Source**: `/speckit-clarify` session 2026-09-23 (5 answers, spec § Clarifications). **Branch**:
`010-dental-chart` (fast-forwarded to `master` after the feature merged). Decisions R13–R18 in
[research.md](./research.md); contract [contracts/surface-picker.md](./contracts/surface-picker.md);
validation steps 10–12 in [quickstart.md](./quickstart.md).

### Summary

Doctors pick surfaces by clicking zones on an enlarged drawing of the tooth's own anatomical crown
instead of checkboxes, in *Add condition*, the encounter procedure form and a new *Edit condition*
action in the tooth panel. The drawing is upright (B top, L bottom) with M toward the midline exactly
as on the odontogram, offers only the tooth's valid surfaces, has an explicit *Whole tooth* button,
and tints the tooth's existing open conditions beneath the selection.

### Technical Context (delta)

Client only — **no server, schema, migration or API change** (`PUT /tooth-conditions/:id` already
accepts `surfaces`, `severity`, `description`, validates surfaces against the tooth and is audited).
No new dependency. New: `components/dental/geometry.ts` (shared zone/quadrant geometry, extracted
from `Odontogram.tsx`), `components/dental/SurfacePicker.tsx`. Changed: `ConditionDialog.tsx` (picker
+ edit mode), `ProcedureDialog.tsx` (picker when the tooth is valid), `ToothPanel.tsx` (*Edit*
action), `DentalChartSection.tsx` (edit dialog state), en/ar locales. Tests: Vitest + RTL for the
picker, the dialog's add/edit modes, the procedure form and the panel's *Edit* gating.

### Constitution Check (amendment)

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec is the source of truth | ✅ | FR-024/FR-025 + clarifications recorded in spec.md before planning; §10 data model untouched |
| II | `phases.md` items identified | ✅ | Refines Phase 3 "Dental Chart UI (Odontogram)" / "Tooth conditions & procedures" (already ticked) — noted in status report, no new roadmap item |
| III | en + ar for every string | ✅ | new keys `dental.surface_picker.*`, `dental.condition_dialog.edit_title`; surface names reuse `dental.surface.*` |
| IV | Design system only | ✅ | zones are SVG `role="button"` (no raw `<button>`); *Whole tooth* and *Edit* use kit `Button`; dialogs use `Modal`, `Select`, `Textarea`; token fills only; picker is a domain feature component like `Odontogram`, not a generic primitive |
| V | One API envelope | ✅ | unchanged; calls go through `api/dental.ts` |
| VI | Layered backend | ✅ | no backend change |
| VII | Secure by default | ✅ | *Edit* rendered only with `dental_chart:write`; API still enforces §20 and audits the update |
| VIII | Multi-tenant data model | ✅ | unchanged |
| IX | Test what the spec promises | ✅ | tests for FR-024 (valid zones per tooth, M side per quadrant, toggle, whole tooth, tint, keyboard) and FR-025 (edit submits the three fields, type read-only, writers only), US2 scenario 9 |

**Gate result**: PASS (no Complexity Tracking entries). Re-checked after design — unchanged.

### Project Structure (delta)

```text
client/src/components/dental/geometry.ts          # NEW — zonesFor, placement (quadrant/slot), severity helpers
client/src/components/dental/SurfacePicker.tsx    # NEW — FR-024 picker
client/src/components/dental/Odontogram.tsx       # imports geometry.ts (no visual change)
client/src/components/dental/ConditionDialog.tsx  # picker + edit mode (FR-025)
client/src/components/dental/ToothPanel.tsx       # Edit action per condition (writers)
client/src/components/dental/DentalChartSection.tsx
client/src/components/encounters/ProcedureDialog.tsx
client/public/locales/{en,ar}/translation.json
client/src/test/components/dental/{SurfacePicker,ConditionDialog}.test.tsx   # NEW
client/src/test/pages/{Encounter,PatientProfile}.test.tsx                     # extended
```

---

## Amendment A — 2026-09-23: chart quick wins (FR-026–FR-031, User Stories 5–6)

**Source**: owner review of `ZoliQua/React-Advanced-Odontogram` (not embedded — R19 preamble); MVP spec
amended to **v1.2** first (§10 condition types, Palmer display note, rule 9, bulk endpoint). **Branch**:
`010-dental-chart` (fast-forwarded to `master`). Decisions R19–R25 in [research.md](./research.md);
contracts in [contracts/endpoints.md](./contracts/endpoints.md) (bulk) and
[contracts/odontogram-selection.md](./contracts/odontogram-selection.md) (UI); validation steps 13–18 in
[quickstart.md](./quickstart.md).

### Summary

Palmer becomes a third label mode; a whole-mouth summary sits above the tooth panel; the odontogram
supports Ctrl/Cmd multi-select and region filter chips, and a selection card adds one whole-tooth
condition to every selected tooth through a new all-or-nothing bulk endpoint; eleven condition types
are added.

### Technical Context (delta)

- **Server**: one migration (`ALTER TYPE "ToothConditionType" ADD VALUE` ×11); one new route
  `POST /dental-charts/:id/conditions/bulk` (validator, controller, service `addConditionsBulk`,
  repository `findChartWithPatient` / `findTeethInChart` / `createConditionsBulk` via
  `createManyAndReturn` in a transaction); per-row audit records; locales `messages.conditions_added`.
- **Client**: `teeth.ts` (`LabelMode`, `toothLabel`), `geometry.ts` (`inRegion`), new `summary.ts`,
  `DentalSummary.tsx`, `SelectionCard.tsx`; `Odontogram.tsx` (multi-select props), `DentalChartSection.tsx`
  (selection/filter state, label `Select`), `ConditionDialog.tsx` (bulk mode, type order),
  `ToothPanel.tsx` (label mode), `api/dental.ts` (types + `addConditionsBulk`), en/ar locales.
- **No new dependency**, no new UI primitive, no new permission, no §20 change.
- Performance: bulk ≤ 52 rows in one statement; summary is O(teeth) on data already loaded.

### Constitution Check (Amendment A)

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec is the source of truth | ✅ | MVP spec v1.2 committed on `master` (6eb4922) **before** this plan; enum values, rule 9 and the endpoint path match it verbatim |
| II | `phases.md` items identified | ✅ | extensions of Phase 3 "Dental Chart UI (Odontogram)" and "Tooth conditions & procedures" — recorded as a sub-note in `phases.md` |
| III | en + ar for every string | ✅ | new keys `dental.label_mode.palmer`, `dental.condition.<11 types>`, `dental.summary.*`, `dental.selection.*`, `dental.filters.*`, `dental.condition_dialog.bulk_*`; server `messages.conditions_added`; Palmer brackets are notation (R19) |
| IV | Design system only | ✅ | `Select`, `Button` (aria-pressed chips), `FilterBar`, `DetailCard`/`DetailRow`, `Badge`, `Card`, `Modal`; token utilities only; no new primitive |
| V | One API envelope | ✅ | `createdResponse(res, { items }, 'messages.conditions_added')`; client via `api/dental.ts` |
| VI | Layered backend | ✅ | route → validator → controller → service → repository; Prisma only in `dental.repository.ts`; migration via `prisma migrate dev`; enum stays typed |
| VII | Secure by default | ✅ | `authenticate` + `requirePermission('dental_chart','write')`; §20 matrix replay gains the route; one audit entry per created condition (R22) |
| VIII | Multi-tenant data model | ✅ | chart scoped through patient → branch → organisation; tooth ids must belong to that chart; no delete introduced |
| IX | Test what the spec promises | ✅ | R25 test list covers US5/US6 scenarios, bulk edge cases, SC-009 all-or-nothing, SC-010 all 52 Palmer labels |

**Gate result**: PASS (no Complexity Tracking entries). Re-checked after Phase 1 design — unchanged.

### Project Structure (delta)

```text
server/prisma/schema.prisma                                        # ToothConditionType +11 values
server/prisma/migrations/<ts>_tooth_condition_types/migration.sql
server/src/modules/dental/dental.{routes,validator,controller,service,repository}.ts   # bulk
server/src/config/locales/{en,ar}/translation.json                  # messages.conditions_added
server/tests/dental/conditions-bulk.test.ts                          # NEW
server/tests/dental/conditions.test.ts                               # v1.2 type accepted
server/tests/rbac/matrix.test.ts                                     # + bulk route

client/src/api/dental.ts                                             # types, addConditionsBulk
client/src/components/dental/teeth.ts                                # LabelMode, toothLabel (Palmer)
client/src/components/dental/geometry.ts                             # inRegion
client/src/components/dental/summary.ts                              # NEW summarizeChart
client/src/components/dental/DentalSummary.tsx                       # NEW
client/src/components/dental/SelectionCard.tsx                       # NEW
client/src/components/dental/{Odontogram,DentalChartSection,ConditionDialog,ToothPanel}.tsx
client/public/locales/{en,ar}/translation.json
client/src/test/components/dental/{labels,summary,DentalChartSection}.test.ts(x)    # NEW
client/src/test/components/dental/{Odontogram,ConditionDialog}.test.tsx            # extended
```

---

## Amendment B — 2026-09-23: procedure kinds drawn on the chart (FR-032–FR-040, User Stories 7–9)

**Source**: MVP spec **v1.2** (committed on `master`, 6eb4922) — §10 Dental Procedure Kinds,
`ToothProcedure.kind`, `dental.kind`, rules 7–8; §12 `Service.dental_kind`. **Branch**:
`010-dental-chart` (reused; amendment A merged as c096983). Decisions R26–R35 in
[research.md](./research.md); contracts in [contracts/endpoints.md](./contracts/endpoints.md) (API deltas)
and [contracts/odontogram-work.md](./contracts/odontogram-work.md) (drawing rules); validation steps
19–25 in [quickstart.md](./quickstart.md).

### Summary

Every tooth procedure records what was done (13 kinds, default *other*), chosen in the encounter
procedure form and pre-filled from the service's new `dental_kind`. The teeth list returns each tooth's
existing work `{ kind, surfaces }`; the odontogram draws it (restoration fill, crown ring, veneer arc, pulp
mark, pontic, bridge connectors) with legend, tooltip and summary counts. A completed extraction marks
the tooth missing and an implant marks it implant (audited, never auto-reverted). Existing rows are
back-filled from their service's kind.

### Technical Context (delta)

- **Server**: one migration `<ts>_dental_procedure_kinds` — `CREATE TYPE "DentalProcedureKind"` (13),
  `services.dental_kind` (nullable), `tooth_procedures.kind` (NOT NULL DEFAULT `other`), data steps that
  map the default services by name and back-fill `tooth_procedures.kind` (R30). `dental.validator.ts`
  (`dental.kind`), `dental.constants.ts` (`DENTAL_PROCEDURE_KINDS`, `STATUS_BY_KIND`),
  `dental.repository.ts` (teeth include `procedures`, `findServiceKind`, history select `kind`),
  `dental.service.ts` (`reconcileProcedure`: kind derivation, keep-when-absent, rule 8),
  `shared/clinical-hooks.ts` (`ProcedureContext` + `service_id`, `status`), `encounter.service.ts`
  (pass them; serialize `dental.kind`), `service.service.ts` (`dental_kind`), `scripts/seed.ts`.
- **Client**: new `components/dental/work.ts` (pure: `workOf`, `bridgeConnectors`, kind order);
  `Odontogram.tsx` (work layer in the crown frame, connectors at arch level, tooltip, legend);
  `summary.ts` + `DentalSummary.tsx` (`by_kind`); `ToothPanel.tsx` (kind column);
  `ProcedureDialog.tsx` (kind `Select` + extraction/implant hint); `api/{dental,services,encounters}.ts`
  types; en/ar locales.
- **No new dependency, route, permission, UI primitive or §20 change.** Colour: `accent` /
  `accent-soft` tokens for existing work (R32).
- Performance: the teeth query adds one filtered relation (≤ a few rows per tooth); drawing is
  O(teeth + procedures); SC-004 unaffected.

### Constitution Check (Amendment B)

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec is the source of truth | ✅ | MVP spec v1.2 (§10 kinds, `ToothProcedure.kind`, `dental.kind`, rules 7–8; §12 `Service.dental_kind`) committed **before** this plan; enum values, field names and the rule text match it verbatim; FR-032–FR-040 in spec.md |
| II | `phases.md` items identified | ✅ | the open sub-note "010 amendment B" under Phase 3 "Dental Chart UI (Odontogram)" / "Tooth conditions & procedures" — ticked when merged |
| III | en + ar for every string | ✅ | `dental.procedure_kind.<13>`, `dental.procedure_fields.kind`, `dental.procedure_fields.kind_hint_{extraction,implant}`, `dental.procedure_columns.kind`, `dental.legend.{restoration,crown,veneer,pulp,pontic,bridge}`, `dental.summary.existing_work`, `dental.summary.no_work`; server reuses `validation.invalid_value` |
| IV | Design system only | ✅ | kind picker = kit `Select`; legend swatches and SVG layers use token utilities (`fill-accent`, `stroke-accent`, `fill-accent-soft`, `bg-accent`, `border-accent`); no raw tags; no new primitive |
| V | One API envelope | ✅ | no new route; existing responses gain fields; client via `api/*.ts` |
| VI | Layered backend, migrations, typed enums | ✅ | Prisma enum `DentalProcedureKind`; migration via `prisma migrate dev` (hand-edited data steps, verified with `prisma migrate diff`); validator for `dental.kind`; service lookup in `dental.repository.ts` |
| VII | Secure by default | ✅ | routes and §20 unchanged; `dental.kind` follows the procedure write's authorisation (FR-039); the rule-8 status change is audited with before/after (`update tooth_record`) |
| VIII | Multi-tenant data model | ✅ | new columns only; no delete; service kind read by the procedure's already-validated `service_id` (branch-checked by 009) |
| IX | Test what the spec promises | ✅ | R35: kind derivation/keep, cancel keeps dental fields, rule 8 edges (landing, same status, move, no revert, other kinds), teeth payload, history, services; client `work.ts` units (every kind, missing rule, connectors), odontogram layers/legend/tooltip, summary `by_kind`, dialog pre-fill and payload |

**Gate result**: PASS (no Complexity Tracking entries). Re-checked after Phase 1 design — unchanged.

### Project Structure (delta)

```text
server/prisma/schema.prisma                                         # enum DentalProcedureKind; ToothProcedure.kind; Service.dental_kind
server/prisma/migrations/<ts>_dental_procedure_kinds/migration.sql  # type + 2 columns + default-service mapping + back-fill
server/scripts/seed.ts                                              # kinds on default services; 4 new services; fill-missing-kind
server/src/shared/clinical-hooks.ts                                 # ProcedureContext.service_id, .status
server/src/modules/encounter/encounter.service.ts                   # pass service_id/status; dental.kind in serializeProcedure
server/src/modules/service/service.service.ts                       # dental_kind in the list
server/src/modules/dental/dental.{constants,validator,repository,service}.ts
server/tests/dental/procedure-kinds.test.ts                         # NEW — kinds, keep-when-absent, teeth payload, history, services
server/tests/dental/status-rule.test.ts                             # NEW — §10 rule 8

client/src/api/{dental,services,encounters}.ts                      # DentalProcedureKind, Tooth.procedures, Service.dental_kind, dental.kind
client/src/components/dental/work.ts                                # NEW — workOf, bridgeConnectors, DRAWN_KINDS
client/src/components/dental/{Odontogram,ToothPanel,DentalSummary}.tsx, summary.ts
client/src/components/encounters/ProcedureDialog.tsx                # kind picker + hint
client/public/locales/{en,ar}/translation.json
client/src/test/components/dental/work.test.ts                      # NEW
client/src/test/components/dental/{Odontogram,summary,DentalChartSection}.test.ts(x)   # extended
client/src/test/pages/Encounter.test.tsx                            # extended — kind picker pre-fill, payload, hint
```
