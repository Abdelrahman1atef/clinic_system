# Implementation Plan: Landing Experience

**Branch**: `033-landing-experience` | **Date**: 2026-10-20 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/033-landing-experience/spec.md`

## Summary

Turn the public site's journey into the owner's "Meet your clinic before you create it" experience: a dark stage, a
2.5D layered body with label cards and zoom (body → head → dental arch), a workspace scene that assembles from the
specialty's included coverage, a tour on real screenshots captured from the demo clinic, live registry reads with the
build snapshot as fallback, a broad not-yet catalogue, and funnel events — inside the existing budgets (text LCP, home
JS ≤ 90 KB gzip). Server changes are small (cache freshness, coverage keys and anchors, seed, events, demo showcase);
no schema change.

## Technical Context

**Language/Version**: TypeScript 5 (Node 24 server; Astro ~7.3 + React 19 islands; Vite console)
**Primary Dependencies**: existing — Express, Prisma, Astro, React, @clinic/ui, lucide-react, Playwright (e2e), sharp
(already installed via Astro; made an explicit root devDependency)
**Storage**: PostgreSQL (registry JSON coverage, regions' anchor_key — no schema change), Redis (public catalogue cache)
**Testing**: Jest + Supertest (server), Vitest + RTL (landing, console), Playwright (capture), headless walk
**Target Platform**: static public site behind Caddy; API; console
**Performance Goals**: Lighthouse mobile ≥ 94 performance, 100 accessibility; LCP text, no regression (target < 2.5 s);
home JS ≤ 90 KB gzip (build-checked); scene chunks ≤ 35 KB; CLS < 0.1; zoom ≤ 600 ms; assembly ≤ 2.5 s
**Constraints**: CSP (`img-src 'self' data:`, `connect-src 'self' <api>`; no inline style attributes in server-rendered
HTML), tokens only, kit controls only, claims guardrail, EN/AR parity, anatomy not mirrored in Arabic
**Scale/Scope**: ~20 regions, ~25 specialties, 7 tour steps × 2 languages × 2 devices

## Constitution Check

| Principle | Status |
|---|---|
| Spec-driven (spec, plan, tasks, analyze before code; MVP spec amended to v1.28 §26 part 3) | ✅ |
| Bilingual (every string EN/AR, RTL with logical utilities; anatomy drawings fixed left-to-right by design) | ✅ |
| Design system (kit controls; scene colours as tokens in `landing/src/styles/scene.css` `@theme`) | ✅ |
| API envelope (`utils/response.ts`; cache header via a response option) | ✅ |
| Layering (validators on console writes; Prisma only in repositories; the seed through the repository) | ✅ |
| Security (no new public write; public reads unchanged; screenshots from fictional data only) | ✅ |
| Audit (console registry writes already audited by the platform audit middleware) | ✅ |
| Tenancy (no clinic data; public registry only) | ✅ |
| Tests first-class (server, landing, console, capture budget, walk, Lighthouse) | ✅ |

## Project Structure

```text
server/src/shared/cache.ts                         invalidatePublicCatalog()
server/src/modules/specialty/                     constants (COVERAGE_KEYS, BODY_ANCHORS), validator, service, seed
server/src/modules/plan/plan.service.ts           cache clear on public-plan writes
server/src/modules/public/public.controller.ts    Cache-Control on registry and plans reads
server/src/modules/site-event/site-event.service.ts   new events / props / funnel steps
server/src/cli/demo/showcase.ts + demo-clinic.ts  --showcase --json
landing/src/styles/scene.css                       stage tokens
landing/src/islands/{motion.ts,registry.ts}
landing/src/islands/explorer/{anatomy,regions,AnatomyRenderer,SvgAnatomy,LabelCard}.ts(x)
landing/src/islands/workspace/workspace.ts
landing/src/islands/{BodyExplorer,DentalArchScene,RegionScene,Journey,Tour,StatusScreen,track}.tsx
landing/src/data/{screens.json,snapshot.fallback.json}
landing/scripts/{check-budget.mjs,encode-screens.mjs}
landing/public/{fonts/cairo/*.woff2,screens/*}
e2e/screens/{stack.ts,capture.config.ts,capture.spec.ts}
admin/src/components/registry/{SpecialtyEditor,RegionDialog}.tsx, admin/src/pages/Funnel.tsx
```

## Phases

See [tasks.md](tasks.md): setup (renumbering, spec v1.28, tokens, fonts) → foundational (server freshness, keys and
anchors, seed, events; motion, workspace, registry helpers) → US1 journey shell and lazy scenes → US2 explorer → US3
workspace scene → US4 showcase, capture, tour → US5 not-yet screen → US6 console → US7 funnel → polish (docs, gate,
Lighthouse, walk, merge).

## Complexity Tracking

None — no schema change, no new dependency beyond making `sharp` explicit.
