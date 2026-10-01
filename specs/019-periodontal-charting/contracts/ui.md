# UI Contract: Periodontal Charting (019)

## 1. `PerioEntryGrid` (`client/src/components/perio/PerioEntryGrid.tsx`)

```ts
interface PerioEntryGridProps {
  exam: PerioExamDetail; previous?: PerioExamDetail | null; readOnly: boolean; labelMode: LabelMode;
  onSaveTooth: (toothNumber: number, body: SaveToothBody) => Promise<{ tooth: PerioTooth; overwritten: boolean }>;
}
```

**Structure**
- `<div role="grid" aria-label={t('perio.grid.label')} dir="ltr" data-testid="perio-grid">`.
- Rows are grouped per arch (upper, lower) and per side (buccal, palatal/lingual).
- Each side has these rows:
  - `pd` (depth)
  - `gm` (margin)
  - `marks` (bleeding / suppuration)
- Each arch also has two per-tooth rows:
  - `mobility`
  - `furcation`, with one cell per entrance from `furcationEntrances(n)`
- Columns are the 16 teeth, placed with `columnOf` (patient right on the left). Each tooth has 3 site cells per side.

**Cells**
- Each cell is `role="gridcell"`, with roving `tabIndex` and `data-tooth`, `data-site`, `data-row`.
- `aria-label` reads `t('perio.grid.cell', { tooth, site, row, value })`.
- The previous exam's PD is shown as a faint superscript (`data-previous`).
- Bleeding is shown with `bg-danger`, suppuration with `bg-warning`.
- Skipped teeth get `opacity-40` and `data-skipped`.

**Header row**
- Tooth labels in the user's notation.
- A per-tooth *Skip* toggle (kit `Chip`).
- The save state per tooth: `data-save="saving|saved|error"`, with the error as an icon plus a tooltip.

**Pass selector**
- A kit `SegmentedControl` above the grid: *Depth* / *Margin*. `KeyG` switches it.

**Keys**
- The key map follows research R6, using `event.code`. Arabic-Indic digits are read through `event.key`.
- A visually hidden live region announces the saved value and the next site.

**Saving**
- A tooth is saved when the cursor leaves it, on grid blur, on `visibilitychange` (hidden) and on unmount.
- Failures show an `Alert` with *Retry*.
- An `overwritten` result shows an info `Alert` on that tooth: `perio.grid.overwritten`.

## 2. `PerioGraph` (`client/src/components/perio/PerioGraph.tsx`)

```ts
interface PerioGraphProps { exam: PerioExamDetail; labelMode: LabelMode }
```

**Layout**
- `<div dir="ltr" data-testid="perio-graph" className="overflow-x-auto">` holding an `svg` with four rows (upper
  buccal, upper palatal, lower lingual, lower buccal).

**Drawing hooks**

| What | Hook |
|---|---|
| Tooth art | `data-tooth` |
| CEJ line | `data-line="cej"` |
| Gingival-margin polyline | `data-line="gm"` |
| Pocket polyline | `data-line="pocket"` |
| Deep area (depth ≥ 5 mm) | `data-deep-site` |
| Bleeding dot | `data-bop` |
| Suppuration dot | `data-sup` |
| Furcation glyph | `data-furcation="b\|l\|m\|d"`, with the grade as text |
| Mobility number | `data-mobility` |
| Skipped tooth | `data-skipped` (at `opacity-30`) |

**Styling**
- Tokens only.
- A legend (`perio.legend.*`) sits under the graph.

## 3. `PerioSummary` (`client/src/components/perio/PerioSummary.tsx`)

A `StatsGrid` of `StatCard`s:
- BOP %
- mean PD
- mean CAL
- sites ≥ 4 mm
- sites ≥ 6 mm
- mobile teeth
- furcation teeth
- teeth measured

Drafts are labelled "live".

## 4. Pages and routes (`client/src/App.tsx`)

