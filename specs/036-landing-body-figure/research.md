# Research: Landing Body Figure (036)

## R1 — Human Atlas as the reference, SVG as the medium

- **Decision**: take Human Atlas's *look* only — a translucent body with the skeleton and organs visible inside and
  system layers (skin / skeleton / organs) — and draw it as original SVG generated in code behind 033's renderer seam.
- **Rationale**: Human Atlas (github.com/slorksmo/Human-Atlas; MIT code, CC BY 4.0 anatomy data) renders a Three.js
  model of 2,200+ structures from roughly 34–37 MB of geometry. The site's budgets are 90 KB gzip for the home page and
  35 KB for an on-demand chunk (033 G29); the explorer is 6.2 KB today. A WebGL scene plus any model would exceed the
  chunk budget hundreds of times over and need a capability check, a fallback and a licence notice. Simple vector
  shapes keep the figure crisp at every size, theme-able through tokens, and under 15 KB.
- **Originality**: geometry comes from point lists written for this project (proportion grid of 033: 8 heads, head at
  (200, 95), viewBox 0 0 400 800), mirrored and smoothed by the existing `smoothClosed` / `smoothOpen`. Nothing is
  traced or copied from Human Atlas or any atlas, so no attribution is required; the reference is recorded here and in
  033's research R1 addendum.
- **Alternatives**: Three.js renderer (rejected — budget, complexity; stays possible later behind the seam); a
  pre-drawn SVG asset (rejected — larger than code-generated paths, harder to keep original and token-coloured);
  polishing today's silhouette only (rejected by the owner).

## R2 — The layer choice is a radio group (`SegmentedControl`)

- **Decision**: use `@clinic/ui` `SegmentedControl` (014 research R1): a radio group of buttons, one tab stop on the
  chosen option, arrow keys move and choose in reading order (mirrored in Arabic), Home/End, `aria-label` names the
  group. Options *Skin / Skeleton / Organs*, value `organs` by default, `allowDeselect` off.
- **Rationale**: WAI-ARIA APG keeps `aria-pressed` for two-state toggles; a mutually exclusive set is a radio group
  (clarification 2026-10-22). Reusing the kit primitive satisfies constitution IV and costs little (already shared code).
- **Alternatives**: three `Button`s with `aria-pressed` (rejected — wrong semantics, extra keyboard logic); a `Select`
  (rejected — hides the options, one more click).

## R3 — Motion: CSS keyframes, a 5-second window, wake on pointing

- **Decision**: two `@keyframes` in `scene.css`, applied only inside `@media (prefers-reduced-motion: no-preference)`:
  `anatomy-heartbeat` (scale 1 → 1.08 → 1 → 1.04 → 1, 1 s, ease-out) and `anatomy-breathe` (scale 1 → 1.035 → 1, 4 s,
  ease-in-out). The opening window is the iteration count — heart `5` × 1 s, lungs `1` × 4 s — so the motion that
  starts by itself ends within 5 s without timers. A lit heart or lung (hover, or its button focused) gets
  `animation-iteration-count: infinite` and stops when it is no longer lit. `transform-box: fill-box;
  transform-origin: center` so each organ scales round its own centre. The organ groups are keyed by depth, so
  returning to the body view replays the opening window.
- **Rationale**: WCAG 2.2.2 (Level A) asks for a pause mechanism for motion that starts automatically, lasts more than
  5 s and runs beside other content; motion started by the visitor's pointing is not automatic. CSS `transform`
  animations run on the compositor (no layout), stop live when the OS preference changes (media query), and cost no
  JavaScript. 60 beats a minute and a 4-second breath are calm resting rates.
- **Alternatives**: WAAPI from `motion.ts` (rejected — JS timers and listeners for what CSS does declaratively); an
  endless loop with a pause button (rejected — extra control in the drawing); SMIL `<animate>` (rejected — ignores the
  reduced-motion media query unless scripted).

## R4 — Layers and dimming

- **Decision**: draw order halo → skin (outline with the 033 radial gradient) → skeleton → organs → head-depth regions
  → invisible hit targets. The chosen layer is drawn at full strength; the others are dimmed by per-element opacity
  classes (skin view: organs and skeleton ~25 %; skeleton view: bones 100 %, organs ~30 %, skin fill lighter; organs
  view: organs 100 %, bones ~25 %). A lit organ always gets full opacity and the region-active colour (so it is never
  hidden by a group opacity). *Skin* also sets the existing `skin` prop (the outline glow of 033).
- **Rationale**: per-element opacity avoids group opacity capping a lit child; it keeps hit testing on the real shapes.
- **Alternatives**: hiding non-chosen layers (rejected — loses the "see-through body" look); SVG masks/filters per
  layer (rejected — costlier to render on phones).

## R5 — Geometry budget and shape inventory

- **Decision**: organs — brain (folded ellipse path), lungs (two lobed paths), heart, liver, stomach, intestines (a
  generated meander), kidneys (bean paths), bladder; joints (shoulders, elbows, knees) as glowing circles. Skeleton —
  skull outline, jaw, spine as a loop of vertebra dots, 10 rib arcs per side by loop, clavicles, sternum, pelvis path,
  limb bones as round-capped lines, hands and feet as short line fans. All coordinates rounded to 0.1 and generated
  once at module load.
- **Rationale**: loops and mirroring keep the source small (target +6–7 KB gzip over today's 6.2 KB); every organ is
  inside the outline; the head stays at the 033 position so `VIEWS.head` still frames it.

## R6 — Pointer targets and testable geometry

- **Decision**: each `Shape` gets an optional `part` (heart, lung, liver, stomach, intestines, kidney, bladder, joint,
  brain) for styling and tests, and small organs (kidneys, bladder, joints) carry a transparent `hit` ellipse equal to
  or larger than their 033 ellipse. A pure `bboxOf(shape)` (paths are absolute `M/C/L/Q/Z` coordinate pairs) lets
  tests prove each anchor's target is at least the 033 box and every organ sits inside the outline.
- **Rationale**: jsdom has no `getBBox`; deterministic geometry makes FR-002 and FR-015 unit-testable.

## R7 — Enforcing the 15 KB explorer target

- **Decision**: `check-budget.mjs` adds `EXPLORER_LIMIT = 15 KB` for the on-demand chunk whose file name starts with
  `BodyExplorer` (its closure, as for the 35 KB rule) and prints its size; the build fails above it.
- **Rationale**: SC-002 is then checked on every build, like 033's limits.

## R8 — Tokens

- **Decision**: `--color-scene-bone: #dbe4ee` (soft bone white) and `--color-scene-organ: #f4a6b8` (soft coral), both
  6-digit hex in `scene.css` `@theme` → `fill-scene-bone`, `stroke-scene-bone`, `fill-scene-organ`… utilities; lit
  organs keep `scene-region-active`. Contrast on `--color-scene-deep` (#07090c): bone ≈ 15:1, organ ≈ 10:1 (≥ 3:1
  required, checked by `scene.test.ts`). The stage stays dark in both site themes (`data-theme="dark"` island of 033).
- **Rationale**: a warm organ colour separates organs from the cyan line work, as Human Atlas separates systems by
  colour; tokens keep the architecture test green.
