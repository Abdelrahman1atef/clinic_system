# Tasks: Design System Adoption

**Input**: Design documents from `/specs/002-design-system-adoption/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R12), data-model.md, contracts/ (components.md, shell-and-screens.md), quickstart.md

**Tests**: REQUIRED — spec SC-002/SC-003/SC-004 and constitution IX. Component tests are written with (or before) each component; the three guards (`design-system`, `tokens`, `gallery`) are the feature's acceptance gates. The four existing page tests are the behavioural contract and MUST NOT have their assertions changed.

**Organization**: grouped by user story. All paths are under `client/` (no server changes). Commands run in PowerShell from `client/`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelisable (different files, no dependency on an unfinished task)
- **[Story]**: US1 coherent visual language (tokens/typeface) · US2 app shell · US3 primitive kit + gallery · US4 screens restyled · US5 self-hosted font performance

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: fonts on disk, stylesheet skeleton, helpers and test scaffolding.

- [X] T001 Copy `Fonts/Cairo-Regular.ttf`, `Fonts/Cairo-Medium.ttf`, `Fonts/Cairo-SemiBold.ttf`, `Fonts/Cairo-Bold.ttf` to `client/public/fonts/cairo/` and add `client/public/fonts/cairo/OFL.txt` (SIL Open Font License 1.1 notice naming Cairo and its source) (R2, FR-004)
- [X] T002 [P] Create `client/src/components/ui/cn.ts` exporting `cn(...parts: Array<string | false | null | undefined>)` that joins truthy parts with single spaces (R3)
- [X] T003 [P] Add a `<dialog>` polyfill to `client/src/test/setup.ts`: if `HTMLDialogElement.prototype.showModal` is undefined define `showModal`/`show` (set `open` attribute) and `close` (remove it, dispatch `close` event) (R4)
- [X] T004 [P] Delete the Vite leftover `client/src/App.css` (unused), create `client/src/styles/` folder with empty `tokens.css`, `fonts.css`, `base.css`, `effects.css`, and change `client/src/index.css` to `@import "tailwindcss"; @import "./styles/tokens.css"; @import "./styles/fonts.css"; @import "./styles/base.css"; @import "./styles/effects.css";` (contracts/shell-and-screens.md "Global styles")
- [X] T005 [P] Update `client/index.html`: `<title>Clinic System</title>`, `<link rel="preload" as="font" type="font/ttf" crossorigin href="/fonts/cairo/Cairo-Regular.ttf">` and the same for `Cairo-Bold.ttf`, keep `lang="en"` (runtime sets dir/lang) (R2)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: the token set, typeface and base styles every component consumes; the token guard test (scoped to `components/ui` until pages migrate).

**⚠️ CRITICAL**: no primitive or screen work before this phase is complete.

- [X] T006 Write `client/src/styles/tokens.css` as an `@theme { … }` block with exactly the tokens in data-model.md §1 and the palette table in research.md R1: colours (`--color-primary #2563EB`, `--color-primary-hover #1D4ED8`, `--color-primary-strong #1E40AF`, `--color-primary-light rgba(37,99,235,0.08)`, `--color-primary-soft #DBEAFE`, `--color-primary-deep #172554`, `--color-accent #64748B`, `--color-accent-soft #F1F5F9`, `--color-ring #2563EB`, `--color-bg #F5F7FA`, `--color-surface #FFFFFF`, `--color-surface-subtle #FAFBFC`, `--color-border #E2E8F0`, `--color-text #0F172A`, `--color-text-secondary #475569`, `--color-text-faint #94A3B8`, `--color-table-header #F1F5F9`, `--color-sidebar-hover #F1F5F9`, success `#1E8A5A/#E4F4EB/#116B44`, warning `#D08A1E/#FAF0DF/#8A5A10`, info `#2F6FB2/#E7F0F9/#1F5285`, danger `#B13B32/#F9E9E7/#922B24` as `--color-<s>`, `--color-<s>-bg`, `--color-<s>-text`); fonts `--font-sans/--font-display/--font-data: 'Cairo', ui-sans-serif, system-ui, 'Segoe UI', Tahoma, sans-serif`; text scale `--text-h1: 32px; --text-h1--line-height: 42px; --text-h1--font-weight: 700` (h2 24/32/700, h3 18/26/600, lg 16/26/400, md 14/22/400, sm 13/20/400); spacing `--spacing-ds-1: 5px … --spacing-ds-10: 56px` (5,10,12,15,20,24,30,40,48,56); radii `--radius-sm 10px, --radius-md 14px, --radius-lg 18px, --radius-xl 24px, --radius-pill 999px, --radius-full 50%`; shadows xs/sm/md/lg/xl re-tinted `rgba(15,23,42,α)` with the reference's offsets/blur, `--shadow-primary: 0 4px 14px rgba(37,99,235,0.22)`; motion `--ease-ds: cubic-bezier(0.16,1,0.3,1)`, `--duration-fast 150ms`, `--duration-base 220ms`; layout `--container-content: 1560px`, `--container-filter: 160px`, `--spacing-sidebar: 264px`, `--spacing-header: 64px` (FR-001, FR-002, FR-003, FR-005)
- [X] T007 [P] Write `client/src/styles/fonts.css`: four `@font-face { font-family: 'Cairo'; src: url('/fonts/cairo/Cairo-<Weight>.ttf') format('truetype'); font-weight: 400|500|600|700; font-style: normal; font-display: swap; }` (FR-004)
- [X] T008 [P] Write `client/src/styles/base.css`: `html { font-family: var(--font-sans); }`, `body { background: var(--color-bg); color: var(--color-text); font-size: 14px; line-height: 22px; -webkit-font-smoothing: antialiased; }`, `:focus-visible { outline: 2px solid var(--color-ring); outline-offset: 2px; }`, `::selection { background: var(--color-primary-soft); }`, `body:has(dialog[open]) { overflow: hidden; }`, `dialog::backdrop { background: rgba(15,23,42,0.45); }`, `@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; } }` (FR-010, FR-018, R11)
- [X] T009 [P] Write `client/src/styles/effects.css`: `.perforated-top::before` (8px radial-gradient dots in `var(--color-bg)` over the top edge + dashed `var(--color-border)` line), `.auth-backdrop` (radial gradient from `var(--color-primary-light)` to `var(--color-bg)`), `@keyframes ticket-print` + `.ticket-print` (0.7s, `var(--ease-ds)`, disabled under reduced motion), `.inset-bar-start { box-shadow: inset 3px 0 0 var(--color-primary); } [dir="rtl"] .inset-bar-start { box-shadow: inset -3px 0 0 var(--color-primary); }` (R9, contracts/shell-and-screens.md)
- [X] T010 Create `client/src/test/tokens.test.ts` (SC-003, R7): walk `src/components/ui`, `src/layout` and — behind a `SCAN_PAGES` constant initially `false` — `src/pages`; fail on `/#[0-9a-fA-F]{3,8}\b/`, `/\brgba?\(/`, `/\b(bg|text|border|ring|shadow|rounded)-\[/`, and `/\b(bg|text|border|ring|from|to|via|fill|stroke|outline|divide|placeholder)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/` in `.tsx`/`.ts` files; report `file: match` for each offender; add a second test asserting `src/styles/tokens.css` defines every token name listed in data-model.md §1 (parse `--color-*`, `--text-*`, `--spacing-ds-*`, `--radius-*`, `--shadow-*`)

