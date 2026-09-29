---
description: "Task list for 016 advanced dental chart"
---

# Tasks: Advanced Dental Chart

**Input**: Design documents in `specs/016-advanced-dental-chart/`: plan.md, spec.md (clarified 2026-09-29),
research.md (R1–R16), data-model.md, contracts/ui.md, contracts/preferences.md and quickstart.md. MVP spec v1.9 is
commit `405c901`.

**Tests**: required (constitution IX). Write each story's tests first and see them fail. The existing Basic chart
tests must pass **unchanged** (SC-005). A refactor task that needs to edit them is wrong.

**Organization**: by the spec's user stories. US1 (P1) and US2 (P1) are the chart, US3 (P2) the picker and US4
(P2) children/mixed. The FR or research decision follows each task in brackets.

**Constraints**:
- **Nothing from the `dental-chart/` prototype is imported or copied.** It is a UX reference only (spec *Source*).
- All UI text goes through `t()`, with keys in `client/public/locales/en/translation.json` **and** `…/ar/…`.
- Only `components/ui` primitives and token classes are used (`fill-*`, `stroke-*`, `bg-*`); no hex, `rgb()`, default
  palette classes or raw `<button>`/`<input>`. Teeth are `<g role="button">`, as in Basic.
- The chart itself is always `dir="ltr"` (MVP §10 *Chart Styles*).
- No server route, schema or permission changes. The only server edit is T006.
- One server Jest run at a time (`npx jest --runInBand --forceExit`).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Baseline:
  - On this branch run `cd client && npm test` and `cd server && npx jest --runInBand --forceExit tests/users/preferences.test.ts`; both must be green.
  - Run `cd client && npm run build` and save the emitted chunk list in the scratchpad, for the bundle check in T041.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the artwork, the preference, the locale keys and a behaviour-preserving split of the Basic renderer.
Every story depends on this phase.

- [X] T002 Extraction script `client/scripts/extract-side-teeth.mjs` (Node ESM, not imported by the app) [R1–R3]:
  - **Input**: `--src <dir>` reads local files; by default it fetches
    `https://cdn.jsdelivr.net/gh/ZoliQua/React-Advanced-Odontogram@v2.5.0/src/assets/teeth-svgs/measured/{11,12,13,14,15,16,17,31,46}.svg`
    with Node `fetch`. It parses with `jsdom` (existing devDependency) using `new JSDOM(svg, { contentType: 'image/svg+xml' })`.
  - **Layers**:

    | Kind | Layer ids |
    |---|---|
    | Required | `tooth-base`, `tooth-healthy-pulp` (plus `-1`/`-2` when present) |
    | Optional | `tooth-radix`, `endo-filling`, `endo-metal-pin`, `granuloma-outside`, `abscess`, `caries-root`, `calculus`, `zircon-crown`, `zircon-veneer`, `implant-base` |
    | Primary (optional) | `milktooth-base`, `milktooth-healthy-pulp` |

    For each layer, collect the `d` of every `path` inside it. Convert `polygon`/`polyline`/`rect`/`circle`/`ellipse`/`line`
    with fixed formulas.
  - **Fail with a clear message** when a collected element or an ancestor inside the layer has a `transform`, or a
    required layer is missing.
  - **Clean-up**: round every number in `d` to 1 decimal with a regex. Drop styles, fills, ids and gradients.
  - **Frame values per template**:
    - `width`/`height` from the `viewBox`;
    - `cejY = height − CEJ_Y[key]`, using the CEJ table in research R2, copied into the script with a citation to
      upstream `src/anatomy/measured.ts` and a pinned commit;
    - `mesialSign`: +1 when the first `M x,…` of `caries-mesial` is right of that of `caries-distal`, otherwise −1.
  - **Output**: a deterministic `client/src/components/dental/anatomical/toothSideShapes.ts`, stable key order, with:
    - a `/*! @license MIT … Copyright (c) 2026 Zoltán Dul … */` header naming the repo, the tag and the resolved
      commit SHA;
    - the `SideArt` interface, `SIDE_TEMPLATES`, `SIDE_TEMPLATE_OF` for FDI 11–18, 21–28, 31–38, 41–48, 51–55,
      61–65, 71–75 and 81–85 (mapping in research R3), `PRIMARY_FALLBACK_SCALE = 0.8` and `SIDE_SOURCE`.
  - **Report**: bytes per template, which templates lack milk art, and the total. Exit non-zero when the total is
    over 160 000 bytes.
