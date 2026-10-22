# Contract: Anatomy renderer and explorer (036)

The seam of 033 (`landing/src/islands/explorer/AnatomyRenderer.ts`) — the explorer owns state, a renderer only draws.

## `AnatomyRendererProps`

```ts
type AnatomyLayer = 'skin' | 'skeleton' | 'organs';

interface AnatomyRendererProps {
  depth: Depth;                 // 'body' | 'head' | 'mouth' (033)
  live: string[];               // anchors with specialties — only these react (033)
  active: string | null;        // chosen anchor (033)
  hover: string | null;         // hovered / focused anchor (033)
  skin: boolean;                // outline glow (033) — the explorer also sets it when layer === 'skin'
  layer: AnatomyLayer;          // NEW (036): which layer is in front
  onHover: (anchor: string | null) => void;
  onSelect: (anchor: string) => void;
}
```

## DOM contract of the SVG renderer (for tests and styles)

| Element | Contract |
|---|---|
| `svg.anatomy-body` | `aria-hidden="true"`, inside an ancestor with `dir="ltr"`; `data-layer` = the `layer` prop |
| organ shapes | class `anatomy-organ`, `data-part` = the shape's `part`, `data-anchor` = its anchor key; `is-live` when in `live`; `is-lit` when the anchor is `hover` or `active` (glow, full strength); `is-pointed` when it is `hover` (motion) |
| heart / lungs | additionally `anatomy-heart` / `anatomy-lung` (motion hooks); inside a group keyed by `depth` (opening window replays on return) |
| skeleton | `g.anatomy-skeleton`, decorative, no pointer events |
| hit targets | class `anatomy-hit` (transparent, pointer events only when the anchor is live) |
| motion | only CSS: `@media (prefers-reduced-motion: no-preference)` → heart 1 s × 5, lungs 4 s × 1; `.is-pointed` → `infinite`; a chosen-only organ (`is-lit` without `is-pointed`) glows without moving |

## Explorer (`BodyExplorer`) contract

- State `layer: AnatomyLayer = 'organs'`, kept across depth changes.
- At body depth only: `SegmentedControl name="anatomy-layer" aria-label={t.layer_label}` with options
  `skin` / `skeleton` / `organs` (`t.layer_skin`, `t.layer_skeleton`, `t.layer_organs`), placed above the drawing.
- Changing the layer calls no `track(...)` and changes neither `active`, `hover`, the button list nor `depth`.
- `skin` prop = `hover === 'skin' || active?.anchor === 'skin' || layer === 'skin'`.

## Copy (both dictionaries, `journey.*`)

| Key | en | ar |
|---|---|---|
| `layer_label` | Body layer | طبقة الجسم |
| `layer_skin` | Skin | الجلد |
| `layer_skeleton` | Skeleton | الهيكل العظمي |
| `layer_organs` | Organs | الأعضاء |