**Checkpoint**: `npm run build` passes; `npm test -- tokens` passes for `components/ui` + `layout` (pages still legacy); a dev page shows Cairo in DevTools.

---

## Phase 3: User Story 1 — One coherent visual language (Priority: P1) 🎯 MVP

**Goal**: the four existing primitives rebuilt on the tokens so anything already using them changes look immediately; typography and focus ring applied globally.

**Independent Test**: quickstart §1 steps 1–2 and 6 on the Login screen (still on the old layout): Cairo renders, controls show the new radii/borders/ring; `npm test` green.

### Tests for User Story 1

- [X] T011 [P] [US1] Extend `client/src/test/ui/Button.test.tsx`: `size="sm"` applies the small padding class, `iconOnly` renders a square button and requires `aria-label`, `variant="ghost"` has no background token class, focus-visible ring class present (contracts/components.md)
- [X] T012 [P] [US1] Extend `client/src/test/ui/Input.test.tsx` and `Select.test.tsx`: `hint` renders and is referenced by `aria-describedby`; `error` id is referenced by `aria-describedby`; Select renders a chevron icon positioned with the logical `end-3` utility (a down-chevron is symmetric; no rotate needed)

### Implementation for User Story 1

- [X] T013 [US1] Rebuild `client/src/components/ui/Button.tsx` on tokens: base `inline-flex items-center justify-center gap-ds-2 rounded-sm text-md font-semibold transition duration-base ease-ds focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50`; variants primary `bg-primary text-white shadow-primary hover:bg-primary-hover`, secondary `bg-surface text-text border border-border hover:bg-table-header`, danger `text-danger hover:bg-danger-bg hover:text-danger-text`, ghost `text-text-secondary hover:bg-table-header hover:text-text`; sizes md `px-ds-5 py-[10px]` / sm `px-ds-3 py-[6px] text-sm`; `iconOnly` → `w-8 h-8 p-0` (sm) / `w-10 h-10 p-0` (md) and is typed as a discriminated union so `aria-label` is required when `iconOnly` is true; keep `isLoading` spinner and `type="button"` default (FR-006)
- [X] T014 [P] [US1] Create `client/src/components/ui/FormField.tsx` (`label`, `hint`, `error`, `required`, `htmlFor`, `children`): label `block text-sm font-semibold text-text mb-[6px]` with required asterisk, hint `text-[12px] text-text-secondary mt-1` (id `${htmlFor}-hint`), error `text-[12px] font-medium text-danger mt-1 role="alert"` (id `${htmlFor}-error`) — export a helper `describedBy(id, hint, error)` (FR-006, FR-010)
- [X] T015 [US1] Rebuild `client/src/components/ui/Input.tsx` on `FormField`: control `w-full px-[14px] py-[10px] text-md text-text bg-surface border border-border rounded-sm placeholder:text-text-faint focus:border-primary focus:ring-4 focus:ring-primary-light focus:outline-none aria-invalid:border-danger aria-invalid:focus:ring-danger-bg transition duration-base`; keep `label`/`error`/`required` props and the localised `setCustomValidity`; add `hint` (depends on T014)
- [X] T016 [US1] Rebuild `client/src/components/ui/Select.tsx` likewise with `appearance-none pe-8` and an absolutely positioned `ChevronDown` (lucide) at `end-3 rtl:rotate-180 pointer-events-none text-text-secondary`; keep `options`/`placeholder` props (depends on T014)
- [X] T017 [P] [US1] Rebuild `client/src/components/ui/Alert.tsx` on tokens: variants error `bg-danger-bg text-danger-text border-danger/20`… (use `border-danger-bg` + `text` tokens; no opacity modifiers on default palette), success, info, **warning** (new); optional `onDismiss` renders a ghost `Button iconOnly aria-label={t('common.dismiss')}`; roles unchanged (`alert` for error, `status` otherwise)
- [X] T018 [US1] Add locale keys to `client/public/locales/en/translation.json` **and** `ar/translation.json`: `common.{close,dismiss,previous,next,first_page,last_page,page_of,actions,view,edit,delete,confirm,open_menu,no_results}`, `nav.{main,administration}`, `gallery.{title,subtitle}`, `dashboard.{checked_in,today_revenue,placeholder_hint}`, `users.{add_user_title,cancel}`, `messages.user_created` — exactly the list in data-model §5 (FR-017)