- [X] T003 Run T002 and commit the generated `client/src/components/dental/anatomical/toothSideShapes.ts`.
  - Paste the script's report (sizes, milk-art fallbacks, SHA) into `specs/016-advanced-dental-chart/research.md`
    under R1 as "Extraction run".
  - The file passes `npm run lint` and `tsc -b`.
- [X] T004 [P] Artwork integrity test `client/src/test/components/dental/toothSideShapes.test.ts` [R16]:
  - every FDI in the four permanent and four deciduous ranges maps to a template;
  - every `SideArt` has a non-empty `outline` and `pulp`;
  - no path contains `#`, `rgb` or `url(`;
  - `0.25·height < cejY < 0.75·height`;
  - `mesialSign` is ±1;
  - each deciduous FDI resolves to `primary` art or is listed as a fallback;
  - `SIDE_SOURCE.license === 'MIT'`.
  - `client/public/licenses/THIRD_PARTY_NOTICES.txt` (read with `fs`) names both `react-odontogram` and
    `React-Advanced-Odontogram`, and contains `MIT License` twice (FR-026, after T005).
- [X] T005 [P] Licence notices [R14, FR-026]:
  - Create `client/public/licenses/THIRD_PARTY_NOTICES.txt` with the full MIT texts of react-odontogram 0.6.0
    (© Pratik Sharma / biomathcode, used by `toothShapes.ts`) and React-Advanced-Odontogram (© 2026 Zoltán Dul, used
    by `anatomical/toothSideShapes.ts`), each with its repository URL.
  - Add one line to the header comment of `client/src/components/dental/toothShapes.ts` pointing to the notices file.
- [X] T006 [P] Server preference [R10, contracts/preferences.md]:
  - In `server/src/modules/user/user.constants.ts` add `chart_style: ['basic', 'advanced']` to `PREFERENCE_VALUES`.
  - Extend `server/tests/users/preferences.test.ts`:
    - `PATCH { chart_style: 'advanced' }` → 200 and stored;
    - `'fancy'` and `1` → 400 with a field error on `chart_style`;
    - `null` removes the key;
    - the login payload includes it;
    - one audit entry with a per-key diff (reuse the existing helper).
- [X] T007 [P] Chart contract types and client preference [R9, R10]:
  - Create `client/src/components/dental/chartView.ts` with `ChartStyle`, `CHART_STYLES`, `WorkView` (moved from
    `Odontogram.tsx`; re-export it there for compatibility), `ChartSelectExtra` and `ChartViewProps` (contracts/ui.md
    §1).
  - In `client/src/preferences/store.ts`:
    - import `WorkView` from `chartView.ts`;
    - add `chart_style?: ChartStyle`, `PREFERENCE_VALUES.chart_style = CHART_STYLES` and
      `PREFERENCE_DEFAULTS.chart_style = 'basic'`.
  - Extend `client/src/test/preferences/store.test.ts`: the default is `basic`; an unknown stored value reads as
    `basic`; `setPreference('chart_style', 'advanced')` updates subscribers.
- [X] T008 [P] Locale keys (contracts/ui.md §6) in `client/public/locales/en/translation.json` and
  `client/public/locales/ar/translation.json`:
  - `dental.chart_style.{title,basic,advanced}`
  - `dental.legend.{canal,post,implant_fixture,apex_lesion,retained_root}`
  - `dental.picker.{open,title_single,title_multiple,confirm,back,selected,none,hint_single,hint_multiple,loading}`
  - `dental.picker.dentition.{permanent,deciduous,mixed}`

  `client/src/test/locales.test.ts` must stay green.
- [X] T009 Refactor with no behaviour change: create `client/src/components/dental/chartText.ts` [R9]:
  - Move `toothTooltip({ tooth, label, work, planned, docCount }, t)` and `toothAria(label, status, t)` out of
    `Crown` in `client/src/components/dental/Odontogram.tsx`; `Crown` calls them.
  - The Basic tests (`Odontogram.test.tsx`, `DentalChartSection.test.tsx`) pass unchanged.
