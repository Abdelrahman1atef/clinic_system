# Data Model: Landing Body Figure (036)

Drawing data only — generated in code at module load, nothing stored or sent. Builds on 033's `Anchor` model in
`landing/src/islands/explorer/anatomy.ts`.

## Layer (new, view state)

| Value | Front (full strength) | Dimmed | Also |
|---|---|---|---|
| `organs` (default) | organs | skin fill lighter, skeleton faint | — |
| `skeleton` | bones and joints | organs, skin fill | — |
| `skin` | outline + surface | organs, skeleton | lights the outline as the `skin` overlay (033 G29) |

Held in `BodyExplorer` state for the visit; survives zooming to head / mouth and back; never stored.

## Shape (extended)

| Field | Type | Rule |
|---|---|---|
| `kind` | `'ellipse' \| 'path'` | as in 033 |
| `cx, cy, rx, ry` / `d` | number / string | absolute coordinates in the 0 0 400 800 view; paths use only absolute `M C L Q Z` |
| `part` (new) | `OrganPart?` | `brain, heart, lung, liver, stomach, intestines, kidney, bladder, joint` — styling and motion |
| `hit` (new) | `boolean?` | transparent pointer target; at least the 033 ellipse of its anchor |

## Anchor → organs (body depth)

| Anchor (033 key) | Parts drawn | Hit target |
|---|---|---|
| `head` | head glow (zooms to the head depth) | head ellipse (033) |
| `brain` | brain | the shape itself |
| `chest` | heart | the shape itself |
| `lungs` | lung × 2 | the shapes |
| `abdomen` | liver, stomach, intestines | the shapes |
| `kidneys` | kidney × 2 | ellipse ≥ 9 × 14 each |
| `pelvis` | bladder (+ pelvic bowl in the skeleton) | ellipse ≥ 52 × 24 |
| `joints` | joint × 6 (shoulders, elbows, knees) | circles ≥ the 033 radii |

Head depth (`eyes`, `ent`, `face`, `mouth`) and mouth depth (`teeth`, `gums`, `jaw`) keep their 033 shapes. `skin` and
`whole` stay overlay / chip anchors with no shape.

## Skeleton (new, decorative)

Generated primitives with no anchor: skull, mandible, spine (vertebra loop), ribs (loop), sternum, clavicles, pelvis,
humerus / radius / ulna, femur / tibia / fibula, hands and feet (line fans). Joints belong to the `joints` anchor above.

## Validation rules (tests)

- Every body anchor except `head`, `skin`, `whole` has ≥ 1 shape with a `part` (FR-002).
- Every organ shape's box lies inside the outline's box; the head anchor still frames inside `VIEWS.head` (FR-003).
- Each anchor's target box (union of its shapes) is ≥ its 033 box (FR-015).
- `ANCHORS` keys equal 033's keys (no anchor added or removed; server `BODY_ANCHORS` unchanged).