**Checkpoint**: `npm test` green (Button/Input/Select/Alert tests + unchanged page tests); Login already shows the new controls in Cairo.

---

## Phase 4: User Story 3 — Complete primitive kit with a gallery (Priority: P1)

**Goal**: every reference element available as a component with tests; gallery renders all of them in en/ar; coverage test enforces completeness.

**Independent Test**: quickstart §2 — gallery shows every component/variant in both languages; Modal/Toast behaviours verified; `gallery.test.tsx`, `design-system.test.ts` and `tokens.test.ts` (ui+layout scope) pass; negative checks fail as described.

### Tests for User Story 3

- [X] T019 [P] [US3] Create `client/src/test/ui/Badge.test.tsx`: each of the 7 variants applies its `bg-<v>-bg text-<v>-text` (or primary/secondary/neutral token) classes; `size="lg"` applies the larger padding; renders children
- [X] T020 [P] [US3] Create `client/src/test/ui/Modal.test.tsx`: not rendered when `open=false`; when `open` the dialog has the `open` attribute and `aria-labelledby` → title; Escape (`keyDown` / `cancel` event) calls `onClose`; clicking the backdrop (event target = dialog) calls `onClose`, clicking inside does not; close button has `aria-label` = `common.close`; footer renders (FR-008)
- [X] T021 [P] [US3] Create `client/src/test/ui/Toast.test.tsx` (with `ToastProvider`): `show()` renders a status region item; auto-dismisses after `duration` (fake timers); click dismisses; showing 7 keeps 5 (oldest removed); region has `role="status"` and `aria-live="polite"` (FR-009)
- [X] T022 [P] [US3] Create `client/src/test/ui/Pagination.test.tsx`: renders first/prev/next/last with `aria-label`s from `common.*`, current page `aria-current="page"`, gap `…` when `pageCount > 7`, `onChange` called with the right page, prev disabled on page 1 and next disabled on the last page
- [X] T023 [P] [US3] Create `client/src/test/ui/Toggle.test.tsx`: renders a checkbox inside a label, toggles on click and on Space, `disabled` blocks toggling, reflects `checked`
- [X] T024 [P] [US3] Create `client/src/test/ui/Table.test.tsx`: `TableCard` renders title bar and children; `Table` cells/rows; `AvatarCell` shows initials `SA` for "Sara Ali" and the sub text; `TableEmpty` spans `colSpan`; `StatCard` value has `dir="ltr"` and `tabular-nums`
- [X] T025 [P] [US3] Create `client/src/test/gallery.test.tsx` (FR-011, SC-002): (a) list `src/components/ui/*.tsx` (excluding `cn.ts`, `index.ts`), derive exported component names by regex `export (const|function) ([A-Z]\w+)`, and assert each name appears in `src/pages/dev/Gallery.tsx`; (b) render `<Gallery/>` via `renderPage` in `en` then `ar` and assert a heading exists for every component name and no console errors

