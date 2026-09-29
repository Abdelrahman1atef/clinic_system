# Data Model: Advanced Dental Chart (016)

**No database change.** No migration, no new column, no new enum. The patient chart data (§10 entities, planned
procedures §11, per-tooth document counts §16 rule 14) is read exactly as today.

## Stored

### User preference `chart_style` (MVP §6 rule 9, *v1.9*)

| Key | Values | Default | Where |
|---|---|---|---|
| `chart_style` | `basic` \| `advanced` | `basic` (a missing value) | `users.preferences` JSON, the existing column |

- It is written only through `PATCH /users/me/preferences` by the signed-in user. Unknown values are refused on
  write and dropped on read.
- It is returned with the login payload and audited like every preference change (014).
- A `null` in the patch removes the key, which falls back to `basic`.

## Client-side derived types (not persisted)

### `ChartStyle`, `WorkView`, `ChartSelectExtra`, `ChartViewProps` (`components/dental/chartView.ts`)

```text
ChartStyle       = 'basic' | 'advanced'
WorkView         = 'existing' | 'planned' | 'both'            (moved from Odontogram.tsx)
ChartSelectExtra = { range?: boolean; surface?: ToothSurface }
ChartViewProps   = { teeth, selectedToothIds, onSelect(tooth, additive, extra?), labelMode,
                     view?, showPlanned?, markedTeeth?, compact? }
```

### Side-view artwork (`anatomical/toothSideShapes.ts`, generated — research R1–R3)

```text
SideTemplateKey = '11' | '12' | '13' | '14' | '15' | '16' | '17' | '31' | '46'

SideArt {
  width, height                  viewBox size of the template
  cejY                           neck line (y); crown is y > cejY, roots y < cejY
  mesialSign                     +1 when mesial faces +x in the template frame
  outline                        tooth-base (or milktooth-base)
  pulp: string[]                 tooth-healthy-pulp* (or milktooth-healthy-pulp)
  canal?, post?, radix?, lesion?, abscess?, rootCaries?, calculus?: string | string[]
  cap?, veneer?, implant?: string | string[]
}

SIDE_TEMPLATES : Record<SideTemplateKey, { permanent: SideArt; primary?: SideArt }>
SIDE_TEMPLATE_OF : Record<fdi 11–48 | 51–85, SideTemplateKey>
PRIMARY_FALLBACK_SCALE = 0.8     used when a template has no primary art
SIDE_SOURCE = { repo, ref, sha, license: 'MIT', copyright: '© 2026 Zoltán Dul' }
```

**Validation**, checked by `toothSideShapes.test.ts`:
- every FDI resolves;
- paths are non-empty and colour-free;
- `cejY` is within 25–75% of `height`.

### Layout (`anatomical/layout.ts` — research R4–R5)

```text
columnOf(fdi) → 0..15      q1/4/5/8: 8 − pos;  q2/3/6/7: 7 + pos     (in teeth.ts — art-free, shared with the picker)
readingOrderOf(teeth)      band top→bottom, then column left→right   (in teeth.ts)
Band = 'upper-permanent' | 'upper-deciduous' | 'lower-deciduous' | 'lower-permanent'
PlacedTooth { tooth, column, band, quadrant, template, primaryArt: boolean, transform }
ChartLayout { placed: PlacedTooth[], bands: Band[], columns: [first, last], width, height }
```

**Rules**:
- A band is present only when at least one tooth of the chart belongs to it.
- A chart with no permanent teeth crops to columns 3–12.
- Reading order (keyboard tab order and the picker's Shift ranges) is band by band from top to bottom, and within
  a band by column from left to right.

### Work flags (`work.ts`, additive — research R8)

The flags are added to both `ToothWork` and `PlannedWork`. The existing fields are unchanged.

| Flag | Set when the kind is |
|---|---|
| `canal` | `root_canal` or `post_core` |
| `post` | `post_core` |
| `implant` | `implant` |

### Picker state (`picker/ToothPickerPanel.tsx` — research R12)

```text
mode: 'single' | 'multiple'
value: number[]                    stored §10 numbers (Universal 1–32, FDI 51–85)
dentition: 'permanent' | 'deciduous' | 'mixed'   preset from the chart, else defaultChartType(dob)
teeth: Tooth[]                     caller's teeth | loaded (dental_chart:read, chart exists) | blankTeeth(dentition)
anchor: number | null              last clicked tooth, the start of a Shift range
```

`blankTeeth(dentition)` in `teeth.ts` returns one present `Tooth` per `TEETH` entry of that dentition:
- `id: 'blank-<n>'`, `status: 'present'`;
- no conditions, procedures or planned work;
- `valid_surfaces` from `surfacesFor(n)`.

It is never sent to the server.
