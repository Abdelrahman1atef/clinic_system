# Research: Design System Adoption

**Feature**: `002-design-system-adoption` | **Date**: 2026-09-21
**Inputs**: `spec.md`; reference `ClinicHub-Front/ClinicHub/wwwroot/css/design-system.css` (1 271 lines, tokens + components) and `site.css` (shell/page patterns); `Fonts/Cairo-*.ttf`; current client (`Tailwind 4`, `components/ui/{Button,Input,Select,Alert}`, `layout/MainLayout.tsx`, 7 pages, 40 Vitest tests).

## R1 — Tokens as Tailwind 4 `@theme` variables

**Decision**: One file `client/src/styles/tokens.css` imported from `index.css`, declaring the design
tokens inside `@theme { … }` so they become both CSS variables and utility classes:

| Namespace | Token → utility | Examples |
|---|---|---|
| `--color-*` | `bg-primary`, `text-secondary`, `border-border`, `bg-success-bg` | `--color-primary`, `--color-primary-hover`, `--color-primary-strong`, `--color-primary-light`, `--color-primary-soft`, `--color-primary-deep`, `--color-accent`, `--color-accent-soft`, `--color-bg`, `--color-surface`, `--color-surface-subtle`, `--color-border`, `--color-text`, `--color-text-secondary`, `--color-text-faint`, `--color-table-header`, `--color-sidebar-hover`, `--color-{success,warning,info,danger}`, `--color-{success,warning,info,danger}-bg`, `--color-{success,warning,info,danger}-text`, `--color-ring` |
| `--font-*` | `font-sans`, `font-display`, `font-data` | all → `'Cairo', ui-sans-serif, system-ui, 'Segoe UI', Tahoma, sans-serif` |
| `--text-*` (+ `--line-height`, `--font-weight` modifiers) | `text-h1`, `text-h2`, `text-h3`, `text-lg`, `text-md`, `text-sm` | h1 32/42/700 · h2 24/32/700 · h3 18/26/600 · lg 16/26 · md 14/22 · sm 13/20 |
| `--spacing-*` | `p-5`, `gap-3` (custom scale) | `1:5px 2:10px 3:12px 4:15px 5:20px 6:24px 7:30px 8:40px 9:48px 10:56px` — declared as named tokens `--spacing-ds-1…10` to avoid clobbering Tailwind's numeric scale; utilities `p-ds-5`, `gap-ds-3` |
| `--radius-*` | `rounded-sm/md/lg/xl/pill/full` | 10 / 14 / 18 / 24 px / 999px / 50% |
| `--shadow-*` | `shadow-xs…xl`, `shadow-primary` | reference shadows re-tinted with `rgba(15,23,42,α)` (slate-900) instead of emerald |
| `--ease-*`, `--duration-*` | `ease-ds`, `duration-fast/base` | `cubic-bezier(0.16,1,0.3,1)`, 150 ms / 220 ms |

**Palette** (project blue + neutral cool greys; status colours copied from the reference):

| Role | Value | Role | Value |
|---|---|---|---|
| primary | `#2563EB` (blue-600) | bg | `#F5F7FA` |
| primary-hover | `#1D4ED8` | surface | `#FFFFFF` |
| primary-strong | `#1E40AF` | surface-subtle | `#FAFBFC` |
| primary-light | `rgba(37,99,235,0.08)` | border | `#E2E8F0` |
| primary-soft | `#DBEAFE` | text | `#0F172A` |
| primary-deep | `#172554` | text-secondary | `#475569` |
| accent (brass slot) | `#64748B` neutral | text-faint | `#94A3B8` |
| accent-soft | `#F1F5F9` | table-header / sidebar-hover | `#F1F5F9` |
| success / bg / text | `#1E8A5A` / `#E4F4EB` / `#116B44` | warning / bg / text | `#D08A1E` / `#FAF0DF` / `#8A5A10` |
| info / bg / text | `#2F6FB2` / `#E7F0F9` / `#1F5285` | danger / bg / text | `#B13B32` / `#F9E9E7` / `#922B24` |
| ring | `#2563EB` (primary) | | |

**Rationale**: `@theme` is Tailwind 4's native token mechanism — utilities and CSS variables from one
source, no config file, and the constitution's "Tailwind utilities only" rule stays intact. The
reference's brass focus ring becomes the primary blue: a neutral grey ring would fail visibility, and
the spec's "accent ring" intent is a *distinct, visible* ring.