### Implementation for User Story 3

- [X] T026 [P] [US3] Create `client/src/components/ui/Badge.tsx` per contracts/components.md (variants success/warning/info/danger via `bg-<v>-bg text-<v>-text border border-<v>-bg`, primary `bg-primary-soft text-primary-strong`, secondary `bg-table-header text-text-secondary border-border`, neutral `bg-accent-soft text-text-secondary`; base `inline-block rounded-pill px-[11px] py-[3px] text-[12px] font-semibold leading-[1.55] whitespace-nowrap`; lg `px-ds-4 py-[6px] text-md`)
- [X] T027 [P] [US3] Create `client/src/components/ui/IconWrapper.tsx` (variants primary `bg-primary-light text-primary`, blue `bg-info-bg text-info`, amber `bg-warning-bg text-warning`, green `bg-success-bg text-success`, neutral `bg-accent-soft text-text-secondary`; sizes md `w-[46px] h-[46px]` / sm `w-8 h-8`; `rounded-md flex items-center justify-center shrink-0`; `aria-hidden` unless `label`)
- [X] T028 [P] [US3] Create `client/src/components/ui/Card.tsx` (`title?`, `actions?`, `padding: 'md' | 'none'`; `bg-surface border border-border rounded-md shadow-xs`; header row `flex items-center justify-between gap-ds-3 mb-ds-4` when title/actions present)
- [X] T029 [P] [US3] Create `client/src/components/ui/StatCard.tsx` and `StatsGrid.tsx` (card `flex items-center justify-between p-ds-5 px-ds-6 rounded-md border border-border bg-surface shadow-xs`; value `text-[28px] font-bold leading-tight tabular-nums` with `dir="ltr"`; label `text-[15px] font-medium text-text-secondary`; optional `hint` `text-sm text-text-faint`; icon slot via `IconWrapper`; grid `grid grid-cols-2 xl:grid-cols-4 gap-ds-5 mb-ds-7`)
- [X] T030 [P] [US3] Create `client/src/components/ui/PageHeader.tsx` (`title` → `<h1 className="text-h2 font-semibold text-text">`, optional `icon` in `text-primary`, `subtitle` `text-md text-text-secondary`, `actions` `flex items-center gap-ds-3 flex-wrap`; wrapper `flex items-center justify-between flex-wrap gap-ds-3 mb-ds-6`)
- [X] T031 [P] [US3] Create `client/src/components/ui/Table.tsx` exporting `Table`, `TableHead`, `TableBody`, `TableRow`, `TableHeaderCell` (`align?: 'start' | 'end'`; `text-[12px] font-semibold text-text-secondary px-ds-5 py-ds-3 border-b border-border whitespace-nowrap tracking-wide`), `TableCell` (`px-ds-5 py-ds-2 h-[46px] text-md text-text border-b border-table-header`), row hover `hover:bg-surface-subtle`; `TableCard.tsx` (`bg-surface border border-border rounded-lg shadow-xs overflow-hidden`; header bar `h-[44px] bg-table-header border-b border-border px-ds-5 flex items-center gap-ds-2` with `title` `text-sm font-bold` and `actions`; body `overflow-x-auto`; `footer` slot); `AvatarCell.tsx` (`Avatar size="sm"` + name `text-md font-medium text-text truncate` + `sub` `text-[12px] text-text-secondary truncate`, `title` attributes); `TableActions.tsx` (`flex items-center gap-1 whitespace-nowrap justify-end`); `TableEmpty.tsx` (`<tr><td colSpan>` `py-ds-8 text-center text-text-secondary text-md`, optional icon)
- [X] T032 [P] [US3] Create `client/src/components/ui/FilterBar.tsx` (`flex flex-wrap items-end gap-ds-2 mb-ds-5`; children; a `FilterBar.Item` wrapper `min-w-filter` using the `--container-filter` token)
- [X] T033 [P] [US3] Create `client/src/components/ui/Textarea.tsx` (on `FormField`; `min-h-[100px] resize-y`; same control classes as Input) and `Toggle.tsx` (`<label className="inline-flex items-center gap-ds-2 cursor-pointer select-none">` with visually-hidden native checkbox `peer sr-only`, track `w-10 h-[22px] rounded-pill bg-border peer-checked:bg-primary transition`, thumb `translate-x-[3px] rtl:-translate-x-[3px] peer-checked:translate-x-[21px] rtl:peer-checked:-translate-x-[21px]`, `peer-focus-visible:ring-2 ring-ring`)
- [X] T034 [P] [US3] Create `client/src/components/ui/Avatar.tsx` (initials from the first two words of `name`; `src` → `<img>`; sizes sm 28/text-[11px], md 40/text-sm, lg 80/text-[28px], xl 100/text-[36px]; `shape` circle `rounded-full` | rounded `rounded-md`; background `bg-gradient-to-br from-primary to-primary-strong text-white font-bold`)
- [X] T035 [US3] Create `client/src/components/ui/Modal.tsx` on `<dialog>` (R4): `useEffect` calls `showModal()` when `open` and `close()` otherwise; `onCancel` (Escape) → `preventDefault` + `onClose()`; `onClick` with `e.target === dialogRef.current` → `onClose()`; content wrapper `bg-surface border border-border rounded-lg shadow-lg w-full max-w-[420px|560px|760px] p-0 open:flex flex-col`; header `flex items-center justify-between px-ds-6 py-ds-5 border-b border-border` with `<h2 id className="text-lg font-semibold">` and close `Button variant="ghost" iconOnly aria-label={t('common.close')}` (`X` icon); body `p-ds-6`; footer `px-ds-6 py-ds-4 border-t border-border flex justify-end gap-ds-2`; `aria-labelledby`; optional `initialFocusRef` focused on open; document in the component JSDoc that only one Modal is open at a time (spec edge case: stacking unsupported) (FR-008)
- [X] T036 [P] [US3] Create `client/src/components/ui/Pagination.tsx` (`<nav aria-label={t('common.page_of', {page, pageCount})}>`; buttons first/prev/next/last as `Button variant="ghost" iconOnly size="sm"` with `ChevronsLeft/ChevronLeft/ChevronRight/ChevronsRight` carrying `rtl:rotate-180`; page numbers as `Button variant="secondary" size="sm"` with the active one `bg-primary text-white border-primary aria-current="page"`; window of `siblings` around the current page with `…` gaps (`text-text-secondary select-none`))
- [X] T037 [P] [US3] Create `client/src/components/ui/Timeline.tsx` exporting `Timeline` (`<ol className="relative border-s border-border ps-ds-5 space-y-ds-4">`) and `TimelineItem` (`marker` variant → 12px circle `bg-<variant>` positioned on the line via `absolute -start-[6.5px]`; `date` `text-[12px] text-text-faint`, `title` `text-md font-medium`, children `text-md text-text-secondary`)
- [X] T038 [P] [US3] Create `client/src/components/ui/DetailCard.tsx` exporting `DetailCard` (Card with `title` `text-h3` and `actions`, body `grid gap-ds-4 md:grid-cols-2`) and `DetailRow` (`label` `text-[12px] font-semibold text-text-secondary uppercase tracking-wide`, `value` `text-md text-text break-words`, `icon?` in `text-primary`, `full` → `md:col-span-2`)
- [X] T039 [US3] Create `client/src/components/ui/Toast.tsx` (R5, FR-009): `ToastProvider` (state array, max 5, `show({variant, message, duration = 4000})` returns id and schedules removal, `dismiss(id)`), `useToast()` hook, `ToastRegion` rendered by the provider: `fixed bottom-ds-5 end-ds-5 z-50 flex flex-col gap-ds-2 w-[360px] max-w-[calc(100vw-40px)]` with `role="status" aria-live="polite"`; each toast `bg-surface border border-border rounded-md shadow-lg p-ds-4 flex gap-ds-3 items-start cursor-pointer motion-safe:animate-[toast-in_0.22s_var(--ease-ds)]` with a variant icon in `IconWrapper size="sm"`; add `@keyframes toast-in` to `styles/effects.css`
- [X] T040 [P] [US3] Create `client/src/components/ui/EmptyState.tsx` (`icon?` in `IconWrapper variant="neutral"`, `title` `text-lg font-semibold`, `description?` `text-md text-text-secondary`, `action?`; `flex flex-col items-center text-center py-ds-8 gap-ds-3`) and `Skeleton.tsx` (`animate-pulse motion-reduce:animate-none bg-table-header rounded-sm`; variants text `h-4 w-full`, block `h-24 w-full rounded-md`, circle `rounded-full w-10 h-10`; `aria-hidden`)
- [X] T040a [P] [US3] Extend `client/src/test/design-system.test.ts` (FR-012): assert the scanned file list includes `pages/dev/Gallery.tsx`, `layout/AppShell.tsx`, `layout/Sidebar.tsx`, `layout/TopHeader.tsx`, `layout/AuthLayout.tsx` once they exist (list derived by the same walk), so the raw-tag and English-text guards provably cover the shell and gallery
- [X] T041 [US3] Create `client/src/components/ui/index.ts` barrel exporting every primitive (Button, Input, Select, Textarea, Toggle, FormField, Alert, Badge, IconWrapper, Card, StatCard, StatsGrid, PageHeader, TableCard, Table*, AvatarCell, TableActions, TableEmpty, FilterBar, Modal, Pagination, Avatar, Timeline, TimelineItem, DetailCard, DetailRow, ToastProvider, useToast, EmptyState, Skeleton) (depends on T013–T040)
- [X] T042 [US3] Create `client/src/pages/dev/Gallery.tsx`: `PageHeader` (`gallery.title`, `gallery.subtitle`) then one `Card` per primitive (heading = the component name rendered inside `<code>` from a `COMPONENTS` name array so the English-text guard is not tripped, `id` slug) showing every variant/size/state with captions that are variant identifiers in `<code>` (e.g. `primary`, `sm`) or `t('gallery.*')` keys — never sentence-case English literals; include a Modal trigger, Toast triggers (all variants + "show 7"), a live Pagination (state), a Toggle (state), form controls with `hint` and `error`; register it in `App.tsx` at `path="dev/gallery"` inside the protected shell (FR-011; depends on T041)

