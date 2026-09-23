# Research: Dental Chart (Odontogram)

Feature `010-dental-chart` · spec [spec.md](./spec.md) · plan [plan.md](./plan.md)

No `NEEDS CLARIFICATION` remained in the Technical Context; each decision below settles a design
question raised by the spec against the code shipped in 001–009.

## R1 — Plugin seam between the core clinical engine and the dental module

- **Decision**: a new `server/src/shared/clinical-hooks.ts` registry with three hook points —
  `onEncounterOpened(ctx)`, `beforeProcedureSave(ctx)` (may throw validation errors) and
  `onProcedureSaved(ctx)`. The encounter service calls the hooks; the dental module registers its
  handlers at import (`dental.hooks.ts`, imported from `dental.routes.ts`, the same wiring as
  `encounter.timeline.ts` → `registerTimelineSource`).
- **Rationale**: §10 "Design Principle" makes dental a plugin on a specialty-agnostic core; §2/§23
  require the core not to block other specialties. The registry keeps `encounter.*` free of any
  dental import, mirrors the proven 008 timeline-source pattern, and lets a future ophthalmology
  plugin hook in identically.
- **Failure policy**: `beforeProcedureSave` runs before any write and **throws** (its errors are the
  request's errors — nothing is persisted). The after-save hooks (`onEncounterOpened`,
  `onProcedureSaved`) run after the core record is committed and **never rethrow**: the runner catches,
  logs (`logger.error` with hook name, encounter/procedure id) and the request still answers 2xx with
  the core record. Rationale: a 500 after a committed encounter invites a retry that opens a duplicate
  walk-in encounter, while every after-save effect is idempotent and self-heals — `ensureChart` runs
  again on the next encounter, the next tooth-linked procedure save or a manual init, and the tooth-procedure reconcile
  runs again on the next save of the procedure (R6).
- **Alternatives**: encounter service imports `dental.service` directly (couples core → specialty,
  contradicts §10); an event bus/queue (asynchronous — the doctor must see the tooth history the moment
  the procedure saves, and the queue adds Redis dependency to a synchronous flow).

## R2 — When is an encounter "dental" (rule 1)

- **Decision**: every encounter. `onEncounterOpened` calls `ensureChart(patient)`; `onProcedureSaved`
  also calls it when the procedure carries a `tooth_number` (covers patients whose encounters predate
  010). Manual `POST /patients/:id/dental-chart` covers the rest. No backfill job.
- **Rationale**: single-specialty dental MVP (spec Assumptions); the hook seam (R1) is where a future
  specialty filter (branch/service specialty) is added without touching the core.
- **Alternatives**: provider `specialty` free-text match (fragile, unseeded); service `specialty`
  (services are optional on procedures).

## R3 — Race-safe chart creation

- **Decision**: repository `createChartIfAbsent` runs one `$transaction`:
  `dentalChart.createMany({ data: [chart], skipDuplicates: true })` (→ `INSERT … ON CONFLICT DO
  NOTHING` on the unique `patient_id`), then — only when the insert count is 1 —
  `toothRecord.createMany({ skipDuplicates: true })` for the dentition. Callers then read the chart by
  `patient_id`. The manual POST uses the insert count to answer 409 `errors.dental_chart_exists` with
  `{ dental_chart_id }`.
- **Rationale**: SC-001 demands exactly one chart under concurrent encounter creation; the unique index
  arbitrates, no locks or retries needed. Same idea as the 008 `sequence_counters` upsert.
- **Alternatives**: Prisma `upsert` (not guaranteed to compile to a native ON CONFLICT with nested
  creates); find-then-create (races).

## R4 — Tooth numbering, anatomy and FDI mapping

- **Decision**: one table in `server/src/shared/teeth.ts` (and a client mirror
  `client/src/components/dental/teeth.ts`) — for every stored number: dentition (`permanent` /
  `deciduous`), arch (`upper`/`lower`), side, tooth type (`incisor`, `canine`, `premolar`, `molar`),
  Universal label and FDI number. Permanent = stored Universal 1–32 (label "1"–"32", FDI 18…11, 21…28,
  38…31, 41…48). Deciduous = stored FDI 51–55, 61–65, 71–75, 81–85 (Universal letters A–J upper
  right→left, K–T lower left→right). `isValidToothNumber` moves from `encounter.constants.ts` to this
  shared module and **tightens** the 009 range: 56–60, 66–70, 76–80 are no longer accepted.