- [X] T010 Refactor with no behaviour change: create `client/src/components/dental/useToothActivation.ts` [R9,
  contracts/ui.md §1]:
  - It returns `{ onClick, onKeyDown }` for a tooth.
  - Click, Enter and Space call `onSelect(additive = ctrl||meta, extra)`, where `extra = { range: true }` when Shift
    is held.
  - `Crown` in `Odontogram.tsx` uses it.
  - Make `OdontogramProps` an alias of `ChartViewProps`, and pass the optional third argument through.
  - The Basic tests pass unchanged.
- [X] T011 Refactor with no behaviour change: create `client/src/components/dental/ChartLegend.tsx` [R9]:
  - Move `Legend` out of `Odontogram.tsx`, with props `{ style: ChartStyle; showPlanned; showDocs }`.
  - `basic` gives today's items in today's order.
  - `advanced` adds `canal`, `post`, `implant_fixture`, `apex_lesion` and `retained_root`, each with a `data-legend`
    key and a token-only swatch.
  - `Odontogram` renders `<ChartLegend style="basic" …/>`. The Basic tests pass unchanged.

**Checkpoint**: artwork generated and checked, the preference accepted on both sides, and every existing client
test green with no test edits.

---

## Phase 3: User Story 1 — See the mouth as teeth with roots (Priority: P1) 🎯 MVP

**Goal**: an *Advanced* style, chosen per user from the toolbar, that draws each tooth as a side view with roots
plus a five-surface top view, carrying all Basic data plus root-level detail.

**Independent Test**: spec US1. The reference chart (quickstart) shows every item in Advanced, Basic is unchanged,
and the choice persists.

### Tests for User Story 1 (write first)

- [X] T012 [P] [US1] `client/src/test/components/dental/work.test.ts` [R8]:
  - `workOf`: `canal` for `root_canal` and `post_core`; `post` only for `post_core`; `implant` for `implant`.
  - The same for `plannedWorkOf`.
  - The existing fields are unchanged for every kind.
- [X] T013 [P] [US1] `client/src/test/components/dental/anatomicalLayout.test.ts` [R4, R5]:
  - `columnOf`: 18→0, 11→7, 21→8, 28→15, 48→0, 38→15.
  - An adult chart has bands `upper-permanent`, `lower-permanent` in column order 18…28 / 48…38.
  - Transforms: none for q1, `scale(-1,1)` for q2, `scale(-1,-1)` for q3, `scale(1,-1)` for q4.
  - Reading order is upper left→right, then lower left→right.
  - The cross M zone is on the midline side for one tooth of each quadrant.
- [X] T014 [P] [US1] `client/src/test/components/dental/chartContract.test.tsx`: one
  `describe.each([['basic', Odontogram], ['advanced', AnatomicalChart]])` suite over `adultTeeth` from `fixtures.ts`
  [FR-008, FR-013, FR-015, SC-001]:
  - 32 teeth render as `role="button"`;
  - labels in Universal, FDI and Palmer;
  - click → `onSelect(tooth, false)`, Ctrl+click → `true`, Enter and Space work;
  - `aria-pressed` follows `selectedToothIds`, and the accessible name equals `toothAria(...)`;
  - the root has `dir="ltr"` with i18n in `ar`;
  - an active condition on MO tints `[data-surface="M"]` and `[data-surface="O"]` with `fill-danger`, and a monitored
    one uses `fill-warning`; a whole-tooth condition tints the whole crown;
  - `[data-work="fill"]` for a filling, and `[data-connector]` between bridge neighbours;
  - `[data-planned]` present only for `view` `planned`/`both` with `showPlanned`;
  - `[data-marker="docs"]` and `[data-legend="docs"]` with `markedTeeth`;
  - a missing tooth is crossed.
