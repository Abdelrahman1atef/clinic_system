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
- **Superseded in part by R13** (odontogram drawing) — layout, markers and accessibility above still hold.

## R13 — Odontogram drawing adopted from react-odontogram (post-merge redesign)

- **Decision**: `Odontogram.tsx` ports react-odontogram 0.6.0's occlusal-view arch (MIT © biomathcode):
  one quadrant of eight anatomical crowns (outline, shading, highlight lines) in
  `components/dental/toothShapes.ts`, mirrored into four quadrants on a 409×694 arch. Each crown
  carries derived geometry — centre, `outward` (buccal) and `mesial` unit vectors, `bounds`, a zone
  `radius` — so the five surface zones (`zonesFor`) are oriented along the arch and clipped to the
  crown outline. Deciduous teeth use slots 1–5 (inner ring on mixed charts, compact arch on child charts).
- **Rationale**: the library's crowns are what users recognise as a dental chart; installing it was
  rejected because it colours only whole teeth (FR-020 needs per-surface state) and keeps selection
  internal (our panel needs controlled selection).
- **Alternatives**: `npm install react-odontogram` (see above); hand-drawn schematic squares (the
  first implementation — rejected by users as not tooth-like).

## R14 — Surface picker drawing and orientation (FR-024, clarifications 1–2)

- **Decision**: new feature component `components/dental/SurfacePicker.tsx` renders the tooth's own
  crown from `toothShapes.ts`, enlarged (≈200 px), with one clickable zone per surface valid for the
  tooth (`surfacesFor`), zones built by the same `zonesFor` used on the odontogram and clipped to the
  outline. The crown is rotated so `outward` points up (B on top, L at the bottom); for quadrants 2
  and 3 it is then mirrored horizontally. Because every quadrant is a mirror of quadrant 1, this puts
  M toward the midline exactly as on the chart: right for the patient's right-hand teeth (Q1/Q4),
  left for the left-hand teeth (Q2/Q3). Lower teeth are shown upright (not flipped), keeping their
  mesial side. Letters are drawn outside the transformed group (never mirrored) at fixed display
  positions; each zone has a `<title>` with the translated full name. Shared geometry (`zonesFor`,
  quadrant/slot from the FDI code) moves from `Odontogram.tsx` to `components/dental/geometry.ts`.
- **Rationale**: one geometry source guarantees the picked zone is the one that lights up on the
  chart; the rotation is computed from data (`atan2` of `outward`), not per-tooth constants.
- **Alternatives**: a generic square surface map (rejected in clarification 1); fixed M-left layout
  (rejected in clarification 2 — wrong-side risk).

## R15 — Zone interaction, whole tooth and accessibility

- **Decision**: each zone is `<polygon role="button" tabIndex={0} aria-pressed aria-label={full name}>`
  toggled by click, Enter or Space (as on the odontogram — no raw `<button>`, constitution IV). A kit
  `<Button variant="secondary" aria-pressed>` labelled *Whole tooth* sits beside the drawing: pressed
  whenever the value is `[]` (then the whole crown is highlighted), clicking it clears the value, and
  it is inert while already pressed. A one-line summary under the drawing names the selection
  ("Selected: Mesial, Occlusal" / "Whole tooth"). Selection colour is `primary`; the value is emitted
  in canonical order (M, O, D, B, L, I) so requests stay stable.
- **Rationale**: the stored contract is unchanged (empty list = whole tooth, R5); the button makes
  that meaning visible (clarification 3) without a switch that could be "off" with nothing selected.
- **Alternatives**: kit `Toggle` (a switch that cannot be turned off is confusing); implicit empty
  selection with a hint (rejected in clarification 3).

## R16 — Existing conditions under the selection (clarification 5)

- **Decision**: the picker takes the tooth's conditions and tints, beneath the selection, every zone
  covered by an open (active/monitoring) condition — `fill-danger` / `fill-warning` at low opacity,
  whole-tooth conditions tinting every zone — using the odontogram's `severityForSurface` rule. When
  editing, the condition being edited is excluded from the tint (it is the selection). A small legend
  line ("Tinted = already charted") explains the tint.