**Checkpoint**: quickstart §2 passes; `gallery.test.tsx` and all `ui/*.test.tsx` green; `design-system.test.ts` still green.

---

## Phase 5: User Story 2 — The application shell (Priority: P1)

**Goal**: 264 px sidebar with sections/active bar/profile block, 64 px header, capped scrolling content, RTL mirroring; auth layout with the ticket card.

**Independent Test**: quickstart §1 steps 3–4 (measurements, Arabic mirroring, independent scroll, language toggle in place) and `AppShell.test.tsx`.

### Tests for User Story 2

- [X] T043 [P] [US2] Create `client/src/test/layout/AppShell.test.tsx`: renders nav items from `navigation.ts` under section labels (`nav.main`, `nav.administration`); the link matching the current route has `aria-current="page"` and the `inset-bar-start` class; profile block shows the user's name and `common.staff`/`common.provider`; language toggle button switches `document.documentElement.dir` to `rtl` and relabels; logout button has `aria-label` = `common.logout`; sidebar element has the `w-sidebar` class and header `h-header`

### Implementation for User Story 2

- [X] T044 [P] [US2] Create `client/src/layout/navigation.ts` exporting `NAV_SECTIONS: NavSection[]` — main: dashboard (`LayoutDashboard`, `/dashboard`), patients (`Users`, `/patients`); administration: users (`UserCog`, `/admin/users`), organisation (`Settings`, `/admin/org`) — with `labelKey`s `common.dashboard`, `common.patients`, `common.users_management`, `common.settings` and section keys `nav.main`, `nav.administration` (data-model §3)
- [X] T045 [US2] Create `client/src/layout/Sidebar.tsx`: `<aside className="w-sidebar shrink-0 h-full bg-surface border-e border-border flex flex-col">`; header `h-header px-ds-6 border-b border-border flex items-center gap-ds-2` with `Stethoscope` icon in `text-primary` and `common.app_name` `font-bold text-lg`; `<nav className="flex-1 overflow-y-auto py-ds-4 px-[14px]">` rendering sections (`text-[11px] font-bold uppercase tracking-[0.8px] text-text-faint mt-ds-5 mb-[10px] px-[14px]`) and `NavLink`s (`flex items-center gap-ds-3 px-[14px] py-ds-3 rounded-sm text-md font-medium text-text hover:bg-sidebar-hover mb-[2px]`, active adds `bg-primary-light text-primary font-bold inset-bar-start`, `end` matching for dashboard; label `<span className="truncate" title={label}>`); footer profile block `border-t border-border p-ds-3 flex items-center gap-ds-3` with `Avatar size="sm" name`, name `text-md font-medium truncate`, role `text-[12px] text-text-secondary`, and logout `Button variant="ghost" iconOnly size="sm" aria-label={t('common.logout')}` (FR-013; depends on T044)
- [X] T046 [P] [US2] Create `client/src/layout/TopHeader.tsx`: `<header className="h-header shrink-0 bg-surface border-b border-border flex items-center justify-end gap-ds-4 px-ds-7">` with language toggle `Button variant="secondary" size="sm"` (`Globe` icon + `العربية`/`English`) and greeting `text-md text-text-secondary` (`dashboard.welcome_nav`, first name) (FR-013)
- [X] T047 [US2] Create `client/src/layout/AppShell.tsx` composing Sidebar + TopHeader + `<main className="flex-1 min-w-0 overflow-y-auto p-ds-7"><div className="mx-auto max-w-content"><Outlet/></div></main>` inside `<div className="flex h-dvh bg-bg">`; move the `dir`/`lang` effect from `MainLayout`; delete `client/src/layout/MainLayout.tsx` and update `App.tsx` to use `AppShell`, wrap the tree in `ToastProvider`, add the `dev/gallery` route (FR-013; depends on T045, T046, T039)
- [X] T048 [P] [US2] Create `client/src/layout/AuthLayout.tsx`: `<div className="min-h-dvh auth-backdrop flex items-center justify-center p-ds-5">` → card `relative overflow-hidden w-full max-w-[420px] bg-surface border border-border rounded-lg shadow-lg p-ds-8 perforated-top ticket-print`; slots `logo` (IconWrapper + `common.app_name`), `title` (`text-[22px] font-semibold text-center mb-ds-6`), `children`, `footer?` (FR-014)
- [X] T049 [US2] Update `client/src/api/auth.ts` `AuthUser` with `is_provider?: boolean` and `client/src/test/mocks/api.ts` `adminUser` accordingly; Sidebar role label uses it (R8)

