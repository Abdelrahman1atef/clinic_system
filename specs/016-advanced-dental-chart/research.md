# Research: Advanced Dental Chart (016)

Decisions for [plan.md](./plan.md). Spec: [spec.md](./spec.md) (clarified 2026-09-29). MVP spec **v1.9** (§6 rule 9,
§10 *Chart Styles*, rules 11–12, §21 *Dental Chart*).

## R1 — Where the side-view artwork comes from and how it gets into the code

- **Decision**: port the **measured** side-view templates of `ZoliQua/React-Advanced-Odontogram` (MIT, "Copyright (c)
  2026 Zoltán Dul"). The source is pinned: the jsDelivr GitHub mirror at tag `v2.5.0`, with the commit SHA recorded
  in the output header when extracted.
  - **Files**: `src/assets/teeth-svgs/measured/{11,12,13,14,15,16,17,31,46}.svg`.
  - **Extraction**: a one-off Node ESM script, `client/scripts/extract-side-teeth.mjs` (not shipped). It fetches or
    reads (`--src <dir>`) the nine files and parses them with **jsdom**, which is already a client devDependency.
  - **Layers kept**: only the ones this feature draws (R8). Basic shapes (`polygon`, `rect`, `circle`, `ellipse`,
    `line`) become `d` strings with fixed formulas.
  - **Dropped**: every style, fill, gradient, `data-active` and id.
  - **Precision**: every number is rounded to 1 decimal with a regex. Arc flags are 0/1 and survive rounding.
  - **Frame**: the template's own frame and `viewBox` are kept. No coordinate math is done; placement and mirroring
    are SVG transforms at render time (R4).
  - **Fails loudly** when a kept element carries a `transform` (each file has exactly one transformed ellipse, in a
    layer we do not keep), or when a required layer is missing.
  - **Output**: the deterministic `client/src/components/dental/anatomical/toothSideShapes.ts`, with a size report
    and a **160 KB raw budget**.
- **Checked 2026-09-29**: `11/16/31/46.svg` fetched from the mirror at `v2.5.0`.
  - Sizes are 88–98 KB each (mostly gradients and unused layers).
  - `viewBox` examples: `0 0 39.7 80.9` (11), `0 0 42.9 87.3` (16), `0 0 39.7 77.4` (31), `0 0 42.9 89.1` (46).
  - The layers named in R8 exist in all four.
  - `milktooth-base`/`milktooth-healthy-pulp` exist in 11 and 31, but not in 16 or 46.
  - The licence file is MIT.
- **Rationale**:
  - This follows the owner's decisions: port with attribution, per the 2026-09-29 clarification, and never embed the
    package (010 Amendment A).
  - It matches the precedent of `toothShapes.ts`, which was ported from react-odontogram.
  - Avoiding path math means no new dependency, not even a dev one.
- **Alternatives rejected**:
  - Embedding the npm package: a 2.9 MB engine with page-global state, its own CSS and its own translations. The
    owner decision says no.
  - Parsing the npm `dist` bundle, where the SVGs are inlined as strings: fragile.
  - `svgpath` for normalising coordinates: unnecessary once transforms are applied at render time.
  - Hand-drawn art: the owner chose the port.
- **Provenance**: toothgen's `spec.py` says the drawings follow dental-anatomy textbook figures. The owner accepted
  shipping them with attribution (spec Clarifications, 2026-09-29). This is recorded here, and the notices are in R14.

- **Extraction run** (2026-09-29, `node scripts/extract-side-teeth.mjs --src <local copies>`; Node's `fetch` timed out on this machine, so the nine files were downloaded with curl from the same mirror URL):
  - Source: `ZoliQua/React-Advanced-Odontogram` tag `v2.5.0`, commit `c8c7f6f6ab113c9bc3ef541190c73d9b22354ea6` (`git ls-remote`).
  - Output: 123 656 bytes (budget 160 000). Bytes per template: 11 ≈ 9.7 KB, 12 ≈ 10 KB, 13 ≈ 10 KB, 14 ≈ 16 KB, 15 ≈ 29 KB, 16 ≈ 13 KB, 17 ≈ 13 KB, 31 ≈ 9.5 KB, 46 ≈ 12.9 KB.
  - Templates **without** milk-tooth art (deciduous teeth use the permanent art scaled by 0.8): **16, 17, 46**. Templates 11, 12, 13, 14, 15 and 31 have it.
  - The layers sit directly on `path`/`g` ids (`tooth-base`, `tooth-healthy-pulp`, `endo-filling`, …), not under wrapper groups; no kept shape or ancestor has a transform.

## R2 — Template frame and the neck line (CEJ)

- **Decision**:
  - **Frame**: every template is drawn as an upper-right (quadrant 1) tooth, apex up (small y) and crown down (large
    y).
  - **Neck line**: upstream's measured `CEJ_Y` table is copied into the script with a citation to
    `src/anatomy/measured.ts` at a pinned `main` commit (the file is not in the `v2.5.0` tag). It gives the height of
    the neck from the **bottom** of the drawing, so `cejY = viewBoxHeight − CEJ_Y`:

    | Template | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 31 | 46 |
    |---|---|---|---|---|---|---|---|---|---|
    | CEJ_Y | 40.8 | 37.8 | 38.1 | 37.2 | 34.6 | 37.7 | 38.3 | 35.6 | 32.9 |

  - **Crown region**: `y > cejY`. **Root region**: `y < cejY`.
  - **Mesial side**: the script compares where the `caries-mesial` and `caries-distal` layers start and records a
    `mesialSign` per template (+1 when mesial is toward +x).
- **Rationale**:
  - The whole-tooth outline (`tooth-base`) is one path. The crown/root split needed by the cap, pontic, implant and
    resorption drawings therefore comes from a line, not from separate shapes.
  - Upstream's own measurements are the most faithful source for that line.
- **Check**: the integrity test asserts that, for every template, `cejY` lies between 25% and 75% of the height.

## R3 — Which template draws which tooth

- **Decision**: the upstream mapping, by FDI number of the drawn tooth.

  | Permanent teeth (FDI) | Template |
  |---|---|
  | 11, 21 | 11 |
  | 12, 22 | 12 |
  | 13, 23, 33, 43 | 13 |
  | 14, 24 | 14 |
  | 15, 25, 34, 35, 44, 45 | 15 |
  | 16, 26 | 16 |
  | 17, 18, 27, 28 | 17 |
  | 31, 32, 41, 42 | 31 |
  | 36–38, 46–48 | 46 |

  | Deciduous teeth (FDI) | Template |
  |---|---|
  | 51/61 | 11 |
  | 52/62 | 12 |
  | 53/63/73/83 | 13 |
  | 54/64 | 14 |
  | 55/65/74/75/84/85 | 15 |
  | 71/72/81/82 | 31 |

  - Deciduous teeth use the template's `milktooth-*` layers when present.
  - Otherwise they use the permanent layers scaled by **0.8** (upstream's primary scale). The script reports every
    template where this fallback applies.
- **Rationale**: nine drawings cover all 52 teeth with correct root counts: two roots on lower molars, three on upper
  molars, and one or two on premolars as drawn.

## R4 — Placement and mirroring

- **Decision**: the same quadrant rule as Basic's `quadrantTransform`, applied per tooth about its own column centre.
  Deciduous quadrants 5–8 fold onto 1–4 with the existing `placementOf(fdi)`.

  | Quadrant | Transform |
  |---|---|
  | 1 | none |
  | 2 | `scale(-1, 1)` |
  | 3 | `scale(-1, -1)` |
  | 4 | `scale(1, -1)` |

- **Labels** are drawn outside the transformed group, so text is never mirrored.
- **Rationale**: this gives the patient's right on the viewer's left, upper roots up and lower roots down, and keeps
  mesial toward the midline. That is what MVP §10 *Chart Styles* requires, and it is identical to the Basic
  convention.

## R5 — Layout grid

- **Decision**: a pure `layoutChart(teeth)` in `anatomical/layout.ts`.
  - **Columns**: 16 columns, `COL_W = 44` units. `columnOf(fdi)` is `8 − pos` for quadrants 1/4/5/8 and `7 + pos` for
    2/3/6/7. That puts 18 in column 0, 11 in 7, 21 in 8 and 28 in 15; deciduous 55 lands in column 3, under 15, and 53
    in column 5, under 13.
  - **Bands**, top to bottom, each a label row plus a side-view row plus a top-view row:
    - upper permanent
    - upper deciduous
    - midline
    - lower deciduous
    - lower permanent
  - The top view sits on the **crown side**, next to the occlusal plane. Labels sit on the outer, root side.
  - **Child charts** show only deciduous bands and crop to columns 3–12.
- **Size**:
  - Side views are scaled so a template is about 90 units tall and about 40 wide.
  - An adult chart is about 740 × 330 units; a mixed chart is about 740 × 560.
  - The wrapper is `overflow-x-auto`, and the svg is `w-full h-auto min-w-[640px]`, which keeps columns at least
    ~40 px on narrow screens.
- **Rationale**:
  - One grid gives the primary-under-successor alignment (FR-007).
  - The chart fits the profile card at 1280 px (FR-014) and the `lg` visit modal (760 px) at about 1:1.

## R6 — The five-surface top view

- **Decision**: drawn in code. The shape is a square of side 28 containing an inner square (O, or I on front teeth)
  and four trapezoids, **B** on the side-view side, **L** on the occlusal-plane side, **M** toward the midline and
  **D** away from it.
  - The polygons are defined once in the quadrant-1 frame, and the tooth's quadrant transform mirrors them.
  - Each zone carries `data-cross-surface`. Clicking one calls `onSelect(tooth, additive, { surface })` (R11).
- **Rationale**: this is the conventional charting cross dentists know, and it keeps L visible (a buccal side view
  hides it).
- **Alternative rejected**: upstream occlusal art. It exists for 4 teeth only.

## R7 — Surfaces on the side view

- **Decision**: side-view zones are computed per template from the crown region (R2):
  - the mesial third and the distal third of the crown width are **M** and **D**;
  - the band from the crown tip to 20% of the crown height is **O**, or **I** on front teeth;
  - the rest of the crown face is **B**.

  They are clipped to `tooth-base`. **L** is drawn on the top view only.
- **Rationale**: a surface finding is visible in both views (FR-008) without per-template hand-tuning.

## R8 — Drawing rules and the layers they use

The table follows MVP §10 *Chart Styles*. Colours are token utilities only: `fill-danger`/`fill-warning` for
conditions, `accent`/`accent-soft` for existing work, `info`/`info-bg` for implants, and `fill-primary-light
stroke-primary` dashed `4 3` for planned work.

| Data | Layer or shape | Hook |
|---|---|---|
| Outline | `tooth-base` (`milktooth-base` for deciduous teeth) | — |
| Pulp (`pulpitis`, `pulp_necrosis`) | `tooth-healthy-pulp*` (or `milktooth-healthy-pulp`) filled by condition severity | `data-condition-glyph="pulp"` |
| `periapical_lesion` | `granuloma-outside` | `"apex"` |
| `abscess` | `abscess` | `"apex"` |
| `root_caries` | `caries-root` | `"neck"` |
| `calculus` | `calculus` shapes | `"neck"` |
| `resorption` | Root region (`tooth-base` clipped to `y < cejY`), light tint | `"root"` |
| `retained_root` | `tooth-radix` solid + crown region as a dashed ghost | `"radix"` |
| Surface conditions | R6/R7 zones | `data-surface` / `data-cross-surface` |
| Fill kinds | R6/R7 zones or the whole crown region | `data-work="fill"` |
| `crown`, `bridge_abutment` | `zircon-crown` | `data-work="cap"` |
| `veneer` | `zircon-veneer` | `data-work="veneer"` |
| `root_canal` | `endo-filling` | `data-work="canal"` |
| `post_core` | `endo-filling` + `endo-metal-pin` | `data-work="post"` |
| `implant` kind or status | Outline clipped to the crown region + `implant-base` | `data-work="implant"` |
| `bridge_pontic` | Outline clipped to the crown region | `data-work="pontic"` |
| `extraction`, `scaling`, `other` | Basic's generic dot | `data-marker="procedure"` |
| Missing | Opacity 0.4 + cross over the crown | `data-status="missing"` |
| Impacted / unerupted | Dashed `6 5`, moved toward the root by 35% of the crown height | `data-status` |
| Planned | The same shapes | `data-planned=*` |
| Documents marker (015) | Glyph at the root-end corner | `data-marker="docs"` |

- **`work.ts`**: gains additive flags on both `ToothWork` and `PlannedWork`, so every existing caller is unchanged:
  - `canal`: kind `root_canal` or `post_core`
  - `post`: kind `post_core`
  - `implant`: kind `implant`
- **Rationale**: every rule reuses one drawn layer, so there is no per-tooth geometry to maintain. Colours and
  precedence stay Basic's (spec Assumptions).

## R9 — One contract, two renderers

- **Decision**:
  - **`components/dental/chartView.ts`** holds `ChartViewProps`: Basic's props plus `markedTeeth` (already present),
    an optional third `onSelect` argument `{ range?, surface? }` and `compact?`. `WorkView` and `ChartStyle` move here
    too. `OdontogramProps` becomes an alias, and the preferences store imports `WorkView` from here instead of from
    `Odontogram.tsx`.
  - **Extracted from `Odontogram.tsx`, behaviour unchanged**:
    - `useToothActivation` — click and Enter/Space; Ctrl/Cmd → `additive`, Shift → `range`
    - `chartText.ts` — tooltip and accessible-name builders
    - `ChartLegend.tsx` — the `Legend` with style-specific items
  - **`ToothChart.tsx`** is the switch. It renders Basic, or a `React.lazy` `AnatomicalChart` inside `Suspense` with
    a `Skeleton` fallback (FR-027).
  - **`DentalChartSection`** renders `ToothChart`, and wraps `selectTooth` in `useCallback` so memoised teeth skip
    re-rendering.
- **Rationale**:
  - Parity (FR-015) follows from one set of props and shared text/legend code.
  - The Basic suite runs unchanged (SC-005).
  - Basic users never load the artwork chunk.
- **Alternative rejected**: one component with an `if` per layer. It would mix two geometries and make every Basic
  change risky.

## R10 — The preference

- **Decision**: key `chart_style`, values `basic`/`advanced`, default `basic`.
  - **Server**: add it to `PREFERENCE_VALUES` in `server/src/modules/user/user.constants.ts`. The validator,
    service-level audit and login payload are generic.
  - **Client**: add it to `Preferences`, `PREFERENCE_VALUES` and `PREFERENCE_DEFAULTS` in `preferences/store.ts`.
    `usePreference('chart_style')` reads it; the store already drops unknown values, so an unknown value falls back
    to Basic (§21 *Dental Chart* 5).
  - **Toolbar**: a kit `SegmentedControl` (size `sm`, *Basic | Advanced*) in `DentalChartSection`, next to the work
    view.
- **Rationale**: this is the 014/v1.8 pattern for per-user interface choices, so it needs no new code path (FR-001,
  FR-002).

## R11 — Pre-filling the surface (clarified)

- **Decision**:
  - A top-view click passes `extra.surface`.
  - `DentalChartSection` keeps `surfaceHint = { toothId, surface }` for the single selected tooth. The hint is cleared
    when the selection changes.
  - *Add condition* for that tooth opens `ConditionDialog` with a new optional `initialSurfaces` prop, which the user
    can change.
  - Keyboard users select the tooth and use the dialog's `SurfacePicker`, as today (spec edge case).
- **Rationale**: this is FR-016 and MVP §10 rule 11. Nothing is saved until the condition is saved.

## R12 — *Pick on chart* (clarified)

- **Decision**: `ToothPickerPanel` replaces the **body** of the dialog it sits in, because the kit `Modal` does not
  stack. The dialog hides its own footer while picking, and the panel has its own *Back* / *Use selection* row. Every
  form value is kept because the form state lives in the dialog.
  - **Teeth shown**:
    - If the caller passes its loaded teeth (`ProcedureDialog` loads them for write users), they are used.
    - Else, if `can('dental_chart','read')`, the panel loads them with `getChart(patientId)` + `listTeeth`. It never
      creates a chart.
    - Else it shows `blankTeeth(dentition)`, a new helper in `teeth.ts` that builds present, condition-free `Tooth`
      objects (`id: blank-<n>`) from `TEETH`. No request is made (SC-008).
  - **Dentition switch** (*Permanent / Primary / Mixed*): preset from the chart (adult with deciduous teeth → Mixed),
    or from `defaultChartType(date_of_birth)` when there is no chart.
  - **One-tooth mode**: a click returns `[tooth_number]` at once (clarified).
  - **Several-teeth mode**:
    - A click toggles; Shift adds the range in reading order (upper band left to right, then lower).
    - Region chips reuse `selectRegion`.
    - Badges list the chosen teeth in the current notation.
    - *Use selection* returns the list, which may be empty.
  - **Chart style**: the user's own (clarified). The panel renders `ToothChart` with `compact` (no legend).
- **Wiring**: a `PickOnChartButton` sits beside the tooth field in:
  - `ProcedureDialog` — one tooth; after the pick it calls `changeTooth`, so the surface picker appears.
  - `PlannedProcedureDialog` — one tooth; disabled when `contentLocked`.
  - `documents/TeethPicker` — several teeth; this covers upload and edit.

  `ToothPickerDialog` wraps the panel in a `Modal` for 017.
- **Alternative rejected**: a second stacked `Modal`. It is unsupported, loses focus management, and the toast top
  layer (013) assumes a single modal.

## R13 — Performance

- **Decision**:
  - The artwork module is imported only by `AnatomicalChart` and loaded lazily (FR-027).
  - `SideTooth` is `React.memo`, comparing tooth identity, `selected`, `label`, `showExisting`, `showPlanned`,
    `docCount` and `onSelect`.
  - Transforms are precomputed per FDI at module scope.
  - `clipPath`s are defined **per template** (outline, crown region, root region), not per tooth.
  - There are no filters or gradients.
- **Targets**: SC-006, the chart visible within 1 s and a selection response within 100 ms on 52 teeth. The DOM is
  about 52 × 12–20 nodes, which is small.

## R14 — Licence notices

- **Decision**: a new `client/public/licenses/THIRD_PARTY_NOTICES.txt` carries the full MIT texts of:
  - react-odontogram 0.6.0 (© Pratik Sharma / biomathcode), used by the existing Basic crowns in `toothShapes.ts`;
  - React-Advanced-Odontogram (© 2026 Zoltán Dul).

  The generated `toothSideShapes.ts` starts with a `/*! @license MIT … */` header naming the source, the ref and the
  copyright holder.
- **Rationale**: FR-026. A file in `public/` ships whatever the minifier does with comments. It also closes the
  existing gap: `toothShapes.ts` cites react-odontogram without its licence text.

## R15 — What stays the same

- **Unchanged**:
  - Endpoints, schema, the §20 matrix, audit and server dental code.
  - `SurfacePicker` (it stays the top-down crown), `ToothPanel`, `SelectionCard` and `DentalSummary`.
  - The Basic drawing.
- **Server**: the only server edit is the preference allow-list and its test.
- **Visit chart**: the chart opened from a visit is the same `DentalChartSection` and inherits the style.

## R16 — Tests (constitution IX)

**Server**
- `tests/users/preferences.test.ts`: `chart_style` is accepted; `'fancy'` is refused with a field error; it is
  returned in the login payload.

**Client, new files**
- **`test/components/dental/toothSideShapes.test.ts`**:
  - every FDI 11–48 and 51–85 resolves to a template;
  - paths are non-empty, with no `#`, `rgb` or `url(`;
  - `cejY` is within 25–75% of the template height;
  - deciduous teeth resolve to milk art or the flagged fallback.
- **`anatomicalLayout.test.ts`**:
  - the column order is 18…28 / 48…38;
  - 53 and 13 share a column;
  - a child chart is cropped to columns 3–12;
  - quadrant flips are correct;
  - M on the cross sits on the midline side for every quadrant.
- **`chartContract.test.tsx`**: one `describe.each([Odontogram, AnatomicalChart])` suite.
  - charts of 32, 20 and 52 teeth;
  - Universal, FDI and Palmer labels;
  - click, and Enter/Space with `aria-pressed`;
  - Ctrl adds to the selection;
  - `dir="ltr"` in Arabic;
  - surface tint versus whole-tooth tint;
  - existing work hooks, bridge connectors, the planned layer and the Existing/Planned/Both views;
  - the documents marker and its legend entry.
- **`AnatomicalChart.test.tsx`** (Advanced only):
  - canal, post, implant fixture, apex lesion and abscess, pulp glyph, neck band, radix with a ghost crown,
    impacted shift, milk art;
  - a top-view click passes `surface`.

**Client, extended**
- **`work.test.ts`**: the `canal`, `post` and `implant` flags.
- **`DentalChartSection.test.tsx`**:
  - the toggle calls `setPreference('chart_style', 'advanced')`;
  - Advanced renders after the lazy load;
  - filters and the selection card work;
  - a surface click pre-fills *Add condition*.
- **`test/preferences/store.test.ts`**: the key, and the `basic` default.

**Client, picker**
- **`ToothPickerPanel.test.tsx`**:
  - a one-tooth click returns;
  - several-teeth toggles, Shift ranges, preselected teeth and an empty return;
  - *Back*;
  - a blank dentition with **no API call** for a user without read access and for a patient without a chart.
- **`ProcedureDialog` / `PlannedProcedureDialog` / `TeethPicker` tests**: *Pick on chart* → panel → the value is set,
  the form is kept, and the surface picker shows.

**Unchanged guards**: the existing Basic tests pass unchanged. `tokens.test` and `locales.test` pick up the new
files and keys automatically.
