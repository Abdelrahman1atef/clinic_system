# Tasks: Landing Experience (033)

**Input**: spec.md, plan.md, research.md, data-model.md, contracts/ in `specs/033-landing-experience/`

## Phase 1: Setup
- [X] T001 Renumber the backlog (033 landing-experience, 034 tenant lifecycle and domains, 035 identity memberships,
  036 second specialty) in `phases.md`, `specs/README.md`, `CLAUDE.md`; MVP spec v1.28 header + §26 part 3
  *Experience* rules G27–G31 + endpoint notes; `docs/saas-docs/LANDING_PAGE_SPEC.md` delivery notes
- [X] T002 [P] `landing/src/styles/scene.css` stage tokens (`--color-scene-*`, `--duration-scene`), imported by
  `site.css`; contrast test for the scene text pairs in `landing/test/scene.test.ts`
- [ ] T003 [P] Cairo WOFF2 files (Regular, Bold) in `landing/public/fonts/cairo/` + `site.css` / `Base.astro` preload
  switch (OFL allows conversion); `sharp` as an explicit root devDependency

## Phase 2: Foundational (server + shared logic)
- [X] T004 `server/src/shared/cache.ts` `invalidatePublicCatalog()`; called from `specialty.service.ts` (region and
  specialty create / update / status) and `plan.service.ts` (create / update / setStatus / remove);
  `public.controller.ts` `Cache-Control: public, max-age=60, stale-while-revalidate=300` (via `utils/response.ts`
  option) + `tests/public/freshness.test.ts`
- [X] T005 `specialty.constants.ts` `COVERAGE_KEYS` (key → module) and `BODY_ANCHORS`; `specialty.validator.ts`
  coverage `key` (optional, known) and region `anchor_key` (known or null); service rule (included keyed line's
  specialty module must be in `module_keys`) + `tests/specialties/coverage-keys.test.ts`
- [X] T006 `specialty.seed.ts`: anchors on every region, new regions (brain, ears-nose-throat, heart, lungs, abdomen,
  kidneys, pelvis, bones-joints, mind), twelve *requested* specialties, keyed coverage for the available / partial dental
  specialties; `seedRegistry` fills `anchor_key` only where null and `coverage` only where empty
  + `tests/specialties/seed.test.ts` (idempotent, operator edits kept); refresh `landing/src/data/snapshot.fallback.json`
- [X] T007 `site-event.service.ts` new events (`body_zoom_out`, `workspace_card_opened`, `workspace_build_skipped`,
  `journey_back`) and props (`card`, `depth`, `skipped`, `stage`); `VISITOR_STEPS` `explored`, `proof_completed`;
  `landing/src/islands/track.ts` mirror + `tests/site-events/*` and `landing/test/track.test.ts`
- [X] T008 [P] `landing/src/islands/motion.ts` (+ `landing/test/motion.test.ts`: reduced motion resolves at once,
  zoomViewBox lands on the target, withViewTransition falls back)
- [X] T009 [P] `landing/src/islands/workspace/workspace.ts` (cards, count, not-yet lines; + test)
- [X] T010 [P] `landing/src/islands/registry.ts` `useLiveRegistry` / `fetchRegistry` (+ test: success swaps,
  timeout / bad shape keep the snapshot)

## Phase 3: US1 — greeted, choose how to explore (P1)
- [X] T011 [US1] `Journey.tsx`: scene stage styling, lazy `BodyExplorer` / `DentalArchScene` / `StatusScreen` / `Tour`
  with fixed-height fallbacks and prefetch on CTA hover / focus / idle (not Save-Data); live registry; stages
  `workspace` and `not_yet`; `journey_back`; `landing/scripts/check-budget.mjs` chained into `build` + journey tests

## Phase 4: US2 — explore the body and zoom (P1)
- [X] T012 [US2] `islands/explorer/{anatomy.ts,regions.ts,AnatomyRenderer.ts,SvgAnatomy.tsx,LabelCard.tsx}` +
  `islands/BodyExplorer.tsx` shell (buttons, Whole person chip, skin overlay, Escape / Zoom out, focus to heading);
  new journey strings (en/ar) + `landing/test/explorer.test.tsx`

## Phase 5: US3 — workspace assembles (P1)
- [X] T013 [US3] `islands/DentalArchScene.tsx` (+ generic `islands/RegionScene.tsx`), scene registry by top-level
  specialty; skip; partial not-yet list; scene strings + `landing/test/workspace-scene.test.tsx`

## Phase 6: US4 — real screens (P2)
- [X] T014 [US4] `server/src/cli/demo/showcase.ts` + `demo-clinic --showcase --json` (full perio exam, accepted phased
  plan, insurer share, open visit with intake — through the services) + `tests/cli/demo-showcase.test.ts`
- [X] T015 [US4] `e2e/screens/{stack.ts,capture.config.ts,capture.spec.ts}` (own DB `clinic_system_capture`, Redis DB 4,
  ar/en light, desktop 1440×900 and phone 390×844 @2×) and `landing/scripts/encode-screens.mjs` (AVIF + WebP, widths,
  manifest `landing/src/data/screens.json`, budget); captured images committed in `landing/public/screens/`
- [X] T016 [US4] `Tour.tsx` on `<picture>` from the manifest, phone source, dimensions, lazy, next prefetched, caption
  "fictional demo clinic", MockScreen + "Illustrative" fallback; `SpecialtyPage.astro` first step static + tests

## Phase 7: US5 — not-yet specialty (P2)
- [X] T017 [US5] `StatusScreen.tsx` on the dark stage (copy kept, count only when published) + test

## Phase 8: US6 — always current (P2)
- [X] T018 [US6] console `admin/src/components/registry/{SpecialtyEditor,RegionDialog}.tsx` (coverage key select,
  anchor select), *View on site* link (`VITE_PUBLIC_SITE_URL`) + admin tests; `docs/operations/public-site.md`
  (freshness, capture and encode steps, existing-database coverage note)

## Phase 9: US7 — measure (P3)
- [X] T019 [US7] console Funnel steps `explored`, `proof_completed` (`admin/src/pages/Funnel.tsx`, `api/demand.ts`,
  locales) + test

## Phase 10: Polish
- [ ] T020 Docs: CLAUDE.md 033 block, phases ticks, status-report hand-off, todo-later owner items (art direction,
  screenshots approval, new specialties' copy, a 3D renderer later)
- [ ] T021 Gate: server per folder (one runner), landing / console / client / kit suites, lint, typecheck, builds,
  claims, budget, screens budget
- [ ] T022 Lighthouse mobile ar `/` and en `/en/` (performance ≥ 94, accessibility 100, LCP text < 2.5 s target / no
  regression, CLS < 0.1) recorded in quickstart.md
- [ ] T023 Headless walk (pointer path, keyboard-only path, reduced motion, API offline) recorded in quickstart.md
- [ ] T024 Commit, `git merge --no-ff` into `master`, push both branches; memory note
