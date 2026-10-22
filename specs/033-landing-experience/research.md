# Research: Landing Experience (033)

## R1 — 2.5D anatomy, no WebGL
**Decision**: original layered SVG (halo, figure with a radial gradient, regions, focus ring), generated from a
half-profile (mirrored, Catmull-Rom smoothed); three depths — body, head (a viewBox zoom on the same drawing) and
mouth (a generated 32-tooth arch); a renderer seam (`AnatomyRenderer`) for a later three.js scene.
**Rationale**: no model licence, tiny (code-generated paths), works on every phone, keeps LCP and the JS budget.
**Alternatives**: three.js + GLB (licence, weight, needs a 2D fallback anyway — later, behind the seam); a stock
illustration (licence and tracing risk).
**Addendum (036, 2026-10-22)**: the owner gave Human Atlas (github.com/slorksmo/Human-Atlas; MIT code, CC BY 4.0
data) as the art-direction reference. 036 keeps this decision — SVG behind the same seam, not its Three.js model of
2,200+ structures (~34–37 MB, hundreds of times the 35 KB chunk budget) — and takes only its look: a see-through body
with a simplified skeleton and the organs as the selectable regions, and a *Skin / Skeleton / Organs* choice. Every
point is written for this project (nothing traced or copied), so no licence notice is needed. See
`specs/036-landing-body-figure/research.md` R1.

## R2 — Honest workspace cards and counts
**Decision**: cards and "N workflows" come only from a specialty's *included* coverage lines; a line may carry a key
from `COVERAGE_KEYS` (tied to a module), giving it an icon, order and a tour step; unkeyed lines are plain cards.
Validation: an included keyed line whose module is a specialty module must be in the specialty's `module_keys`.
**Rationale**: coverage is already the operator-curated "what is built" list; the claims guardrail stays true.
**Alternatives**: a separate `workflow_count` / scene field (drifts from reality); module keys (internal names).

## R3 — Registry freshness
**Decision**: clear the public catalogue cache on every registry / public-plan write; `Cache-Control: public,
max-age=60, stale-while-revalidate=300`; the journey reads `/api/public/specialties` live (idle or first interaction,
4 s timeout, shape check) and falls back to the build snapshot; static pages stay on the snapshot.
**Rationale**: console edits reach the journey within a minute without rebuilding the image.
**Alternatives**: rebuild on change (operational burden); SSR (abandons the static site and its CSP).

## R4 — Bundle budget
**Decision**: `BodyExplorer`, `DentalArchScene`, `StatusScreen` and `Tour` become `lazy()` chunks fetched after
*Explore* (prefetched on CTA hover / focus / idle, not under Save-Data); `scripts/check-budget.mjs` walks the home
page's imports and fails the build over 90 KB gzip (scene chunks ≤ 35 KB).
**Rationale**: the home page already ships ~84.7 KB gzip.

## R5 — Motion
**Decision**: CSS + Web Animations API + View Transitions (with fallback), helpers that settle at once under
`prefers-reduced-motion`; zoom ≤ 600 ms, assembly ≤ 2.5 s, always skippable.
**Alternatives**: framer-motion / GSAP (budget).

## R6 — Real screenshots
**Decision**: Playwright capture against a disposable stack (own database `clinic_system_capture`, Redis DB 4, the demo
clinic with a new `--showcase` story, message providers `log`, `MFA_ENFORCE_PRIVILEGED=false` locally), Arabic and
English, light, desktop 1440×900 and phone 390×844 @2×; `sharp` encodes AVIF + WebP at two widths per device and writes
`src/data/screens.json`; budget: desktop AVIF ≤ 60 KB each, folder ≤ 6 MB; images committed; the tour falls back to the
drawn screens.
**Rationale**: the product is shown as it is, from fictional data only, regenerated each release.

## R7 — Not-yet catalogue
**Decision**: the registry seed adds about twelve *requested* specialties and their regions with drawing anchors;
`seedRegistry` (insert-only, runs at boot) fills `anchor_key` only where null and coverage only where empty.
**Rationale**: the whole body becomes explorable and demand is measured; operator edits are never overwritten.

## R8 — Fonts
**Decision**: WOFF2 versions of Cairo Regular and Bold (OFL permits conversion), preloaded; the greeting stays static.
**Rationale**: the LCP was 2.6–2.7 s on TTF; WOFF2 is ~40 % smaller.
