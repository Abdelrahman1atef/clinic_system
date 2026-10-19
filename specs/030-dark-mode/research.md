# Research: Dark Mode (030)

Decisions taken for the plan. Each: **Decision**, **Rationale**, **Alternatives considered**.

## R1 — How the theme switches: token overrides on a `data-theme` attribute

**Decision**: Light values stay in the kit's `@theme` block (`packages/ui/styles/tokens.css`), which Tailwind 4 emits as
CSS custom properties on `:root` and every utility reads through `var(--color-…)`. A new
`packages/ui/styles/themes.css` (imported by `styles/index.css` after the tokens) holds, inside `@media screen`:

- `[data-theme='dark'] { --color-…: <dark>; …; color-scheme: dark; }` — the dark set;
- `[data-theme='light'] { --color-…: <light>; …; color-scheme: light; }` — the light set again, for light islands
  inside a dark page (R8) and the gallery's light column.

The `<html>` element carries `data-theme="light" | "dark"` — always the **resolved** theme (System is resolved in
script, R4/R5). Custom properties inherit, so the nearest ancestor with the attribute decides the values; an island is
just an element with `data-theme="light"`.

**Rationale**: no screen needs its own dark styling (FR-002); `bg-primary/10` style opacity modifiers keep working
because they `color-mix` the variable; one attribute selector has the same specificity everywhere, so nesting works by
DOM order. Wrapping both blocks in `@media screen` makes **print always light** with no third copy (FR-019): in print,
nothing overrides the `:root` light values.

**Alternatives**: Tailwind's `dark:` variant on every utility (thousands of edits, violates FR-002); a
`prefers-color-scheme` media block (cannot express an explicit Light choice on a dark device); two-level variables
(`--color-surface: var(--surface)`) — custom properties are substituted where declared, so an island could not
re-point them.

## R2 — The dark palette and the light fixes (WCAG 2.2 AA in both themes)

**Decision**: a cool-slate dark palette in the Material 3 manner — a *light* primary on dark surfaces with a *dark*
"on-primary" for text on primary fills — and four small corrections to the light set so both themes pass. Values and
ratios in `data-model.md` (*Token table*). Computed with the WCAG 2.x relative-luminance formula (scratch calculator,
then the contrast test of FR-022):

- Every documented text pair ≥ 4.5:1 in both themes (text / secondary / faint on bg, surface, subtle, table header;
  primary on surface; on-primary on primary and primary-hover; status text on status background; visit-category
  colour on its soft background; comparison colours on surface).
- Every non-text pair ≥ 3:1: focus ring on surface and bg, the new control border on surface and bg, the four status
  colours on surface.