- [X] T015 [P] [US1] `client/src/test/components/dental/AnatomicalChart.test.tsx` [FR-009–FR-012, R8], Advanced
  only:
  - Work:
    - `root_canal` → `[data-work="canal"]`;
    - `post_core` → `canal` + `post`;
    - status `implant` or kind `implant` → `[data-work="implant"]` and no root outline;
    - `crown`/`bridge_abutment` → `cap`;
    - `veneer` → `veneer`;
    - `bridge_pontic` on a missing tooth → `pontic` without a cross.
  - Conditions:
    - `periapical_lesion` → one `[data-condition-glyph="apex"]`;
    - `abscess` → `apex`;
    - `pulpitis` → `pulp`;
    - `root_caries`/`calculus` → `neck`;
    - `resorption` → `root`;
    - `retained_root` → `radix` with a ghost crown.
  - Statuses: `impacted` → `data-status="impacted"`, with a transform shifted toward the root.
  - Planned: a planned `crown` → `[data-planned="cap"]`; a planned `implant` on a missing tooth →
    `[data-planned="implant"]`.
  - Legend: the Advanced legend items are present.
  - Edge case: `retained_root` plus a recorded `crown` on the same tooth draws both `radix` and `cap`.
  - Clicking `[data-cross-surface="D"]` calls `onSelect(tooth, false, { surface: 'D' })`.
  - `compact` hides the legend.
- [X] T016 [P] [US1] `client/src/test/components/dental/DentalChartSection.test.tsx` [FR-001, FR-002, FR-027]:
  - A `SegmentedControl` named `chart_style` shows `Basic` selected by default, and the Basic `odontogram` test id
    renders.
  - Choosing *Advanced* calls `setPreference('chart_style', 'advanced')`, then `findByTestId('anatomical-chart')`
    appears (lazy load).
  - With the preference preset to `advanced`, the section renders Advanced directly.

### Implementation for User Story 1

- [X] T017 [US1] `client/src/components/dental/work.ts` [R8]:
  - Add `canal`, `post`, `implant` (booleans) to `ToothWork`, `NONE`, `PlannedWork` and `NO_PLANNED_WORK`.
  - Set `canal` for kinds `root_canal`/`post_core`, `post` for `post_core`, `implant` for `implant`.
  - Existing fields and `DRAWN_KINDS` are unchanged.
- [X] T018 [US1] `client/src/components/dental/anatomical/layout.ts` [R4, R5, data-model § Layout]:
  - `columnOf(fdi)` and `readingOrderOf(teeth)` live in the art-free `client/src/components/dental/teeth.ts`, so the
    picker never pulls artwork out of the lazy chunk (FR-027). `readingOrderOf` orders band by band from top to
    bottom (upper permanent, upper deciduous, lower deciduous, lower permanent), then by column from left to right.
    `layout.ts` imports both.
  - `COL_W = 44`, `quadrantTransformFor(quadrant)` (module-level map).
  - `layoutChart(teeth): ChartLayout`: upper-permanent and lower-permanent bands for now (US4 adds the deciduous
    ones); side row, cross row (crown side, next to the occlusal plane) and label row (root side) per band;
    `width`/`height`.
  - Pure functions only, with no React.
- [X] T019 [US1] `client/src/components/dental/anatomical/zones.ts` [R6, R7]:
  - `CROSS_SIZE = 28`.
  - `crossZones(front: boolean)`: polygon points for B (side-view side), L (occlusal-plane side), M (+x), D, and O
    or I in the quadrant-1 frame.
  - `sideZones(art: SideArt, front: boolean)`: M/D thirds, the O/I band (tip to 20% of the crown height) and B (the
    rest of the crown), in the template frame, honouring `mesialSign`.