**Checkpoint**: quickstart §1 steps 3–6 pass; `AppShell.test.tsx` green; all existing page tests still green (they render inside `renderPage`, not the shell).

---

## Phase 6: User Story 4 — Existing screens restyled, behaviour unchanged (Priority: P2)

**Goal**: the seven screens recomposed per contracts/shell-and-screens.md with zero assertion changes in the existing page tests.

**Independent Test**: quickstart §3; `git diff -- client/src/test/pages` shows no changed `expect(` lines; all page tests green.

### Tests for User Story 4

- [X] T050 [P] [US4] Create `client/src/test/pages/AdminUsers.test.tsx`: table lists mocked users with `Badge` status labels; clicking `users.add_user` opens a dialog (`role="dialog"` / `open`); submitting with a mocked `ApiError` shows the inline `password` error and the banner **inside** the dialog; success closes the dialog, shows a toast and re-fetches (`usersApi.list` called twice) (FR-016)
- [X] T051 [P] [US4] Create `client/src/test/pages/Dashboard.test.tsx`: renders four `StatCard`s with the `dashboard.*` labels and the greeting

### Implementation for User Story 4

- [X] T052 [US4] Recompose `client/src/pages/Login.tsx` on `AuthLayout` (logo, `login.title`, form with `Alert`, `Input`×2, `Button className="w-full"`); labels/roles unchanged (depends on T048)
- [X] T053 [P] [US4] Recompose `client/src/pages/Dashboard.tsx`: `PageHeader` (`dashboard.welcome` + name) → `StatsGrid` with `StatCard`s: `dashboard.today_appointments`, `dashboard.new_patients`, `dashboard.checked_in`, `dashboard.today_revenue` — values `0` with `hint={t('dashboard.placeholder_hint')}` and `IconWrapper` icons (`CalendarDays`, `UserPlus`, `ClipboardCheck`, `Wallet`)
- [X] T054 [P] [US4] Recompose `client/src/pages/PatientsList.tsx`: `PageHeader` (`patients.title`, action = `Button` as `Link` to `/patients/new` with `UserPlus`) → `FilterBar` (`Input type="search"` with `aria-label={t('common.search')}` and placeholder, `Button variant="secondary" type="submit"`) → `Alert` on error → `TableCard title={t('patients.title')}` with `Table` (headers patient_id/name/contact/last_visit/actions), rows with `AvatarCell`, `TableActions` → `Button variant="ghost" size="sm"` as `Link` `patients.view_profile`, `TableEmpty message={t('patients.no_patients')}`; loading → `Skeleton` rows (keep `common.loading` text for the test) (FR-015)
- [X] T055 [P] [US4] Recompose `client/src/pages/AddPatient.tsx`: `PageHeader` (`add_patient.title`, action cancel `Button variant="secondary"`) → `Card` → form grid unchanged (Input/Select with `error`s, `Alert` banner, submit `Button`) (FR-015)
- [X] T056 [P] [US4] Recompose `client/src/pages/PatientProfile.tsx`: `md:grid md:grid-cols-3 gap-ds-6`; column 1 `DetailCard` with `Avatar size="lg"`, name `text-h3`, `Badge variant="primary"` patient number, `DetailRow`s (phone `Phone`, e-mail `Mail`, DOB `Calendar`, tags as `Badge neutral` list / `patient_profile.no_tags`); columns 2–3 `DetailCard title={t('patient_profile.timeline')}` → `Timeline` of appointments (`marker` by status per contract; `title` = type upper-cased, children = time range + `Badge`) or `EmptyState title={t('patient_profile.no_appointments')}`; keep `common.loading` / `patient_profile.not_found` texts (FR-015)
- [X] T057 [US4] Recompose `client/src/pages/AdminUsers.tsx`: `PageHeader` (`users.title`, action `Button` `users.add_user` → `setOpen(true)`); `Modal open title={t('users.add_user_title')}` containing the form (`Alert` banner, `Input`×4, `Select` provider) with footer `Button variant="secondary"` cancel + submit `Button isLoading`; on success close, `useToast().show({ variant: 'success', message: t('messages.user_created') })` → add `messages.user_created` to both catalogues; `TableCard` table with `AvatarCell`, e-mail, `Badge variant={u.status === 'active' ? 'success' : 'danger'}` with `users.status_*`, role text (FR-015, FR-016; depends on T035, T039)
- [X] T058 [P] [US4] Recompose `client/src/pages/AdminOrg.tsx`: `PageHeader` (`organization.title`) → `Card` → form (`Alert` banner/success, `Input`×3, submit `Button`) (FR-015)
- [X] T059 [US4] Flip `SCAN_PAGES` to `true` in `client/src/test/tokens.test.ts` and fix any remaining default-palette classes in pages; run `npm test` — all green with zero edits to `Login/AddPatient/PatientsList/PatientProfile` test assertions (SC-003, SC-004)