- **Rationale**: prevents charting the same finding twice; same colours as the chart, distinct from
  the primary selection.
- **Alternatives**: no context (clarification option B); a text list only (option C).

## R17 — Where the picker is used (FR-024, clarification 4)

- **Decision**: (1) `ConditionDialog` replaces its surface checkboxes with the picker; (2)
  `ProcedureDialog` replaces its six surface checkboxes with the picker, shown only when the tooth
  number is valid (`isValidToothNumber`); changing the tooth drops surfaces that are not valid on the
  new tooth, clearing it clears the surfaces; the tint uses the tooth's conditions already loaded for
  *Resolves conditions* (none shown when the chart is not loaded); (3) `ConditionDialog` gains an edit
  mode (FR-025, R18).
- **Rationale**: one component, one behaviour; the server already refuses surfaces not on the tooth
  (`errors.surface_not_on_tooth`), so pruning on tooth change avoids a guaranteed 400.
- **Alternatives**: picker in *Add condition* only (clarification option B).

## R18 — Editing a condition (FR-025)

- **Decision**: `ToothPanel` shows an *Edit* action (kit `Button`, writers only) on each condition row;
  `DentalChartSection` opens `ConditionDialog` with `condition` set: type shown read-only, severity,
  description and surfaces (picker) editable, submit → `PUT /tooth-conditions/:id` with
  `{ surfaces, severity, description }` (status keeps its inline select). No server change — the
  endpoint already accepts these fields, validates surfaces against the tooth and audits the update.
- **Rationale**: reuses the add dialog and the existing, tested endpoint.
- **Alternatives**: inline row editing (cramped with a drawing); a separate edit dialog (duplication).

---

# Amendment A — chart quick wins (FR-026–FR-031, MVP spec v1.2)

Source: owner review of `ZoliQua/React-Advanced-Odontogram` (v2.6.0, MIT) on 2026-09-23. The package
is **not** embedded (single page-wide engine state, DOM-driven rendering, own global CSS and
machine-translated Arabic — incompatible with constitution III/IV and with our audited per-row data).
Only ideas are adopted: Palmer labels, whole-mouth summary, selection filters, clinical vocabulary.

## R19 — Palmer label mode (FR-026)

- **Decision**: a pure `toothLabel(tooth, mode)` in `client/src/components/dental/teeth.ts` replaces the
  inline Universal/FDI ternaries (`Odontogram.tsx` label + tooltip, `ToothPanel` title, selection card).
  Palmer is derived from `tooth.fdi`: quadrant `q = ((fdi / 10) | 0)`, position `p = fdi % 10`;
  deciduous quadrants 5–8 fold to 1–4 and `p` becomes `A`–`E`. Brackets: q1 upper-right `p┘`,
  q2 upper-left `└p`, q3 lower-left `┌p`, q4 lower-right `p┐`.
- `LabelMode` = `'universal' | 'fdi' | 'palmer'`; `readLabelMode` accepts all three (unknown → universal);
  the two-state `Toggle` becomes a kit `Select` (three options, `dental.label_mode.*`).
- **Rationale**: display-only (spec v1.2), no server change; the bracket glyphs are notation, rendered
  inside the chart's `dir="ltr"` SVG and wrapped `dir="ltr"` in HTML so they never mirror in Arabic.
- **Alternatives**: "UR6"-style text (needs translated quadrant words, not true Palmer) — rejected;
  server-provided `palmer_label` — rejected, pure display concern.

## R20 — Whole-mouth summary (FR-027)

- **Decision**: pure `summarizeChart(teeth)` in `client/src/components/dental/summary.ts` returns
  `{ present, missing, implant, impacted_unerupted, teeth_with_open, by_type: [{ condition, teeth }] }`
  (open = active or monitoring; counts teeth, not conditions; `by_type` sorted by count desc then type).
  `DentalSummary.tsx` renders it with kit `DetailCard`/`DetailRow` + `Badge` chips; an empty
  `by_type` shows `dental.summary.no_open`. Recomputed from the section's `teeth` state, so every
  reload after a write refreshes it (FR-027 "immediately").