- [X] T020 [US1] `client/src/components/dental/anatomical/SideTooth.tsx` [R8, contracts/ui.md §3], `React.memo`.
  - **Structure**: one `<g role="button" tabIndex={0} aria-pressed aria-label data-tooth-number data-template
    data-band data-column>` with `<title>` from `chartText`, and activation from `useToothActivation`.
  - **Transformed art group**:
    - `tooth-base` outline: `fill-surface`, `stroke-text-faint`, hover `fill-primary-soft`; selected `stroke-primary`,
      width 3.
    - Condition side zones clipped by the template outline `clipPath`.
    - The glyph layers of R8 (`pulp`, `apex`, `neck`, `root`, `radix`).
    - Work layers `fill`/`cap`/`veneer`/`canal`/`post`/`implant`/`pontic`, and the generic marker.
    - The planned layer with the same shapes (`fill-primary-light stroke-primary`, `strokeDasharray="4 3"`).
    - Statuses: missing at opacity 0.4 with a cross over the crown; impacted/unerupted dashed `6 5` and translated
      toward the root by 35% of the crown height.
    - The documents glyph at the root-end corner.
  - **Top-view cross group**: zones with condition/fill/planned tints. Each zone is a click target that calls
    `onSelect(tooth, additive, { surface })`.
  - **Label**: an untransformed `<text>` on the root side, `fill-primary font-semibold` when selected.
  - **Implant**: the tooth outline is drawn clipped to the crown region, plus `implant` art in
    `fill-info-bg stroke-info`.
  - **Pontic**: crown region only, `fill-accent-soft`.
- [X] T021 [US1] `client/src/components/dental/anatomical/AnatomicalChart.tsx` (default export) [R5, R9, R13]:
  - **Container**: `<div dir="ltr" data-testid="anatomical-chart">`, then an `overflow-x-auto` wrapper, then
    `<svg className="h-auto w-full min-w-[640px] select-none" role="group" aria-label={t('dental.section_title')}>`.
  - **`<defs>`**: one outline, crown-region and root-region `clipPath` per template, with ids from `useId()`.
  - **Contents**:
    - the midline and the `dental.patient_right` / `dental.patient_left` texts;
    - bands from `layoutChart`;
    - bridge connectors from `bridgeConnectors` / `plannedBridgeConnectors`, drawn as a bar at mid-crown between
      adjacent columns (`data-connector`, `data-planned-connector`);
    - `ChartLegend style="advanced"` unless `compact`.
  - **Props**: `ChartViewProps`.
- [X] T022 [US1] `client/src/components/dental/ToothChart.tsx` [R9, contracts/ui.md §2]:
  - `style` prop, or `usePreference('chart_style')`.
  - `basic` renders `<Odontogram>`.
  - `advanced` renders `<Suspense fallback={<Skeleton variant="block" className="h-64" />}>` around
    `lazy(() => import('./anatomical/AnatomicalChart'))`.
  - `AnatomicalChart` and `toothSideShapes` are imported nowhere else.
- [X] T023 [US1] `client/src/components/dental/DentalChartSection.tsx` [FR-001, contracts/ui.md §4]:
  - Render `<ToothChart …>` with the same props in place of `<Odontogram>`.
  - Add the `SegmentedControl` (`name="chart_style"`, `size="sm"`, options from `CHART_STYLES`,
    `dental.chart_style.*`) after the work view. It calls `setPreference('chart_style', v)`.
  - Wrap `selectTooth` in `useCallback`.
  - T012–T016 now pass.

**Checkpoint**: US1 is independently demonstrable (quickstart steps 1–3 and 5).

---

## Phase 4: User Story 2 — Work on the Advanced chart exactly like the Basic one (Priority: P1)

**Goal**: every Basic interaction works on Advanced and saves the same data. A top-view surface click pre-fills
*Add condition*.

**Independent Test**: spec US2. The Basic acceptance walk on Advanced gives the same saved data.

### Tests for User Story 2 (write first)

- [X] T024 [P] [US2] `client/src/test/components/dental/DentalChartSection.test.tsx`, with the preference preset
  to `advanced` [FR-015, FR-016]:
  - Selecting teeth: a click opens `ToothPanel`; Ctrl+click on three teeth shows `SelectionCard` with *Add condition
    to selected* and *Set status*; the region filter *Upper* selects the upper teeth.
  - Saving: after a mocked save, the selection stays.
  - Keyboard: Enter on a focused tooth selects it.
  - Surface hint:
    - clicking `[data-cross-surface="D"]` on 37, then *Add condition*, opens `ConditionDialog` with D ticked;
    - selecting another tooth clears the hint;
    - *Edit* on an existing condition ignores the hint.
