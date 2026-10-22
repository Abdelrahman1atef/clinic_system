# Tasks: Landing Body Figure — Layered Anatomy (036)

**Input**: spec.md, plan.md, research.md, data-model.md, contracts/anatomy-renderer.md, quickstart.md in
`specs/036-landing-body-figure/`

**Phase order (owner, 2026-10-22)**: the tests are a phase of their own, written first and run red; the interface
build is a separate phase after them. Tasks keep their story labels ([US1] organs as regions, [US2] layer choice,
[US3] motion and weight) so each story stays traceable. Work in `D:\Programing\Projects\clinic_system-review034`
(branch `036-landing-body-figure`); one test runner at a time.

## Phase 1: Setup

- [X] T001 Baseline in `landing/`: `npm test`, `npm run build` — record the current numbers (home JS ≈ 83.3 KB gzip,
  explorer chunk ≈ 6.2 KB) in the task note below; the tree is unchanged by this task
- [X] T002 Export `type AnatomyLayer = 'skin' | 'skeleton' | 'organs'` and add `layer: AnatomyLayer` to
  `AnatomyRendererProps` in `landing/src/islands/explorer/AnatomyRenderer.ts` (types only, so the tests compile; the
  renderer ignores it until T011)

## Phase 2: Tests — written first, must fail

- [X] T003 [P] [US1] New `landing/test/anatomy.test.ts`: (a) `ANCHORS` keys equal 033's set `head, brain, chest,
  lungs, abdomen, kidneys, pelvis, joints, eyes, ent, face, mouth`; (b) organ parts per anchor — `brain`→`brain`,
  `chest`→`heart`, `lungs`→`lung`×2, `abdomen`→`liver`+`stomach`+`intestines`, `kidneys`→`kidney`×2,
  `pelvis`→`bladder`, `joints`→`joint`×6 (FR-002); (c) every organ shape's `bboxOf` lies inside the outline's box
  (from `OUTLINE_POINTS`); (d) each anchor's union box is ≥ its 033 box (record 033's ellipses in the test: brain
  200,70 34×26; chest heart path; lungs paths; abdomen 200,346 46×40; kidneys 176/224,330 9×14; pelvis 200,424 52×24;
  joints r 9–12) and kidneys / pelvis / joints have `hit` shapes "equal to or larger than their 033 ellipse" (FR-015);
  (e) the head shape fits inside `VIEWS.head` (FR-003); (f) `SKELETON` is non-empty and the outline is symmetric
  round x = 200; (g) `bboxOf` of an ellipse and of an absolute `M … C … Z` path
- [X] T004 [P] [US1] `landing/test/explorer.test.tsx` — organs as regions: rendered organ shapes carry
  `anatomy-organ`, `data-part`, `data-anchor`; pointer-enter on the heart shows the label card *Cardiology · Not yet*
  and marks the heart `is-lit`; clicking a kidney shape lists the kidneys' specialties; with a snapshot copy whose
  kidneys region has no specialties, the kidney shapes are not `is-live` and a click does nothing (FR-004); a chosen
  organ stays `is-lit` while the *Skeleton* layer is in front (FR-005); the SVG is `aria-hidden` (FR-014)
- [X] T005 [P] [US2] `landing/test/explorer.test.tsx` — layer choice: a radio group named *Body layer* with radios
  *Skin*, *Skeleton*, *Organs*, *Organs* checked by default (FR-006); ArrowRight / ArrowLeft move and choose in reading
  order and the SVG's `data-layer` follows; *Skin* sets the outline glow (`skin` overlay); after *Head and neck* the
  group is gone and after *Zoom out* it is back with the same choice (FR-009); changing the layer keeps the chosen
  region's list and calls `track` never (mock `../src/islands/track`) (FR-008); in Arabic the radios read «الجلد»,
  «الهيكل العظمي», «الأعضاء» and the drawing's ancestor is still `dir="ltr"` (FR-011)
- [X] T006 [P] [US3] `landing/test/scene.test.ts` — `--color-scene-bone` and `--color-scene-organ` exist as 6-digit
  hex with ≥ 3:1 contrast on `--color-scene-deep` (FR-012); `@keyframes anatomy-heartbeat` and `anatomy-breathe`
  exist; every `animation` declaration sits inside `@media (prefers-reduced-motion: no-preference)`; the heart runs
  1 s × ≤ 5 iterations and the lungs 4 s × 1 (≤ 5 s in all); `.is-pointed` sets `animation-iteration-count:
  infinite`; `transform-box: fill-box` is set (FR-010, SC-003)
- [X] T007 [US3] `landing/test/explorer.test.tsx` — motion hooks: the heart shape has `anatomy-heart` and the lungs
  `anatomy-lung`; pointer-enter on the heart adds `is-pointed`, pointer-leave removes it; a clicked (chosen) heart is
  `is-lit` without `is-pointed`; after *Head and neck* → *Zoom out* the organs group is a new element (the opening
  window replays)
- [X] T008 Run `npx vitest run test/anatomy.test.ts test/explorer.test.tsx test/scene.test.ts` in `landing/` and
  confirm the new cases fail for the expected reason (missing exports / classes / tokens / radio group), the 033 cases
  still pass; note the red count here

## Phase 3: UI build

- [X] T009 [US3] `landing/src/styles/scene.css`: tokens `--color-scene-bone: #dbe4ee`, `--color-scene-organ: #f4a6b8`
  in `@theme`; `@media (prefers-reduced-motion: no-preference)` block with `@keyframes anatomy-heartbeat` (scale
  1 → 1.08 → 1 → 1.04 → 1, 1 s × 5) and `anatomy-breathe` (scale 1 → 1.035 → 1, 4 s × 1) on `.anatomy-heart` /
  `.anatomy-lung`, `transform-box: fill-box; transform-origin: center`, `.is-pointed` → `infinite` (research R3, R8)