- **Alternatives**: extend `GET /patients/:id/dental-chart` `counts` — rejected (a second fetch path for
  data the section already holds).

## R21 — Multi-select and quick filters (FR-028)

- **Decision**: the section owns `selectedIds: string[]` (single selection = one id) and
  `filters: Set<RegionFilter>`. `Odontogram` props become `selectedToothIds: string[]` and
  `onSelect(tooth, additive: boolean)`; `additive = e.ctrlKey || e.metaKey` on click and on Enter/Space.
  A plain select clears filters; an additive click toggles the id and clears filters.
- Regions (pure `inRegion(fdi, filter)` in `geometry.ts`, next to `placementOf`): `upper` q∈{1,2},
  `lower` q∈{3,4}, `ur`/`ul`/`ll`/`lr` single quadrant, `anterior` position ≤ 3, `posterior` position ≥ 4 —
  valid for both dentitions (deciduous 1–3 incisors/canine, 4–5 molars). Selection = non-missing teeth
  matching **every** active filter; toggling a filter recomputes; *Clear* empties both.
- Filter chips: kit `Button` (`variant` secondary/primary by `aria-pressed`) inside `FilterBar`, the
  same toggle-button pattern as `SurfacePicker`'s *Whole tooth* — no new primitive.
- **Alternatives**: rubber-band drag selection — rejected (poor keyboard/touch accessibility).

## R22 — Bulk condition endpoint (FR-030, §10 rule 9)

- **Decision**: `POST /api/v1/dental-charts/:id/conditions/bulk` on `dentalChartRoutes`,
  `requirePermission('dental_chart','write')`. Body `{ tooth_ids: uuid[1..52], condition, severity,
  description?, encounter_id? }` (no `surfaces` — whole tooth). Service `addConditionsBulk`:
  chart scoped by organisation (404 `dental_chart_not_found`) with its patient → `assertPatientWritable`
  → de-duplicate ids → `repo.findTeethInChart(ids, chart_id)`; any id not found in **this** chart → 404
  `tooth_not_found` → encounter link check as FR-010 → `repo.createConditionsBulk` =
  `prisma.toothCondition.createManyAndReturn` inside `$transaction` (Prisma 5.22) → `touchChart`.
  Response `201 { items: ToothCondition[] }`, message `messages.conditions_added`.
- **Audit**: the §17 middleware's path matcher (`/route/:id/sub`) does not match the four-segment
  bulk path, so the middleware records nothing for it; the service records **one `create
  tooth_condition` entry per created row** via `auditService.record` (with IP and user agent passed
  from the controller) — exactly one entry per condition, as rule 9 requires. A test asserts
  `resolveRoute('POST', '/api/v1/dental-charts/<id>/conditions/bulk')` is `null` so no double entry
  can appear if the matcher changes.
- **Alternatives**: client loops `POST /teeth/:id/conditions` — rejected (not all-or-nothing);
  `/dental-charts/:id/conditions` without `/bulk` — rejected, the v1.2 spec names `/bulk`.

## R23 — Extended condition types (FR-031)

- **Decision**: one migration `<ts>_tooth_condition_types` with
  `ALTER TYPE "ToothConditionType" ADD VALUE '<v>'` ×11 (first enum extension in the repo; PostgreSQL 15
  allows it in a migration transaction because the new values are not used in the same transaction).
  `TOOTH_CONDITION_TYPES` picks them up from `$Enums`. Client: `ToothConditionType` union +
  `CONDITION_TYPE_ORDER` (clinical grouping: caries, root caries, fracture, attrition, abrasion,
  abfraction, erosion, discoloration, calculus, pulpitis, pulp necrosis, periapical lesion, abscess,
  periodontitis, resorption, retained root, other) used by `ConditionDialog`; labels
  `dental.condition.*` en + ar.
- **Rendering**: unchanged rule — surface zones or whole tooth, coloured by status (FR-031).

## R24 — Selection card and bulk dialog (FR-029)