- **Rationale**: §10 stores `tooth_number` as an integer and names 51–85 for children; the letters A–T
  cannot be stored in an integer column. One shared table means the procedure validator, the condition
  validator and the odontogram agree. The tightening fixes a latent 009 bug (no such teeth exist).
- **Alternatives**: store letters as strings (contradicts §10 Integer type and 009's `procedures.tooth_number`).
- **Spec amendment**: §10 was internally inconsistent ("Universal … 51–85 child" vs. "A–T Universal /
  51–85 FDI"); per constitution I the MVP spec was amended to **v1.1** before implementation to record
  this storage rule, `ToothProcedure.deleted_at` (R6) and the procedure `dental` fields (R7).

## R5 — Surfaces valid per tooth (FR-012)

- **Decision**: `surfacesFor(tooth)` = `M, D, B, L` + `I` for incisors/canines, `O` for premolars/molars.
  Enforced for conditions (dental validator) **and** for procedure `tooth_surface` via
  `beforeProcedureSave` (field error `tooth_surface`, key `errors.surface_not_on_tooth`). Duplicates are
  de-duplicated before storage — for conditions on create/update and for tooth procedures when
  `onProcedureSaved` copies `procedure.tooth_surface` (`dedupeSurfaces`).
- **Rationale**: an occlusal filling on an incisor is a charting error that the odontogram cannot draw.
- **Alternatives**: accept any surface (renders nonsense); warn only (no warning channel in the envelope).

## R6 — Tooth-procedure sync (rule 4, FR-013–FR-016)

- **Decision**: `onProcedureSaved({ procedure, dental, actor })` reconciles exactly one
  `tooth_procedures` row per `procedure_id` (unique): tooth number present → ensure chart → ensure
  tooth record (on demand for the other dentition, R4) → upsert the row with `tooth_record_id`,
  surfaces (from `procedure.tooth_surface`), `material`, `shade`, `notes`, `performed_at`
  (= `procedure.performed_at`), `deleted_at: null`; tooth number cleared → set `deleted_at` (medical
  records are never hard-deleted, constitution VIII; re-setting a tooth later restores the same row).
  Cancelled procedures keep their row; "cancelled" is read from the joined `procedures.status`, never
  duplicated. The call is idempotent, so it runs on every create and update.
- **Rationale**: one reconciling function replaces create/move/remove branches and survives retries.
  The procedure write and the sync are not in one DB transaction (the 009 repository has none); the
  validation that can fail runs **before** the procedure write (`beforeProcedureSave`), so the remaining
  failure window is infrastructure-only, and the next save of the procedure reconciles it.
- **Alternatives**: a DB trigger (logic outside the service layer, untested by Jest); a cross-module
  interactive transaction (would require threading `tx` through the 009 repository — larger blast radius).

## R7 — Dental fields on the procedure API

- **Decision**: `POST /encounters/:id/procedures` and `PUT /procedures/:id` accept an optional
  `dental` object: `{ material?, shade?, notes?, resolves_condition_ids?: uuid[] }`. Its validator chain
  is exported by `dental.validator.ts` and appended in `encounter.routes.ts` (route composition only —
  no service coupling). `beforeProcedureSave` checks every `resolves_condition_ids` entry belongs to the
  target tooth of the same patient and is not already treated (field error
  `dental.resolves_condition_ids`), and requires `dental_chart:write` (403 otherwise); after the save
  the conditions become `treated` with `resolved_at = now`. Serialized procedures gain
  `dental: { tooth_procedure_id, material, shade } | null`.
- **Rationale**: material/shade belong to `ToothProcedure` (§10), not to the core `Procedure`; a nested
  object keeps the core field list (`PROCEDURE_CREATE_FIELDS`) untouched and makes the plugin boundary
  visible in the contract.
- **Alternatives**: a separate `POST /tooth-procedures` (§10 lists none; rule 4 says tooth procedures come
  from encounter procedures); flat `material`/`shade` on the procedure (pollutes the core entity).

## R8 — Condition ↔ encounter link (FR-010)

- **Decision**: optional `encounter_id` on condition create; must exist in the organisation, belong to
  the chart's patient and be `in_progress` → else 400 field error `encounter_id`
  (`errors.encounter_not_linkable`). No own-scope check on the encounter: §20 Dental Chart has no (a)
  qualifier. Not changeable after creation.
- **Rationale**: spec US2 scenarios 3–4.

## R9 — Condition status transitions

- **Decision**: free movement among `active ↔ monitoring ↔ treated` (all six edges valid); entering
  `treated` stamps `resolved_at = now`, leaving it clears `resolved_at`. `tooth_record_id` and
  `encounter_id` are immutable; there is no delete (spec Assumptions). A tiny
  `CONDITION_TRANSITIONS` map still exists so the constitution IX state-machine test has a single source.
- **Rationale**: §10 defines states without restrictions; clinicians re-open conditions that recur.

## R10 — Scoping, inactive patients, chart `last_updated_at`

- **Decision**: dental tables carry no `organization_id`/`branch_id` of their own (§10 lists none);
  every query joins `patient → branch.organization_id` (the 009 encounter pattern). Foreign or missing →
  404 (`errors.dental_chart_not_found`, `errors.tooth_not_found`, `errors.tooth_condition_not_found`).
  Writes on an inactive/soft-deleted patient → 409 `errors.patient_inactive`; reads stay open.
  `dental_charts.last_updated_at` is `@updatedAt` and every child write also `touch`es the chart in the
  same repository call.
- **Rationale**: constitution VIII scoping without schema drift from §10; FR-023.

## R11 — Audit (FR-019)

- **Decision**: registry entries (`audit.registry.ts`): `dental-chart` → `dental_chart` (so the nested
  `POST /patients/:id/dental-chart` resolves to *create dental_chart*), `dental-charts` → `dental_chart`,
  `teeth` → `tooth_record`, `conditions` → `tooth_condition` (nested `POST /teeth/:id/conditions`),
  `tooth-conditions` → `tooth_condition`; `ENTITY_TYPES` is de-duplicated. Side-effect writes made by
  hooks (auto chart creation, tooth-procedure sync, conditions resolved by a procedure) call
  `auditService.record` directly from `dental.service.ts` with the acting user and a description
  naming the triggering encounter/procedure. The manual `POST /patients/:id/dental-chart` is audited
  **only** by the middleware — `ensureChart` takes a `source: 'http' | 'hook'` argument and records its
  own entry only for `hook`, so every chart creation yields exactly one *create dental_chart* entry.
  None are `sensitiveRead` (the patient read is already
  recorded, and all dental reads are sub-resource GETs the resolver ignores).
- **Rationale**: middleware only sees the HTTP resource; the side effects happen under encounter/procedure
  URLs and would otherwise be invisible in the dental entity's history.

## R12 — Odontogram UI

- **Decision**: feature components in `client/src/components/dental/`: `Odontogram.tsx` (inline SVG,
  two arches, each tooth a `<g role="button" tabIndex={0}>` with Enter/Space handling and an
  `aria-label` from `t()`, five surface polygons coloured with token utilities `fill-danger`,
  `fill-warning`, `fill-success`, `fill-surface`, `stroke-border`, status glyphs for missing/implant/
  impacted/unerupted, a dot marker for non-cancelled procedures), `ToothPanel.tsx` (DetailCard + Table
  of conditions + Table of procedure history + status Select), `ConditionDialog.tsx` (Modal),
  `ChartSettingsDialog.tsx` (notes + type), and a label-mode `Toggle` persisted in `localStorage`
  (`dental.labelMode`, try/catch). The SVG root carries `dir="ltr"` so Arabic never mirrors the anatomy.
  Surfaces are drawn buccal-top/lingual-bottom, mesial toward the midline. Mounted in `PatientProfile`
  (section gated by `can('dental_chart','read')`) and in the Encounter page as a *Dental chart* Modal
  where new conditions carry the encounter id. `ProcedureDialog` gains material, shade and a
  *Resolves conditions* Checkbox list when a tooth is picked and the user can write the chart.
- **Rationale**: no new primitive is needed (Modal, DetailCard, Table, Select, Toggle, Checkbox, Badge,
  EmptyState exist); SVG `<g>` avoids the forbidden raw `<button>` in `components/`; token fills pass
  `tokens.test.ts`.
- **Alternatives**: a third-party odontogram library (new dependency, no RTL/token control); a CSS grid
  of `Button`s (cannot draw per-surface state).