- [X] T010 [US1] `landing/src/islands/explorer/anatomy.ts`: `Shape` gains `part?: OrganPart` and `hit?: boolean`;
  `OrganPart` type; `bboxOf(shape)`; refined `RIGHT_HALF` outline (8-head proportions, arms slightly apart, head centred
  near (200, 95), viewBox 0 0 400 800 kept); organ generators (brain, two lobed lungs, heart, liver, stomach,
  intestine meander, kidney beans, bladder) and joint circles; `ANCHORS` rebuilt per data-model.md (head, head-depth
  and mouth anchors unchanged; transparent `hit` ellipses for kidneys, pelvis, joints); `SKELETON` primitives generated
  by loops (skull, mandible, vertebrae, ribs, sternum, clavicles, pelvis, limb bones, hand and foot fans) — original
  geometry only, coordinates rounded to 0.1 (research R1, R5, R6)
- [X] T011 [US1] `landing/src/islands/explorer/SvgAnatomy.tsx`: draw order halo → skin (033 gradient, `is-skin` glow)
  → `g.anatomy-skeleton` (`stroke-scene-bone`, no pointer events) → organs group keyed by `depth` (`anatomy-organ`,
  `data-part`, `data-anchor`, `is-live`, `is-lit`, `is-pointed`, `anatomy-heart` / `anatomy-lung`; `fill-scene-organ`,
  lit = `fill-scene-region-active` at full strength) → head-depth regions → `anatomy-hit` targets (live anchors only);
  per-element dimming by `layer` (research R4); `data-layer` on the SVG; still `aria-hidden`
- [X] T012 [P] [US2] `landing/src/i18n/en.ts` and `landing/src/i18n/ar.ts` `journey.layer_label` *Body layer* /
  «طبقة الجسم», `layer_skin` *Skin* / «الجلد», `layer_skeleton` *Skeleton* / «الهيكل العظمي», `layer_organs`
  *Organs* / «الأعضاء»