| Route | Guard | Page |
|---|---|---|
| `/patients/:patientId/perio/:examId` | `perio_chart:read` | `PerioExam` (lazy) |
| `/patients/:patientId/perio/compare` | `perio_chart:read` | `PerioCompare` (lazy) |

**`PerioExam` header** (`PageHeader`)
- Title: `perio.exam.title` with the date.
- Subtitle: examiner, and the visit link when present.
- Status `Badge`.

**`PerioExam` actions**

| Action | Permission | Shown when |
|---|---|---|
| *Complete* | write | draft, with a confirm modal |
| *Reopen* | reopen | completed, with a confirm modal |
| *Delete draft* | write | draft that was never completed |
| *Compare* | — | a previous completed exam exists |

**`PerioExam` body**
- A header edit form (date, examiner `Select` of providers, notes) for drafts.
- Then `PerioEntryGrid`, `PerioGraph` and `PerioSummary`.

**`PerioCompare`**
- Two `Select`s (exam A, exam B), defaulting to the two latest completed exams.
- A grid of PD deltas (`data-flag="worse|better"` on cells where the change is ≥ 2 mm), in the same layout as the
  entry grid, read-only.
- Summary deltas.

## 5. Patient profile

**`PatientPerioSection`** (`client/src/components/perio/PatientPerioSection.tsx`)
- A `DetailCard` titled `perio.section.title`.
- One row per exam: date, examiner, status `Badge`, BOP %, sites ≥ 4 mm, and a link to the exam.
- *New exam* (write) creates the exam and navigates to it.
- *Compare* (enabled with two or more completed exams) opens the compare page.
- An empty state is shown when there are no exams.

**`PatientProfile.tsx`**
- Adds the section at id `perio`, with a `ProfileSectionBar` entry `patient_profile.section_perio`, both gated by
  `perio_chart:read`.

## 6. Visit entry point (018 *Chart* step)

- `pages/Encounter.tsx` shows *New perio exam* under the chart when the visit is open and the user has
  `perio_chart:write`.
- It calls `create(patientId, { encounter_id })` and navigates to the exam page.

## 7. i18n keys (en + ar)

| Group | Keys |
|---|---|
| `perio.section` | `title`, `new`, `compare`, `empty` |
| `perio.exam` | `title`, `examiner`, `visit`, `date`, `notes`, `complete`, `complete_confirm`, `reopen`, `reopen_confirm`, `delete`, `delete_confirm`, `live` |
| `perio.grid` | `label`, `cell`, `pass.depth`, `pass.margin`, `skip`, `unskip`, `saving`, `saved`, `save_failed`, `retry`, `overwritten`, `help` (the key map) |
| `perio.site` | `mb`, `b`, `db`, `ml`, `l`, `dl` |
| `perio.row` | `pd`, `gm`, `marks`, `mobility`, `furcation` |
| `perio.summary` | `bop`, `mean_pd`, `mean_cal`, `sites_ge4`, `sites_ge6`, `mobile`, `furcation`, `measured` |
| `perio.legend` | `cej`, `gm`, `pocket`, `deep`, `bop`, `sup`, `furcation`, `mobility` |
| `perio.compare` | `title`, `exam_a`, `exam_b`, `worse`, `better`, `delta` |
| other | `patient_profile.section_perio`, `timeline.perio_exam`, `resources.perio_chart`, `actions.reopen` |

Server keys:
- `errors.perio_exam_not_found`, `errors.perio_exam_not_editable`, `errors.invalid_perio_transition`,
  `errors.perio_exam_not_deletable`, `errors.perio_examiner_invalid`, `errors.perio_furcation_entrance`,
  `errors.perio_tooth_not_found`
- `messages.perio_exam_started`, `messages.perio_exam_completed`, `messages.perio_exam_reopened`,
  `messages.perio_exam_deleted`, `messages.perio_tooth_saved`