- **Decision**: `SelectionCard.tsx` (kit `Card`, `Badge` per tooth label, `Button` *Add condition to
  selected* for writers, *Clear selection*). `ConditionDialog` gains `bulk?: { chartId, teeth }`: title
  names the count, the `SurfacePicker` is replaced by a whole-tooth note, submit calls
  `dentalApi.addConditionsBulk`; success → section reloads the teeth, clears the selection.
- Field errors from the bulk endpoint map through `useFieldErrors` like the single form.

## R25 — Tests

- Server: `tests/dental/conditions-bulk.test.ts` (happy path + encounter link, dedupe, 1..52 bounds,
  foreign chart tooth → 404 all-or-nothing, inactive patient 409, not-linkable encounter 400, audit
  rows = N, middleware `resolveRoute` null); `tests/rbac/matrix.test.ts` + bulk route;
  `tests/dental/conditions.test.ts` accepts a v1.2 type (e.g. `calculus`).
- Client: `teeth.test.ts`-style unit tests for `toothLabel` (all 52) and `inRegion`; `summary.test.ts`;
  `Odontogram.test.tsx` (multi-select via ctrl-click/ctrl-Enter, several `aria-pressed`); new
  `DentalChartSection.test.tsx` (filters, selection card, bulk dialog payload, label-mode Select
  persistence); `ConditionDialog.test.tsx` bulk mode.

# Amendment B — procedure kinds drawn on the chart (FR-032–FR-040, MVP spec v1.2)

Source: MVP spec v1.2 (§10 Dental Procedure Kinds, `ToothProcedure.kind`, `dental.kind`, rules 7–8;
§12 `Service.dental_kind`), already on `master`. Planned work on the chart (§11 rule 11) stays with 011.

## R26 — Kind storage (FR-032)

- **Decision**: Prisma enum `DentalProcedureKind` with the 13 v1.2 values in spec order; column
  `tooth_procedures.kind DentalProcedureKind NOT NULL DEFAULT 'other'` and nullable
  `services.dental_kind DentalProcedureKind`. Constants `DENTAL_PROCEDURE_KINDS` in
  `dental.constants.ts` (server) and in `components/dental/work.ts` (client, same order).
- **Rationale**: typed enum per constitution VI; the kind belongs to the tooth entry as §10 says (a
  procedure without a tooth has none); NOT NULL + default keeps every existing row valid.
- **Alternatives**: a `kind` column on `procedures` — rejected (not in §10; meaningless without a tooth);
  free-text — rejected (drawing and rule 8 need a closed set).

## R27 — Kind derivation and the `dental` object (FR-033)

- **Decision**: in `reconcileProcedure`, `kind = dental.kind ?? existing?.kind ?? serviceKind ?? 'other'`,
  where `existing` is the procedure's tooth-procedure row (also when soft-removed — restoring keeps its
  kind) and `serviceKind` is `services.dental_kind` of `procedure.service_id` (new
  `repo.findServiceKind`). `ProcedureContext` gains `service_id` and `status` so the dental module never
  reads the procedures table itself.
- **Keep-when-absent**: when the request carries no `dental` object at all, the stored `kind`,
  `material`, `shade` and `notes` are kept (today they are overwritten with null — e.g. a status-only
  `PUT /procedures/:id { status: 'cancelled' }` wipes material/shade). When `dental` is present,
  material/shade/notes keep their v1.1 meaning (absent key → null) and `kind` is optional (absent →
  keep/derive as above).
- **Client**: the procedure dialog always sends `dental` (with `kind`) whenever a tooth number is set,
  so clearing material/shade from the form still works.
- **Alternatives**: re-derive the kind from the service on every save — rejected (overwrites the doctor's
  choice on unrelated edits); require `dental.kind` — rejected (breaks API clients and the §10 fallback).

## R28 — Extraction / implant status rule (FR-039, §10 rule 8)

- **Decision**: after the upsert, the entry has **landed** when there was no row before, the row was
  soft-removed, its tooth changed, or its kind changed. If it landed, the procedure is not `cancelled`
  and `STATUS_BY_KIND[kind]` exists (`extraction → missing`, `implant → implant`), and the tooth's
  status differs, then `repo.updateTooth(tooth.id, { status })` and `auditService.record({ action:
  'update', entity_type: 'tooth_record', entity_id: tooth.id, description: 'procedure:<id>', changes:
  { status: { before, after } } })`; the chart is touched as for every reconcile.
