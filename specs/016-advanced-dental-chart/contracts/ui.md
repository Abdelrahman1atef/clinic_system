# UI Contract: Advanced Dental Chart (016)

Covers the shared chart contract, the Advanced renderer's drawing hooks (what tests query), the toolbar and the
picker. The data is `Tooth` from `client/src/api/dental.ts`, unchanged.

## 1. `ChartViewProps` (`components/dental/chartView.ts`)

```ts
export type ChartStyle = 'basic' | 'advanced';
export type WorkView = 'existing' | 'planned' | 'both';
export interface ChartSelectExtra { range?: boolean; surface?: ToothSurface }
export interface ChartViewProps {
  teeth: Tooth[];
  selectedToothIds: readonly string[];
  onSelect: (tooth: Tooth, additive: boolean, extra?: ChartSelectExtra) => void;
  labelMode: LabelMode;
  view?: WorkView;                                  // default 'existing'
  showPlanned?: boolean;                            // caller gates on treatment_plans:read
  markedTeeth?: ReadonlyMap<number, number>;        // 015: tooth number → X-ray/photo count
  compact?: boolean;                                // picker: no legend, no side labels
}
```

**Both renderers**:
- `Odontogram` (Basic) and `AnatomicalChart` (Advanced) implement it exactly.
- `OdontogramProps` is an alias of `ChartViewProps`.
- The third `onSelect` argument is optional, so existing Basic callers and tests are unchanged.

**Selection behaviour, the same in both styles** (`useToothActivation`):

| Input | `additive` | `extra` |
|---|---|---|
| Click / Enter / Space | `false` | — |
| Ctrl/Cmd + click / Enter / Space | `true` | — |
| Shift + click | `false` | `{ range: true }` |
| Click on a top-view surface (Advanced only) | per Ctrl/Cmd | `{ surface }` |

`DentalChartSection` ignores `range`; the picker uses it.

## 2. `ToothChart` (`components/dental/ToothChart.tsx`)

```ts
export function ToothChart(props: ChartViewProps & { style?: ChartStyle }): JSX.Element
```

- Without `style`, it reads `usePreference('chart_style')`, falling back to `basic`.
- `basic` renders `<Odontogram {...props} />`.
- `advanced` renders `<Suspense fallback={<Skeleton variant="block" className="h-64" />}><AnatomicalChart {...props} /></Suspense>`,
  where `AnatomicalChart = lazy(() => import('./anatomical/AnatomicalChart'))`.

## 3. `AnatomicalChart` drawing hooks

**Root**:
- `<div dir="ltr" data-testid="anatomical-chart">` containing an `overflow-x-auto` wrapper, the `<svg role="group"
  aria-label={t('dental.section_title')}>` and `ChartLegend` (omitted when `compact`).
- Midline texts: `dental.patient_right` and `dental.patient_left`, as in Basic.

**Per tooth**:
- `<g role="button" tabIndex=0 aria-pressed aria-label={toothAria(...)} data-tooth-number={n}
  data-template={key}>` with `<title>{toothTooltip(...)}</title>`. The name and tooltip text are the same as Basic
  (`chartText.ts`).
- `data-band` is one of `upper-permanent` / `upper-deciduous` / `lower-deciduous` / `lower-permanent`.
- `data-column` is 0–15.

**Drawing hooks**. Values match Basic where a Basic equivalent exists.

| Drawn thing | Attribute(s) |
|---|---|
| Open condition on a surface, side view | `data-surface="M|D|O|I|B"` + `fill-danger` / `fill-warning` |
| Open condition on a surface, top view | `data-cross-surface="M|D|O|I|B|L"` (also the click target) |
| Pulp / apex / neck / root / radix condition glyph | `data-condition-glyph="pulp|apex|neck|root|radix"` |
| Fill work (surfaces or whole crown) | `data-work="fill"` + `data-fill-surface` |
| Crown cap | `data-work="cap"` |
| Veneer | `data-work="veneer"` |
| Canal | `data-work="canal"` |
| Post | `data-work="post"` |
| Implant fixture | `data-work="implant"` |
| Pontic (crown without a root) | `data-work="pontic"` |
| Generic procedure marker | `data-marker="procedure"` |
| Documents marker (015) | `data-marker="docs"` |
| Tooth status drawing | `data-status="missing|impacted|unerupted"` |
| Planned layer | `data-planned="fill|cap|veneer|canal|post|implant|pontic|extraction|marker"` |
| Bridge connectors | `data-connector="<fdiA>-<fdiB>"`, `data-planned-connector="…"` |
| Primary-tooth art | `data-primary-art="milk|scaled"` |