**Alternatives considered**: a `tailwind.config` `theme.extend` — v3 style, unnecessary in v4. CSS
variables outside `@theme` — no utility classes, encourages `style=` and arbitrary values; rejected.

## R2 — Cairo self-hosted

**Decision**: Copy `Fonts/Cairo-{Regular,Medium,SemiBold,Bold}.ttf` to
`client/public/fonts/cairo/` (4 × 92 KB) with an `OFL.txt` (Cairo is SIL Open Font License 1.1).
`client/src/styles/fonts.css` declares four `@font-face` rules (`font-weight` 400/500/600/700,
`font-display: swap`, `format('truetype')`). `index.html` preloads 400 and 700
(`<link rel="preload" as="font" type="font/ttf" crossorigin>`), sets `<title>` from the product
name and `lang`/`dir` are managed at runtime by the shell (already the case). Numbers/IDs use the
`tabular-nums` utility.

**Rationale**: FR-004/SC-005 — own origin, four files, non-blocking. TTF is shipped as provided;
converting to WOFF2 (~40 KB each) is a follow-up optimisation that needs `fonttools` (not installed).

## R3 — Component architecture

**Decision**: one file per primitive in `client/src/components/ui/`, function components with typed
props, variant lookup maps (as `Button` does today), a tiny `cn()` joiner in `components/ui/cn.ts`
(no `clsx`/`cva` dependency). All directional styling uses **logical utilities** (`ms-*`, `me-*`,
`ps-*`, `pe-*`, `start-*`, `end-*`, `border-s`, `rounded-s-*`, `text-start`) so Arabic mirrors with
zero props; direction-bearing icons get `rtl:rotate-180`. Icons stay `lucide-react`.

New primitives and their reference counterparts:

| Component | Reference class(es) |
|---|---|
| `Badge` | `.badge`, `.badge-{success,warning,info,danger,primary,secondary,brass→neutral}`, `.badge-lg` |
| `IconWrapper` | `.icon-wrapper`, `--{primary,blue,amber,green,brass→neutral}` |
| `Card`, `DetailCard`, `DetailRow` | `.detail-card`, `.detail-card-title`, `.detail-info-row/label/value` |
| `StatCard`, `StatsGrid` | `.stats-grid`, `.stat-card`, `.stat-value` (tabular), `.stat-label` |
| `PageHeader` | `.page-header`, `.page-title`, `.page-title-icon`, `.page-header-actions` |
| `TableCard`, `Table`, `AvatarCell`, `TableEmpty`, `TableActions` | `.table-card(-header/-title)`, `.custom-table`, `.table-user`, `.table-avatar`, `.table-empty`, `.table-actions` |
| `FilterBar` | `.filter-bar` |
| `Textarea`, `Toggle`, `FormField` (label/hint/error wrapper) | `.form-textarea`, `.form-toggle`, `.form-label/.form-hint/.field-error` |
| `Modal` | `.modal-content-custom`, `-header/-body/-footer` |
| `Pagination` | `.pagination-nav/list/link/--active/--gap` |
| `Avatar` | `.table-avatar`, `.profile-avatar-*` |
| `Timeline`, `TimelineItem` | `.timeline`, `.timeline-item/marker(--success/info/warning/danger)/content/date/text` |
| `Toast` + `ToastProvider`/`useToast` | `.ch-toast*` (layout JS) |
| `EmptyState`, `Skeleton` | `.table-empty`, skeleton bundle |
| existing `Button` | `.btn`, `.btn-{primary,secondary,danger,sm,icon}` (+ ghost) |
| existing `Input`/`Select`/`Alert` | `.form-input`, `.form-select` (chevron), `.auth-alert` |

## R4 — Modal on the native `<dialog>` element

**Decision**: `Modal` renders `<dialog>` and calls `showModal()`/`close()`; this gives focus
containment, Escape handling, `::backdrop` and focus restoration natively. Backdrop click is detected
by comparing `event.target` with the dialog element. Body scroll is locked with
`body:has(dialog[open]) { overflow: hidden }` in `styles/base.css`. Tests: jsdom's dialog support is
partial, so `src/test/setup.ts` polyfills `showModal`/`close` (toggle the `open` attribute) when
absent.