- **Why "landed"**: re-saving an extraction to fix its notes must not flip a tooth the dentist has
  since corrected by hand (spec: never reverted automatically, and never re-applied by unrelated edits).
- **No revert**: cancelling, re-kinding or moving never restores the old status (mirrors rule 5).
- **Authorisation**: part of the procedure write (provider-only per 009); no `dental_chart:write` check
  (FR-039) — unlike `resolves_condition_ids`, the doctor is recording a performed act, not editing the chart.
- **Inactive patient**: applied as well (edge case: the procedure was performed on an already-open encounter).
- **Alternatives**: apply in the before-hook — rejected (would change the tooth before the procedure
  commits); a DB trigger — rejected (audit trail and layering).

## R29 — Service catalogue and seed (FR-034)

- **Decision**: `GET /services` items gain `dental_kind` (kind or `null`); no write route (013).
  `scripts/seed.ts` `DEFAULT_SERVICES` gain `dental_kind`: *Dental cleaning (scaling)* → scaling,
  *Composite filling* → filling, both *Root canal treatment* → root_canal, *Tooth extraction (simple)* and
  *Surgical extraction* → extraction, *Consultation* / *Periapical X-ray* → none; new services *Porcelain
  crown* (crown, 90 min, 1500.00), *Bridge unit* (bridge_abutment, 90 min, 1400.00), *Dental implant*
  (implant, 120 min, 5000.00), *Fissure sealant* (sealant, 15 min, 150.00). Existing rows found by
  name get `dental_kind` only when it is null (idempotent, never overwrites, never duplicates).
- **Rationale**: pre-fill needs catalogue data before 013 exists; name matching is how the seed already
  finds its services.

## R30 — Migration and back-fill (FR-040)

- **Decision**: `<ts>_dental_procedure_kinds/migration.sql` generated by `prisma migrate dev
  --create-only`, then hand-extended with two data steps:
  1. `UPDATE services SET dental_kind = … WHERE dental_kind IS NULL AND name IN (…)` — the R29 mapping
     for the default services already present on existing databases;
  2. `UPDATE tooth_procedures tp SET kind = s.dental_kind FROM procedures p JOIN services s ON
     s.id = p.service_id WHERE tp.procedure_id = p.id AND s.dental_kind IS NOT NULL AND tp.kind = 'other'`.
  No tooth status is touched (FR-040). Fresh databases: both steps are no-ops and the seed sets kinds.
- **Verification**: `prisma migrate diff` against the shadow DB (no drift), row counts before/after on
  the dev DB, and P-00001's existing *Composite filling* on tooth 14 reads `filling`.
- **Alternatives**: back-fill in the seed — rejected (seed is optional in production; the data fix
  belongs to the schema change that introduces it).

## R31 — Teeth payload and history (FR-036)

- **Decision**: `listTeeth` includes `procedures: { where: { deleted_at: null, procedure: { status:
  { not: 'cancelled' } } }, select: { id, kind, surfaces }, orderBy: { performed_at: 'asc' } }`;
  `procedure_count` becomes `procedures.length` (same meaning, `_count` dropped). History items and the
  procedure response's `dental` object gain `kind`.
- **Alternatives**: a separate `/dental-charts/:id/work` endpoint — rejected (a second fetch for data the
  teeth list already joins; §10 lists no such endpoint).

## R32 — Drawing existing work (FR-037, contract odontogram-work.md)