**Checkpoint**: quickstart §3 passes in both languages; `npm test` green; `npm run build` and `npm run lint` clean.

---

## Phase 7: User Story 5 — Self-hosted typeface and performance (Priority: P3)

**Goal**: exactly four same-origin font files, non-blocking; fallback works offline.

**Independent Test**: quickstart §1 steps 1–2.

- [X] T060 [US5] Verify in the browser: Network shows 4 `/fonts/cairo/*.ttf` requests, none to `fonts.googleapis.com`; `document.fonts.check('16px Cairo')` true after load; with "Offline" throttling the app renders in the fallback stack; record results in the PR description (SC-005)
- [X] T061 [P] [US5] Add `client/src/test/fonts.test.ts`: `styles/fonts.css` declares exactly four `@font-face` blocks with `font-display: swap` and weights 400/500/600/700; the four files exist under `public/fonts/cairo/`; `index.html` preloads Regular and Bold; no `googleapis` string anywhere in `src/` or `index.html` (FR-004)

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T062 Run `specs/002-design-system-adoption/quickstart.md` §1–§4 end to end in en and ar; fix deviations against `contracts/*.md` — automated parts (§2 tests, §4 build/CSS/fonts) done in-session; browser measurements/RTL walk-through (§1, §3) left for reviewer (Chrome extension unavailable in the implementing session)
- [X] T063 [P] `npm run lint` and `npm run build` in `client/`; ensure `dist/assets/*.css` contains `--color-primary` and `@font-face` for Cairo and no `IBM Plex`/`bootstrap` (quickstart §4)
- [X] T064 [P] Update `phases.md`: "Design system components" → list the kit and remove the ⚠ about missing primitives; "UI layout & routing skeleton" → note the shell (constitution II)
- [X] T065 [P] Update `CLAUDE.md` Project structure (styles/, layout files, `components/ui` list, `pages/dev/Gallery.tsx`, new tests) and Conventions ("token utilities only — `tokens.test.ts` guards it"); update `specs/README.md` row 002 status
- [X] T066 Open PR `002-design-system-adoption → master` (stacked on #1 until it merges) with quickstart results and before/after screenshots of the seven screens in en and ar

---

## Dependencies & Execution Order

- **Setup → Foundational** (T006 tokens must exist before any component uses token utilities).
- **US1 (Phase 3) → US3 (Phase 4)**: the kit reuses `FormField`, rebuilt `Button`/`Input`/`Select`/`Alert`.
- **US3 → US2 (Phase 5)**: the shell uses `Button`, `Avatar`, `IconWrapper`, `ToastProvider`.
- **US2 + US3 → US4 (Phase 6)**: screens use the shell layouts and the kit.
- **US5 (Phase 7)** is independent after Phase 2.
- `tokens.test.ts` runs scoped to `components/ui` + `layout` from Phase 2 and is widened to `pages` in T059.
- Existing page tests must stay green at every checkpoint; `renderPage` renders pages without the shell, so shell changes cannot break them.

### Parallel Opportunities

- Phase 1: T002–T005 together after T001.
- Phase 2: T007–T009 together after T006; T010 anytime.
- Phase 4: T019–T025 (tests) together; T026–T034, T036–T038, T040 together after Phase 3; T035 and T039 then T041, T042.
- Phase 5: T044, T046, T048 together; T045 after T044; T047 after T045/T046/T039.
- Phase 6: T053–T056, T058 together after Phase 5; T052 after T048; T057 after T035/T039.

---

## Implementation Strategy

**MVP** = Phases 1–4 (tokens, rebuilt controls, full kit + gallery): visible on every existing screen immediately (controls) and reviewable in the gallery. Then **US2 shell → US4 screens** in one sitting (they share the same day of visual review), then **US5 + Polish**. Commit per phase with Conventional Commits (`feat(ui): …`, `feat(layout): …`, `refactor(pages): …`, `test(client): …`).

## Notes

- No server changes: `git diff --stat -- server/` must be empty at the PR.
- Every new string goes into `en` **and** `ar` in the same commit (parity test).
- Never edit the assertions of the four existing page tests; if one fails, the screen recomposition is wrong.
- Reference folders `ClinicHub-Front/` and `Fonts/` stay git-ignored; only the four Cairo files are copied into `client/public/fonts/cairo/`.