**Alternatives considered**: a portal + hand-rolled focus trap — ~150 lines to reimplement what the
platform provides; Radix/Headless UI — new dependency for one component; rejected for now.

## R5 — Toasts

**Decision**: `ToastProvider` (context) mounted in `App.tsx`; `useToast().show({ variant, message })`
returns an id; a fixed region `bottom-ds-5 end-ds-5` (logical → flips in RTL) with
`role="status" aria-live="polite"`; max 5 visible (oldest dropped); default auto-dismiss 4 000 ms;
click dismisses; `motion-reduce` disables the slide-in.

## R6 — Gallery and coverage check

**Decision**: `pages/dev/Gallery.tsx` at route `/dev/gallery` inside the protected shell (not in
navigation). It renders every primitive in every variant with a labelled section per component and a
language toggle. `src/test/gallery.test.ts` (a) lists `components/ui/*.tsx` (excluding `cn.ts`,
`index.ts`) and asserts each component name is imported by `Gallery.tsx`; (b) renders the gallery in
`en` and `ar` and asserts one heading per component.

## R7 — Token-only styling guard (SC-003)

**Decision**: `src/test/tokens.test.ts` scans `components/ui`, `layout`, `pages` for:
raw hex colours (`#[0-9a-fA-F]{3,8}`), `rgb(`/`rgba(`, arbitrary colour/shadow/radius utilities
(`bg-[#`, `text-[#`, `shadow-[`, `rounded-[`), and Tailwind default palette classes
(`(bg|text|border|ring|from|to|via|fill|stroke|outline)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}`).
`styles/*.css` is the only place raw values may appear. `white`/`black`/`transparent`/`current` stay allowed.

## R8 — Application shell

**Decision**: replace `layout/MainLayout.tsx` with `layout/AppShell.tsx` composed of
`layout/Sidebar.tsx` (nav config with sections; `NavLink` active state renders the inset bar via
`border-s-[3px]`-equivalent token utility and `bg-primary-light text-primary font-bold`; profile
block with name + role label) and `layout/TopHeader.tsx` (language toggle `Button variant="secondary"`,
user block). Content: `<main class="flex-1 min-w-0 overflow-y-auto p-ds-7"><div class="mx-auto max-w-[1560px]">`
— `max-w-[1560px]` is a *layout* token declared as `--container-content: 1560px` (`max-w-content`).
Role label: `is_provider ? t('common.provider') : t('common.staff')` until roles arrive (feature 003);
`AuthUser` gains optional `is_provider`.

## R9 — Auth layout and effects that utilities cannot express

**Decision**: `layout/AuthLayout.tsx` wraps the sign-in screen; the card uses the `perforated-top`
class from `client/src/styles/effects.css` (radial-gradient dots + dashed line, token colours) and a
`ticket-print` keyframe (guarded by `prefers-reduced-motion`). `effects.css` is a **design-system**
stylesheet (shared, token-driven), which the constitution permits — the prohibition is on per-page CSS.

## R10 — Existing behavioural tests as the contract

**Decision**: labels, roles and the `Alert` `role="alert"`/`role="status"` semantics stay identical;
the Admin-users modal keeps the same `Input` labels so a future test can target them; `Login.test`,
`AddPatient.test`, `PatientsList.test`, `PatientProfile.test` run unchanged (SC-004). New tests:
`Modal`, `Toast`, `Pagination`, `Toggle`, `Badge`, `Table`, `AppShell` (active item, RTL flip),
`gallery`, `tokens`.

## R11 — Reduced motion & responsiveness

**Decision**: `styles/base.css` sets `@media (prefers-reduced-motion: reduce) { *, *::before, *::after
{ animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; } }`; `StatsGrid` is
`grid-cols-2 xl:grid-cols-4`; `TableCard` wraps the table in `overflow-x-auto`; long text uses
`truncate` + `title`.

## R12 — Things deliberately not done

- No new runtime dependencies (no cva/clsx/Radix). If a later feature needs richer pickers
  (date/time, combobox), that feature justifies the dependency.
- No WOFF2 conversion yet (needs `fonttools`); no dark mode; no per-organisation theming; no mobile drawer.
- Bootstrap Icons → not adopted; `lucide-react` remains.