- [X] T025 [P] [US2] `client/src/test/components/dental/ConditionDialog.test.tsx`:
  - `initialSurfaces={['D']}` in single-tooth add mode starts with D selected in `SurfacePicker`, and it can be
    unticked.
  - It is ignored in edit and bulk modes.

### Implementation for User Story 2

- [X] T026 [US2] `client/src/components/dental/ConditionDialog.tsx` [R11]:
  - Add the optional `initialSurfaces?: string[]` prop, used as the initial surfaces only when adding for one tooth.
  - It is reset each time the dialog opens.
- [X] T027 [US2] `client/src/components/dental/DentalChartSection.tsx` [R11, contracts/ui.md §4]:
  - Keep `surfaceHint: { toothId, surface } | null`, set when `onSelect` brings `extra.surface` and the resulting
    selection is exactly that tooth; cleared on any other selection change.
  - Pass `initialSurfaces` when opening *Add condition* for the hinted tooth.
  - Ignore `extra.range`.
  - T024–T025 now pass.

**Checkpoint**: US1 + US2 together are the MVP (quickstart steps 1–5).

---

## Phase 5: User Story 3 — Pick teeth on the chart from a dialog (Priority: P2)

**Goal**: *Pick on chart* in the procedure, planned-procedure and document dialogs, in the user's style. One click
picks in one-tooth mode; toggle, Shift and *Use selection* in several-teeth mode. There are no chart requests
without read access.

**Independent Test**: spec US3. Each dialog returns the right stored numbers and keeps the form; a receptionist
causes 0 dental requests.

### Tests for User Story 3 (write first)

- [X] T028 [P] [US3] `client/src/test/components/dental/labels.test.ts` (or a new `teeth.test.ts`) — `blankTeeth`:
  - `blankTeeth('permanent')` gives 32 present teeth with ids `blank-1…blank-32`, `valid_surfaces` equal to
    `surfacesFor(n)`, and empty conditions/procedures.
  - `'deciduous'` gives 20 teeth (FDI 51–85).
  - `'mixed'` gives 52.
