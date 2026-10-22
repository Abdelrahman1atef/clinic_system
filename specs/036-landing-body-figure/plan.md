# Implementation Plan: Landing Body Figure — Layered Anatomy

**Branch**: `036-landing-body-figure` | **Date**: 2026-10-22 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/036-landing-body-figure/spec.md`

## Summary

Replace the explorer's plain body shapes with original, code-generated layered anatomy — a refined outline (skin), a
simplified skeleton, and organs that are the selectable regions — inspired by Human Atlas's look but built as compact
SVG behind 033's renderer seam (no WebGL, no model files, no copied data). A *Skin / Skeleton / Organs* choice (the
kit's `SegmentedControl`, a radio group) brings one layer forward at body depth. The heart and lungs move for at most
5 seconds when the body appears and again while pointed at (CSS keyframes inside `prefers-reduced-motion:
no-preference`, WCAG 2.2.2). Anchors, button list, label cards, zoom and events stay as 033 built them. The explorer
chunk stays ≤ 15 KB gzip, now enforced by `check-budget.mjs`. `landing/` only — no server, console or clinic change.

## Technical Context

**Language/Version**: TypeScript 5 — Astro ~7.3 static site with React 19 islands (`landing/`)

**Primary Dependencies**: existing only — React, `@clinic/ui` (`SegmentedControl`, `Button`, `cn`), Tailwind CSS 4
tokens; no new dependency

**Storage**: N/A (the layer choice is component state for the visit; no browser storage)

**Testing**: Vitest + React Testing Library (jsdom) in `landing/test/`; build checks `check-budget.mjs` +
`check-claims.mjs`; live look in the local Windows browser (`astro preview`)

**Target Platform**: the static public site (modern evergreen browsers; `transform-box` on SVG is supported by all of
them since 2018)

**Project Type**: web front-end (public site island)

**Performance Goals**: home JS ≤ 90 KB gzip (today 83.3 KB — unchanged, the explorer is on demand); explorer chunk
≤ 15 KB gzip (today 6.2 KB); every on-demand chunk ≤ 35 KB; zoom ≤ 600 ms (033); no layout shift (the drawing keeps
its 1:2 box); motion on the compositor (CSS `transform` only)

**Constraints**: tokens only (architecture test), kit controls only (no raw `<button>`), EN/AR parity, the drawing
`aria-hidden` and `dir="ltr"`, CSP without inline style attributes in server-rendered HTML (the explorer renders on the
client, as in 033), WCAG 2.2.2 motion window, reduced motion = no figure motion

**Scale/Scope**: 1 renderer, ~12 organ shapes, ~40 skeleton primitives, 4 i18n keys × 2 languages, 2 test files
extended (`explorer`, `scene`) + 1 new (`anatomy`)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status |
|---|---|
| I. Spec is the source of truth — MVP amended first (v1.32 §26 G33–G34, `51de0a8`, clarified `1a2f5f8`); the feature cites it | ✅ |
| II. Roadmap — `phases.md` item *Public site — layered body figure (036)* added; ticked at the end | ✅ |
| III. Bilingual — the four new strings in `landing/src/i18n/{en,ar}.ts` (parity test); the choice follows the page direction; the drawing stays left-to-right by design (G29) | ✅ |
| IV. Design system — the kit's `SegmentedControl` (no raw buttons); new colours as stage tokens in `scene.css` `@theme`; utilities only | ✅ |
| V. API envelope / VI. Layering / VII. Security / VIII. Tenancy — not touched (no request, no server code, no data) | ✅ n/a |
| IX. Tests — every FR and SC mapped to a landing test or a build check, tests written first (owner: separate Tests phase) | ✅ |
| Dependencies — none added (Complexity Tracking empty) | ✅ |

Post-design re-check (after Phase 1): unchanged — the contracts add one prop and data fields, no new primitive in the
kit (the `SegmentedControl` exists since 014), no new dependency. ✅

## Project Structure

### Documentation (this feature)

```text
specs/036-landing-body-figure/
├── spec.md
├── plan.md              # this file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   └── anatomy-renderer.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
landing/src/islands/explorer/anatomy.ts        refined outline, skeleton, organ shapes per anchor (+ part, hit), bbox helper
landing/src/islands/explorer/AnatomyRenderer.ts  props: + layer
landing/src/islands/explorer/SvgAnatomy.tsx    layers (halo → skin → skeleton → organs → hit targets), dimming, motion classes
landing/src/islands/BodyExplorer.tsx           layer state + SegmentedControl at body depth; skin glow on the Skin layer
landing/src/styles/scene.css                   --color-scene-bone, --color-scene-organ; heartbeat / breathe keyframes (no-preference only)
landing/src/i18n/{en,ar}.ts                    journey.layer_label, layer_skin, layer_skeleton, layer_organs
landing/scripts/check-budget.mjs               explorer chunk limit 15 KB
landing/test/{anatomy.test.ts (new), explorer.test.tsx, scene.test.ts}
specs/033-landing-experience/research.md       R1 addendum (Human Atlas reference)
docs/{todo-later.md,status-report.md}, phases.md, specs/README.md, CLAUDE.md
```

**Structure Decision**: the public-site workspace only; the renderer seam of 033 (`AnatomyRenderer`) is kept and
extended, so a later 3D renderer would still plug in behind the same props.

## Phases

See [tasks.md](tasks.md). Owner rule (2026-10-22): **Tests** (written first, failing) and **UI build** are separate
phases — setup → tests (US1–US3, must fail) → UI build (geometry, renderer, choice, motion) → polish (docs, budget
numbers, live look, gate, merge).

## Complexity Tracking

None — no new dependency, no server or data change.
