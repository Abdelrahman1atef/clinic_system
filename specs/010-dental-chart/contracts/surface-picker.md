# UI Contract: SurfacePicker (FR-024, FR-025)

Feature component `client/src/components/dental/SurfacePicker.tsx` — research R14–R17. It exposes no
network interface; this is the contract its three consumers (add/edit condition, procedure form) and
its tests rely on.

## Props

| Prop | Type | Meaning |
|---|---|---|
| `toothNumber` | `number` | Stored tooth number (1–32, 51–55 …). Determines crown shape, quadrant (orientation) and valid surfaces. |
| `value` | `string[]` | Selected surfaces; `[]` = whole tooth. |
| `onChange` | `(surfaces: string[]) => void` | Emits the new selection in canonical order M, O, D, B, L, I. |
| `conditions?` | `ToothCondition[]` | The tooth's conditions; open ones are tinted beneath the selection. |
| `excludeConditionId?` | `string` | Condition being edited — left out of the tint. |
| `label?` / `error?` | `string` | Field label and error text (rendered like other form fields). |

## Behaviour

- One zone per surface in `surfacesFor(toothNumber)` — never a zone for an invalid surface (no O on
  incisors/canines, no I on premolars/molars).
- Orientation: B on top, L at the bottom; M toward the midline as on the odontogram — right for
  quadrants 1/4 (patient's right), left for quadrants 2/3 (patient's left). Same in both languages
  (the drawing is `dir="ltr"`).
- Zone = `role="button"`, `tabIndex=0`, `aria-pressed`, `aria-label` = translated full name
  (`dental.surface.*`), `data-surface` = letter; click / Enter / Space toggles it.
- *Whole tooth* = kit `Button` with `aria-pressed={value.length === 0}`; clicking it emits `[]`.
  When pressed, the whole crown is highlighted.
- Tint: zones covered by an open (active → danger, monitoring → warning) condition other than
  `excludeConditionId` get `data-existing="active" | "monitoring"`; a condition with no surfaces tints
  every zone. Treated conditions never tint.
- Letters (B, L, M, D, O/I) are drawn upright, never mirrored; the summary line lists the selected
  surfaces' full names, or *Whole tooth*.

## Consumers

| Consumer | Tooth source | Submit |
|---|---|---|
| `ConditionDialog` (add) | selected tooth | `POST /teeth/:id/conditions { surfaces }` |
| `ConditionDialog` (edit, FR-025) | condition's tooth | `PUT /tooth-conditions/:id { surfaces, severity, description }` |
| `ProcedureDialog` | typed tooth number, only when valid | `tooth_surface` on `POST /encounters/:id/procedures` / `PUT /procedures/:id`; invalid surfaces dropped when the tooth changes, all cleared when it is cleared |