- **Decision**: pure `workOf(tooth)` in `components/dental/work.ts` folds `tooth.procedures` into
  `{ fill: Set<surface> | 'whole' | null, ring, veneer, pulp, pontic, bridge, generic, kinds }`, applying
  the missing-tooth rule (missing → only `pontic`/`bridge` and the pontic's `ring`); `ring` ← crown,
  implant, bridge_abutment **and** bridge_pontic (MVP §10); `generic` only when the tooth has work but
  no drawn kind. `Crown` draws, in the crown's own frame (so every quadrant mirror orients it):
  restoration fill = the surface zones (`ZONES`) clipped to the outline, `fill-accent` at 0.55 opacity,
  **under** the condition zones; ring = the outline scaled ×1.14 about the centre, `stroke-accent`;
  veneer = a quadratic arc along the buccal edge (`pointOn(±0.7r, 0.95r)` via `pointOn(0, 1.2r)`),
  `stroke-accent` width 3; pulp = a hollow circle r 5 at the centre, `stroke-accent`; pontic = the
  outline filled `fill-accent-soft` + `stroke-accent`, no missing cross, full opacity, plus the ring; `generic` keeps
  today's `fill-primary` dot.
- **Connectors**: `bridgeConnectors(teeth)` pairs anatomically adjacent teeth of the same arch and ring
  (upper: 1-8…1-1 then 2-1…2-8; lower: 4-8…4-1 then 3-1…3-8; deciduous positions 1–5 likewise) when
  both carry a bridge kind; drawn at arch level **on top of** the crowns as a round-capped `stroke-accent`
  bar (width 5, `pointer-events-none`) over the middle half of the segment between the two centres
  (`mirror`/`toInner` as for labels). The first design drew a full line *under* the crowns, but
  neighbouring crowns touch, so it was invisible — found in the quickstart walk-through.
- **Tooltip / legend**: the `<title>` appends the tooth's kinds in kind order (`dental.procedure_kind.*`);
  the legend adds restoration, crown, veneer, root canal, pontic and bridge swatches (token utilities).
- **Colour**: `accent` (slate) — distinct from danger/warning (findings), primary (selection/generic
  marker) and info (implant status); the conventional grey of restorations.
- **Alternatives**: side/root view for canals — rejected (occlusal chart only, spec assumption);
  `procedure_count` marker kept for everything — rejected (FR-037).

## R33 — Procedure dialog (FR-035)

- **Decision**: draft gains `kind` (new: `other`; edit: `procedure.dental?.kind ?? 'other'`); choosing a
  service sets `kind = service.dental_kind ?? 'other'` alongside name/price; a kit `Select`
  (`dental.procedure_fields.kind`, 13 options in kind order) sits with material/shade once a **valid**
  tooth is entered; a one-line hint appears for extraction ("the tooth will be marked missing") and
  implant. Submit sends `dental: { kind, material, shade, resolves_condition_ids }` whenever a tooth
  number is set.

## R34 — Summary by kind (FR-038)

- **Decision**: `summarizeChart` adds `by_kind: { kind, teeth }[]` over `DRAWN_KINDS` (filling, sealant,
  inlay_onlay, crown, veneer, root_canal, post_core, implant, bridge_abutment, bridge_pontic) using
  `workOf` (so the missing-tooth rule matches the drawing), counting teeth, sorted by count then kind
  order; `DentalSummary` shows an *Existing work* row of `Badge` chips (`dental.summary.no_work` when empty).

## R35 — Tests

- Server `tests/dental/procedure-kinds.test.ts`: `dental.kind` stored; service kind used when omitted;
  `other` fallback; edit without kind keeps it, with kind replaces it; status-only cancel keeps
  kind/material/shade; invalid kind 400; teeth list `procedures` excludes cancelled and cleared entries;
  history and procedure response carry `kind`; `GET /services` returns `dental_kind`.
- Server `tests/dental/status-rule.test.ts`: extraction → missing with one `update tooth_record` audit
  entry (before/after); implant from missing → implant; already missing → no entry; move to another
  tooth updates only the new tooth; re-kind other → extraction applies; cancel does not revert; a
  notes-only re-save after a manual status reset does not re-apply; other kinds never change status.
- Client `work.test.ts`: every kind's flags, whole-tooth fill, missing rule, generic marker rule,
  connectors (same quadrant, across the midline, never across arches or dentitions, gap breaks).
  `Odontogram.test.tsx`: `data-work` layers per kind, connector count, legend entries, tooltip kinds.
  `summary.test.ts`: `by_kind`. `Encounter.test.tsx`: kind pre-filled from the service, sent as
  `dental.kind`, hint for extraction. `DentalChartSection.test.tsx`: summary shows existing work.