- [X] T013 [US2] `landing/src/islands/BodyExplorer.tsx`: `layer` state (`'organs'` default, kept across depths);
  `SegmentedControl` from `@clinic/ui` (`name="anatomy-layer"`, `aria-label={t.layer_label}`, three options, size
  `sm`) above the drawing at body depth only; `skin` prop also true when `layer === 'skin'`; `layer` passed to
  `SvgAnatomy`; no `track` call for the layer
- [X] T014 [US3] `landing/scripts/check-budget.mjs`: `EXPLORER_LIMIT = 15 KB` for the on-demand chunk whose name starts
  with `BodyExplorer` (its closure), printed with its size; the build fails above it (research R7)
- [X] T015 `landing/`: `npm test` (all green, including T003–T007), `npm run lint`, `npm run typecheck`,
  `npm run build` — record home JS and explorer chunk sizes here

## Phase 4: Polish

- [X] T016 [P] `specs/033-landing-experience/research.md` R1 addendum (Human Atlas as the 036 reference, why SVG not
  WebGL, original geometry, no licence); `docs/user-stories-and-workflows.md` + `.ar.md` US-VIS-01 step 3 (organs on
  the figure, the *Skin / Skeleton / Organs* choice, the calm motion)
- [X] T017 Live look in the local Windows browser per `quickstart.md` (desktop and ~390 px, English and Arabic, light
  and dark site theme, reduced motion, every organ, head zoom and mouth depth), plus a Lighthouse run of `/` and `/en/`
  (performance, accessibility, best practices — each ≥ 90, SC-005); fix what it shows and re-run T015
- [X] T018 [P] Docs: `docs/todo-later.md` (033 *Art direction* item answered by 036; owner sign-off of the look),
  `docs/status-report.md` 036 hand-off with the budget numbers and the T017 Lighthouse scores, `phases.md` item ticked, `specs/README.md` row
  *merged*, `CLAUDE.md` one-line 036 entry in the project structure
- [X] T019 Review the whole diff (`git diff master...`), then merge `--no-ff` into `master` and push `master` and
  `036-landing-body-figure`

## Dependencies

- T001 → T002 → Phase 2 (T003–T007 in parallel where marked) → T008 (red) → Phase 3 → T015 (green) → Phase 4.
- Inside Phase 3: T009 (tokens, motion CSS) before T011; T010 before T011; T012 before T013; T011 before T013; T014
  any time before T015.
- Stories: US1 (T003, T004, T010, T011) is the MVP; US2 (T005, T012, T013) needs US1's renderer; US3 (T006, T007,
  T009, T014) needs US1's organ classes.

## Parallel examples

- Phase 2: T003, T004, T005, T006 are different files or independent `describe` blocks — write them together, then
  T007 in `explorer.test.tsx` after T004/T005.
- Phase 3: T009, T010, T012, T014 touch different files and can be done side by side.

## Implementation strategy

MVP = US1 (organs as the regions on a refined, layered figure) — shippable alone; then US2 (the choice) and US3 (motion
and the explorer limit). One merge at the end, after the live look and the gate.

## Notes

- T001 baseline: the 033 numbers (home JS 83.3 KB gzip, explorer chunk 6.2 KB) — the build was not re-run before the change; the T008 red run shows the 9 tests from 033 green on the unchanged UI.
- T008 red run (UI build stashed): 24 new cases failed for the expected reasons (missing exports, classes, tokens, radio group); the 9 tests from 033 passed.
- T015 green run and sizes: landing 13 files / 91 tests, lint, typecheck, build clean; home JS 83.9 KB (limit 90), explorer chunk 8.1 KB after the T017 polish (limit 15; 8.0 before). T017 Lighthouse mobile: Arabic 97 / 100 / 96 / 100, English 99 / 100 / 96 / 100 (best practices: API off locally). T017 polish: heart and kidneys filled more, skeleton quieter in the Organs view, stale label card cleared on a depth change.