**Legend** (`ChartLegend`, `data-legend=<key>`):
- The Basic keys are unchanged.
- Advanced adds `canal`, `post`, `implant_fixture`, `apex_lesion` and `retained_root`.
- `docs` appears only when a marked tooth is shown; `planned` only when `showPlanned`.

## 4. `DentalChartSection` toolbar and behaviour

**Toolbar**, in order:
1. The work view (unchanged).
2. **New**: the chart style `SegmentedControl` — `name="chart_style"`, `size="sm"`, `label` visually hidden
   (`dental.chart_style.title`), options `basic` / `advanced` (`dental.chart_style.basic|advanced`). Changing it
   calls `setPreference('chart_style', value)`.
3. The notation `Select` (unchanged).
4. *Chart settings* (unchanged).

**Behaviour**:
- The body renders `<ToothChart … />` in place of `<Odontogram … />`, with the same props.
- **Surface hint**: when `onSelect` brings `extra.surface` and the selection becomes exactly that tooth, the section
  remembers `{ toothId, surface }`. It is cleared on any other selection change.
- **`ConditionDialog`** gains an optional `initialSurfaces?: string[]` prop. It is used only in single-tooth *add*
  mode, not edit or bulk. The section passes the hint when *Add condition* is opened for the hinted tooth.

## 5. Picker (`components/dental/picker/`)

### `ToothPickerPanel`

```ts
interface ToothPickerPanelProps {
  mode: 'single' | 'multiple';
  value: readonly number[];                 // stored §10 numbers
  onConfirm: (teeth: number[]) => void;     // single: fires on the click; multiple: on "Use selection"
  onCancel: () => void;                     // "Back"
  patientId: string;
  patientDateOfBirth?: string | null;
  teeth?: Tooth[];                          // already-loaded chart teeth (skips loading)
}
```

**Layout**, top to bottom:
1. A heading (`dental.picker.title_single` or `…title_multiple`).
2. A row with the dentition `SegmentedControl` (`dental.picker.dentition.permanent|deciduous|mixed`) and the notation
   `Select`.
3. In multiple mode only, the region `Button`s (`dental.filters.*`) and *Clear*.
4. `<ToothChart compact …>` in the user's style.
5. In multiple mode only, the selected badges (`Badge` per tooth in the current notation, or `dental.picker.none`).
6. The action row: *Back* (`dental.picker.back`), and in multiple mode *Use selection* (`dental.picker.confirm`).

**Loading rules** (MVP §10 rule 12, §21 *Dental Chart* 1–2):

| Situation | Teeth shown | Requests |
|---|---|---|
| `teeth` passed | those | none |
| `can('dental_chart','read')` | `getChart(patientId)`, then `listTeeth(chart.id)` when a chart exists; else `blankTeeth(defaultChartType(dob))` | 1–2 GETs, never a POST |
| otherwise | `blankTeeth(defaultChartType(dob))` | none |

**Selection**:
- Clicks and keys map to tooth numbers.
- In single mode a click calls `onConfirm([n])`.
- In multiple mode a click toggles `n`. Shift+click adds every tooth between the anchor and `n` in reading order
  (data-model § Layout).
- Values outside the current dentition view stay selected, are listed in the badges and are returned.

### `PickOnChartButton`

```ts
({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) → <Button variant="secondary" size="sm">{t('dental.picker.open')}</Button>
```

### `ToothPickerDialog`

```ts
(props: ToothPickerPanelProps & { open: boolean; title?: string }) → <Modal size="lg" …><ToothPickerPanel …/></Modal>
```

It is for screens with no dialog already open. It is not used in 016; 017 uses it.

### Dialog wiring (in place; the dialog hides its footer while picking)

| Dialog | Field | Mode | After a pick |
|---|---|---|---|
| `encounters/ProcedureDialog` | tooth number | single | `changeTooth(String(n))` → the surface picker, kind and conditions appear exactly as for a typed number |
| `treatment-plans/PlannedProcedureDialog` | tooth number | single | the same; the button is disabled when `contentLocked` |
| `documents/TeethPicker` (upload + edit) | teeth | multiple | `onChange(numbers)` |

In each dialog, the form state lives in the dialog, so every other field is kept. *Back* restores the form
unchanged.

## 6. i18n keys (en + ar)

| Group | Keys |
|---|---|
| `dental.chart_style` | `title`, `basic`, `advanced` |
| `dental.legend` | `canal`, `post`, `implant_fixture`, `apex_lesion`, `retained_root` |
| `dental.picker` | `open`, `title_single`, `title_multiple`, `confirm`, `back`, `selected`, `none`, `hint_single`, `hint_multiple`, `loading` |
| `dental.picker.dentition` | `permanent`, `deciduous`, `mixed` |
