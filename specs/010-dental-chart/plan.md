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