Light corrections (the light theme must pass too — the owner's prompt asks for AA "in both themes"):

| Token | Was | Now | Why |
|---|---|---|---|
| `text-faint` | `#94a3b8` (2.6:1 on white) | `#5d6b80` (5.4:1) | used for real text (67 places: labels, meta lines) |
| `success` | `#1e8a5a` (4.3:1) | `#187a4e` (5.3:1) | `text-success` is used as text (13 places) |
| `warning` | `#d08a1e` (2.6:1) | `#a35f0c` (5.0:1) | `text-warning` is used as text (12 places), not only icons |
| `compare-improved`, `compare-stable` | `#1e8a5a`, `#94a3b8` | `#187a4e`, `#5d6b80` | shown as text in the hub and comparison tables |
| new `control-border` | inputs used `border` `#e2e8f0` (1.2:1) | `#7d8ba0` (3.3:1 on bg) | WCAG 1.4.11: a form control's boundary must be visible |
| new `on-primary` | buttons used `text-white` | `#ffffff` light / `#08101f` dark | white on the light dark-theme primary would fail |

**Rationale**: a single `primary` cannot be both a fill under white text and a text colour on a dark surface (the
luminance windows do not overlap); flipping on-primary is the established answer (Material 3 *on-primary* roles).
Slate dark surfaces (`#0b1220` bg, `#131c2e` surface) rather than pure black avoid halation of light text.

**Alternatives**: separate `primary-text` token (hundreds of `text-primary` edits); APCA instead of WCAG 2 (not yet a
standard the owner asked for).

## R3 — Tokens that are the same in both themes

**Decision**: tokens used only inside light islands are listed in `SAME_IN_BOTH_THEMES` (exported from the token
test helper) and get no dark value: `material-*` (13), `pulp`, `bone`, `gum`, `heatmap-1…5`, `research-1…3`,
`chart-1…3`. Every other `--color-*` token must have a dark value (FR-001, FR-021).

**Rationale**: their colours were validated for colour-blind separation on a light surface (021 R16, 025 R15) and
carry clinical meaning (FR-018). A usage scan found them only in the tooth chart, its legend, the perio heat map /
history, the research charts and `BarChart`. `compare-*` and `visit-*` are used as text outside charts, so they get
dark values.

## R4 — First paint without a flash under the existing CSP

**Decision**: a tiny classic script `packages/ui/theme/theme-init.js`, copied into each app's `public/` by the existing
`copy-ui-assets.mjs` (git-ignored like the fonts), referenced first in `<head>` of `client/index.html` and
`admin/index.html` as `<script src="/theme-init.js"></script>` (blocking, same origin). It reads
`localStorage['clinic-ui.theme']` (`light` | `dark` | `system`, anything else → `system`), resolves System with
`matchMedia('(prefers-color-scheme: dark)')`, and sets `document.documentElement.dataset.theme` and
`document.documentElement.style.colorScheme` before the stylesheet loads. Wrapped in `try/catch` (storage blocked →
System).

**Rationale**: the production CSP is `script-src 'self'` with no `'unsafe-inline'` (`deploy/Caddyfile`), so the usual
inline snippet is blocked; a same-origin blocking script is allowed and runs before first paint. Setting the inline
`color-scheme` makes the browser's own canvas dark before CSS arrives (style-src allows inline styles). No
`<meta name="color-scheme">`: with "light dark" a Light choice on a dark device would flash dark.

**Alternatives**: a CSP hash for an inline script (must be kept in sync in Caddyfile on every edit); a server-rendered
attribute (the apps are static); a cookie (sent with every request for no benefit).

## R5 — The runtime theme module in the kit

**Decision**: `packages/ui/src/theme.ts` exports `ThemeChoice`, `THEME_STORAGE_KEY`, `readStoredChoice()`,
`resolveTheme(choice, prefersDark)`, `applyThemeChoice(choice)` (stores the word, sets the attribute and
`color-scheme`, keeps one `matchMedia` listener while the choice is System) and `startThemeSync()` (listens to the
`storage` event so a choice made in another tab applies here — FR-011 — and to device changes for System — FR-012).
A kit component `ThemeChoiceControl` (three-option `SegmentedControl` with Sun / Moon / Monitor icons) is the only
switch UI, used by both apps.

**Rationale**: one implementation for both apps; the `storage` event gives cross-tab sync without a
`BroadcastChannel`; the script (R4) and the module share the key and the resolution rule (tested for parity).

## R6 — Clinic app: the preference is the source of truth

**Decision**: `theme` joins the typed preference rules on the server (`user.constants.ts` `PREFERENCE_RULES`, enum
light / dark / system) and the client mirror (`preferences/store.ts`, default `system`). A `ThemeSync` effect in the
app shell applies the store value **only while signed in**; signed-out pages keep the browser's remembered value
(edge case). The user menu gains the theme control (open menu → pick = two clicks, FR-010). Saving goes through the
existing coalesced `PATCH /users/me/preferences` (validated, audited by the service — FR-008).

Support sessions: the server already refuses every write under `/users/` during a support session
(`config/support-session.ts` deny list), so nothing reaches the staff member's account (FR-014). The client store
gets a `setPreferenceSaving(false)` switch set while `user.support_session` exists, so the theme still changes for the
operator's view without a refused request.

## R7 — Console: a theme column on the operator account

**Decision**: `PlatformAdmin.theme` (enum `UiTheme` light / dark / system, default system) by an additive migration;
`PUT /api/v1/platform/auth/me/theme` `{ theme }` (any role, own account, no step-up — a display setting), returning
`{ theme }`; every platform session payload (`login` factor steps, `refresh`, `GET /auth/me`) carries `admin.theme`.
The console header gains a theme button (Sun / Moon / Monitor icon) opening a popover with the same control (two
clicks), next to the language switch; *My account* shows it too. Recorded in the platform audit log by the existing
platform audit middleware (every platform request is recorded — §25 P29).

**Alternatives**: a JSON `preferences` column like clinic users (no other console preference exists yet — YAGNI).

## R8 — Light islands

**Decision**: the island is an element with `data-theme="light"` plus the kit class set `light-island`
(`bg-surface text-text rounded-md border border-border`) so its edge stays visible (FR-020). It is placed **inside
the shared drawing components themselves**, so every mount is covered: `ToothChart` (basic and advanced, with
`ChartLegend`), the tooth picker drawing, `PerioGraph`, `PerioHeatmap`, the perio history and comparison graphs,
`Perio3DView`, the microbiology radar, the research charts (Bland-Altman, calibration), the kit `BarChart`, and the QR
code panel (scanners need dark on light). An architecture test lists these files and fails if the attribute
disappears. Chart image export (`utils/svgImage.ts`) inlines `getComputedStyle` values, so an exported image already
carries the island's light colours (FR-019). PDFs are built from data (`reports/pdf.ts`), not page CSS — unchanged.

## R9 — Images and native controls

**Decision**: no CSS filter or inversion on `img`, `canvas`, `video` or document previews (FR-020a); only frames use
tokens. `color-scheme` in each theme block makes scroll bars, date/time pickers and check boxes follow (FR-007).

## R10 — Shadows and the dialog backdrop

**Decision**: new token `--color-backdrop` (light `rgba(15, 23, 42, 0.45)` — today's value — dark
`rgba(2, 6, 16, 0.66)`); `base.css` reads it. Shadow tokens are redefined in the dark block with black at higher
opacity (light shadows are invisible on dark surfaces); `--shadow-primary` uses the dark primary.

## R11 — Tests

**Decision**:

- `packages/ui/test/tokens.test.ts` (extended): parses `tokens.css` and `themes.css`; every `--color-*` token has a
  dark value or is in `SAME_IN_BOTH_THEMES`; the island block equals the `@theme` light values token for token; no
  raw colour outside the style files (existing); the contrast pairs of R2 in both themes (FR-022).
- `packages/ui/test/theme.test.ts`: resolution, apply, storage-event sync, System following `matchMedia` changes.
- `packages/ui/test/theme-init.test.ts`: runs `theme-init.js` in jsdom for each stored value and for blocked storage;
  same resolution as `theme.ts`.
- `packages/ui/test/ThemeChoiceControl.test.tsx`; `KIT_I18N_KEYS` gains the theme keys (both apps' locale parity
  checks then require them).
- client: store accepts `theme`; `UserMenu` switch in two clicks; `ThemeSync` applies on sign-in and not when signed
  out; no save in a support session; island architecture test; gallery renders both themes.
- admin: header theme button and popover; `PUT /auth/me/theme` called; theme applied from the session.
- server: `PATCH /users/me/preferences` accepts `theme`, refuses other values; `PUT /platform/auth/me/theme`
  (validator, own account only, audit row), `tests/platform/routes.fixture.ts` and the matrix list the route.

## R12 — Caching of `theme-init.js`

**Decision**: the file name is stable (it must be referenced from `index.html` before the bundle), so Caddy serves it
with `Cache-Control: no-cache` (revalidated each load — it is ~1 KB) next to `index.html`; hashed assets keep their
long cache. CSP unchanged.

## R13 — Sweep results (T012, 2026-10-19)

Colour reaches the screens only through token utilities: no inline `style` colours, no SVG `fill`/`stroke` literals,
no `var(--color-…)` read in TypeScript (except `utils/svgImage.ts`, which copies computed styles on export — R8). The
only theme-blind classes were four `text-white` (primary button, avatar, segmented control, alerts badge) — now
`text-on-primary`, and the shared token check refuses `text-/border-/ring-/fill-/stroke-…-white|black` from now on.
Form-control boundaries (inputs, selects, text areas, check boxes, the file drop zone) and the toggle's off track moved
to `control-border`. `Perio3DView` sets three.js material colours as numbers inside its light island (unchanged).