- [X] T029 [P] [US3] `client/src/test/components/dental/ToothPickerPanel.test.tsx` [FR-017–FR-023, SC-004,
  SC-008]:
  - **One-tooth mode**: clicking tooth 36 (FDI notation) calls `onConfirm([19])`.
  - **Several-teeth mode**:
    - toggles without Ctrl;
    - Shift+click from 11 to 14 (FDI) selects the four teeth in reading order;
    - preselected `value` teeth are pressed;
    - clearing everything and confirming returns `[]`;
    - a value hidden by the dentition view stays in the badges and is returned.
  - *Back* calls `onCancel`.
  - **Requests**:
    - a user without `dental_chart:read` → blank dentition, `dentalApi.getChart` never called;
    - with read access and no chart → blank dentition by `defaultChartType(dob)`, no create call;
    - with `teeth` passed → no request.
  - **Style**: it renders in the user's style (both `chart_style` values).
  - **Several-teeth controls**: the region button *Upper* selects every upper tooth shown; changing the notation
    relabels the badges (FDI 36 → Universal 19).
  - **Shift range in Basic**: Shift+click from 31 to 34 (FDI) on the Basic style selects 31, 32, 33, 34 (reading
    order, not the server's Universal order).
- [X] T030 [P] [US3] Dialog wiring tests [FR-017, FR-018, FR-023]:
  - `client/src/test/pages/Encounter.test.tsx` (procedure dialog): with a name typed, *Pick on chart* →
    the panel shows and the footer is hidden → click a tooth → the form returns with the tooth set, the name kept
    and `SurfacePicker` visible. *Back* keeps everything.
  - `client/src/test/pages/TreatmentPlan.test.tsx` (planned-procedure dialog): the same, and the button is disabled
    when content is locked.
  - `client/src/test/components/documents/DocumentUploadDialog.test.tsx` and `DocumentEditDialog.test.tsx` (plus
    `TeethPicker.test.tsx` for the button): several teeth are picked and returned to the teeth field.

### Implementation for User Story 3

- [X] T031 [US3] `client/src/components/dental/teeth.ts`: `blankTeeth(dentition: 'permanent' | 'deciduous' |
  'mixed'): Tooth[]` [data-model § Picker state]:
  - Built from `PERMANENT_TEETH`/`DECIDUOUS_TEETH`: `id: \`blank-${n}\``, `dental_chart_id: ''`,
    `status: 'present'`, `notes: null`, `dentition`, `type`, `universal_label`, `fdi`,
    `valid_surfaces: surfacesFor(n)`, `conditions: []`, `procedures: []`, `procedure_count: 0`.
  - Never sent to the API.
- [X] T032 [US3] `client/src/components/dental/picker/ToothPickerPanel.tsx` [R12, contracts/ui.md §5]:
  - Implement the props, layout, loading rules, dentition preset and selection rules as contracted, using
    `readingOrder` for Shift ranges.
  - Render with `<ToothChart compact …>`. Shift ranges use `readingOrderOf(teeth)` from `teeth.ts` in both styles
    (T018). The picker imports nothing from `anatomical/`.
  - Loading shows the `dental.picker.loading` skeleton.
- [X] T033 [P] [US3] `client/src/components/dental/picker/PickOnChartButton.tsx` and
  `client/src/components/dental/picker/ToothPickerDialog.tsx` (Modal `size="lg"` wrapper) [contracts/ui.md §5].
- [X] T034 [US3] `client/src/components/encounters/ProcedureDialog.tsx`:
  - Add a `PickOnChartButton` beside `ToothNumberInput`.
  - `picking` state: the body renders `<ToothPickerPanel mode="single" value={…} teeth={teeth.length ? teeth :
    undefined} patientId patientDateOfBirth>` and the `Modal` footer is hidden.
  - On confirm, call `changeTooth(String(n))` and return to the form.
  - Add an optional `patientDateOfBirth` prop; `pages/Encounter.tsx` passes `encounter.patient.date_of_birth`
    (FR-019: unknown → adult).
- [X] T035 [US3] `client/src/components/treatment-plans/PlannedProcedureDialog.tsx`: the same pattern, one tooth,
  with the button disabled when `contentLocked`. Pass the patient's date of birth from `pages/TreatmentPlan.tsx`
  when the plan payload carries it; otherwise omit it (adult).
- [X] T036 [US3] `client/src/components/documents/TeethPicker.tsx`:
  - Add `patientId` and `patientDateOfBirth` props and a `PickOnChartButton`.
  - `DocumentUploadDialog.tsx` and `DocumentEditDialog.tsx` pass the new props (date of birth only where the caller
    has it) and swap their body to
    `<ToothPickerPanel mode="multiple">` while picking, with the footer hidden.
  - On confirm, call `onChange(numbers)`.
  - T028–T030 now pass.

**Checkpoint**: quickstart steps 7–9 pass.

---

## Phase 6: User Story 4 — Children and mixed dentition (Priority: P2)

**Goal**: deciduous rows aligned with their successors, primary-tooth art (or the scaled fallback), and a child
chart cropped to its columns.

**Independent Test**: spec US4. A child chart has 20 teeth with 53 under 13's column; a mixed chart has both rows;
Universal labels read 85 = P and 81 = T.

### Tests for User Story 4 (write first)

- [X] T037 [P] [US4] Tests:
  - `anatomicalLayout.test.ts`: 55→column 3, 53→5, 51→7, 61→8, 65→12; a child-only chart crops to columns 3–12; a
    mixed chart has four bands in the order upper-permanent, upper-deciduous, lower-deciduous, lower-permanent.
  - `AnatomicalChart.test.tsx`: deciduous teeth carry `data-primary-art` (`milk` or `scaled`, per T003's report).
  - `labels.test.ts`: Universal labels 85→`P` and 81→`T`, guarding against the prototype's bug (it already passes
    unless broken).

### Implementation for User Story 4

- [X] T038 [US4] `client/src/components/dental/anatomical/layout.ts`: deciduous bands (upper-deciduous between
  upper-permanent and the midline; lower-deciduous between the midline and lower-permanent), the child-only crop to
  columns 3–12, and heights for mixed charts [R5].
- [X] T039 [US4] `client/src/components/dental/anatomical/SideTooth.tsx`:
  - Use `primary` art when the template has it; otherwise permanent art scaled by `PRIMARY_FALLBACK_SCALE` about
    the neck line.
  - Set `data-primary-art`.
  - T037 now passes.

**Checkpoint**: quickstart step 6 passes.

---

## Phase 7: Polish & Cross-Cutting

- [X] T040 Full suites:
  - `cd server && npx jest --runInBand --forceExit` (whole suite, one run).
  - `cd client && npm test && npm run lint && npm run build`.
  - `client/src/test/tokens.test.ts`, `design-system.test.ts` and `locales.test.ts` are green.
- [X] T041 Bundle check [FR-027]:
  - The build emits a separate chunk containing `AnatomicalChart` + `toothSideShapes`.
  - The main or profile chunk does not contain the artwork strings (grep a unique path fragment from
    `toothSideShapes.ts` in `dist/assets/*.js`).
  - Compare with T001's chunk list.
- [ ] T042 (owner, manual — recorded as M25 in docs/status-report.md; not measured by the agent) Performance [SC-006]: with a 52-tooth mixed chart in the dev build, React Profiler shows a tooth click
  commit under 100 ms, and Advanced appears within 1 s of switching. Note the numbers in the status report.
- [ ] T043 (owner, manual — M25) Quickstart walk, `specs/016-advanced-dental-chart/quickstart.md` steps 1–12 in English and Arabic (owner,
  manual). Record the outcome in `docs/status-report.md`.
- [X] T044 Docs:
  - `phases.md`: tick the Phase 3 016 item with a summary.
  - `docs/status-report.md`: what was built, what the agent verified, and the owner's manual checks.
  - `specs/README.md`: mark 016 ✅ implemented.
  - `CLAUDE.md` structure: `chartView.ts`, `ToothChart.tsx`, `ChartLegend.tsx`, `chartText.ts`,
    `useToothActivation.ts`, `anatomical/`, `picker/`, `client/scripts/extract-side-teeth.mjs`, `public/licenses/`,
    and the preference key list.
- [X] T045 Finish per CLAUDE.md: commit, `git merge --no-ff` into `master`, and push `master` and
  `016-advanced-dental-chart`. **Only as the last step of an owner-started `/speckit-implement`.**

---

## Dependencies & Execution Order

- **Setup (T001)** → **Foundational (T002–T011)**. T002 → T003 → T004. T005–T008 are independent ([P]). T009 → T010
  → T011, all in `Odontogram.tsx`, so they are sequential.
- **US1 (T012–T023)** depends on Foundational. Tests T012–T016 in parallel, then T017 → T018 → T019 → T020 → T021 →
  T022 → T023.
- **US2 (T024–T027)** depends on US1 (T020 cross clicks, T023 section).
- **US3 (T028–T036)** depends on Foundational plus T022 (`ToothChart`). It does not need US2 or US4, and can run in
  parallel with US2 once T022 is done (different files, except T036 touching document dialogs only).
- **US4 (T037–T039)** depends on US1 (T018, T020). It is independent of US2 and US3.
- **Polish (T040–T045)** comes after all stories.

## Parallel Example: User Story 1

```text
T012 work.test.ts   |  T013 anatomicalLayout.test.ts  |  T014 chartContract.test.tsx
T015 AnatomicalChart.test.tsx  |  T016 DentalChartSection.test.tsx
→ then T017 (work.ts) → T018 (layout.ts) → T019 (zones.ts) → T020 (SideTooth) → T021 → T022 → T023
```

## Parallel Example: User Story 3

```text
T028 blankTeeth test | T029 ToothPickerPanel.test | T030 dialog wiring tests
→ T031 → T032 ; T033 [P] ; → T034, T035, T036 (three different dialogs)
```

## Implementation Strategy

1. **MVP = Foundational + US1 + US2**: the Advanced style with full parity (quickstart 1–5). Stop and validate.
2. **Add US4**: children and mixed dentition, a small layout extension.
3. **Add US3**: the picker in three dialogs.
4. **Polish**: the bundle and performance checks, the walk in EN/AR, docs and merge.

Each checkpoint leaves Basic unchanged and every suite green.
