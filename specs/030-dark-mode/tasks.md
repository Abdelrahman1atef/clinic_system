# Tasks: Dark Mode

**Input**: Design documents from `specs/030-dark-mode/` (plan.md, spec.md, research.md, data-model.md, contracts/,
quickstart.md)

**Tests**: requested by the spec (FR-021–FR-023, SC-001, SC-006) and constitution IX — test tasks come before the code
they cover.

**Format**: `- [ ] [ID] [P?] [Story] Description` — [P] = different files, no dependency on an unfinished task.

## Phase 1: Setup

- [X] T001 Add the theme strings to `client/public/locales/{en,ar}/translation.json`, `admin/public/locales/{en,ar}/translation.json` and `packages/ui/test/locales/{en,ar}.json`: `theme.label` Theme / المظهر, `theme.light` Light / فاتح, `theme.dark` Dark / داكن, `theme.system` System / حسب الجهاز, `theme.menu_button` Change theme / تغيير المظهر, `gallery.theme_light` Light theme / المظهر الفاتح, `gallery.theme_dark` Dark theme / المظهر الداكن; add `theme.label`, `theme.light`, `theme.dark`, `theme.system` to `KIT_I18N_KEYS` in `packages/ui/src/i18n-keys.ts`

## Phase 2: Foundational (blocks every story)

- [X] T002 [P] Write `packages/ui/test/theme.test.ts`: `resolveTheme` (system + prefersDark → dark, system without → light, explicit choices win), `readStoredChoice` (unknown value / missing / throwing storage → `system`), `applyThemeChoice` (stores the word under `clinic-ui.theme`, sets `<html data-theme>` and inline `color-scheme`, while System follows a `matchMedia` change event, stops following after an explicit choice), `startThemeSync` (a `storage` event for the key applies the new choice; the stop function removes listeners)
- [X] T003 Implement `packages/ui/src/theme.ts` per contracts/ui.md (`ThemeChoice`, `ResolvedTheme`, `THEME_CHOICES`, `THEME_STORAGE_KEY = 'clinic-ui.theme'`, `readStoredChoice`, `resolveTheme`, `applyThemeChoice`, `startThemeSync`; one module-level `matchMedia` listener; every storage access in try/catch) and export it from `packages/ui/src/index.ts`; T002 passes
- [X] T004 [P] Write `packages/ui/test/ThemeChoiceControl.test.tsx` (three radio options labelled from `theme.*`, the current value checked, choosing calls `onChange` once with the choice, keyboard arrows move the choice) and implement `packages/ui/src/ThemeChoiceControl.tsx` on the kit `SegmentedControl` with lucide `Sun`, `Moon`, `Monitor` icons; export from `packages/ui/src/index.ts`
- [X] T005 [P] Add `packages/ui/src/lightIsland.ts` (`LIGHT_ISLAND = { 'data-theme': 'light' } as const`, `lightIslandClassName = 'light-island bg-surface text-text rounded-md border border-border'`) and export it from `packages/ui/src/index.ts`

**Checkpoint**: theme module, switch control and island helper exist and are tested.

## Phase 3: User Story 1 — Work in a dark clinic app (P1) 🎯 MVP

**Goal**: every token has a dark value; setting `<html data-theme="dark">` makes every screen readable.

**Independent test**: set `data-theme="dark"` on `<html>` (DevTools) and walk the clinic pages — nothing unreadable;
the token and contrast tests pass.

- [X] T006 [US1] *(done as a sibling file `packages/ui/test/themes.test.ts`; light success/warning also corrected so they pass as text — research R2)* Extend `packages/ui/test/tokens.test.ts`: parse `styles/tokens.css` (`@theme`) and `styles/themes.css`; (a) every `--color-*` token in `@theme` has a value in the `[data-theme='dark']` block unless listed in an exported `SAME_IN_BOTH_THEMES` (`material-*`, `pulp`, `bone`, `gum`, `heatmap-1…5`, `research-1…3`, `chart-1…3`); (b) the `[data-theme='light']` block repeats every non-same-in-both `@theme` colour value exactly; (c) both blocks sit inside `@media screen` and set `color-scheme`; (d) the WCAG 2.x contrast pairs of data-model.md (*Contrast pairs*) reach 4.5:1 (text) and 3:1 (non-text) in light and dark, compositing `primary-light` over `surface`; (e) no colour token in `themes.css` that `@theme` does not define
- [X] T007 [US1] Update `packages/ui/styles/tokens.css` light values per data-model.md: `--color-text-faint: #5d6b80`, `--color-warning: #b7701a`, `--color-compare-improved: #187a4e`, `--color-compare-stable: #5d6b80`; add `--color-on-primary: #ffffff`, `--color-control-border: #7d8ba0`, `--color-backdrop: rgba(15, 23, 42, 0.45)`; update the header comment (two themes, `themes.css`)
- [X] T008 [US1] Create `packages/ui/styles/themes.css` with `@media screen { [data-theme='dark'] { …every dark value of data-model.md…; dark shadows; color-scheme: dark } [data-theme='light'] { …the light values again…; color-scheme: light } }` and import it after the tokens in `packages/ui/styles/index.css`; T006 passes
- [X] T009 [US1] Update `packages/ui/styles/base.css`: `dialog::backdrop` uses `var(--color-backdrop)`; give `*` a `--tw-ring-offset-color: var(--color-surface)` default so focus-ring offsets are not white on dark surfaces
- [X] T010 [P] [US1] Replace `text-white` with `text-on-primary` in `packages/ui/src/Button.tsx` (primary variant), `packages/ui/src/Avatar.tsx`, `packages/ui/src/SegmentedControl.tsx` and `client/src/layout/AlertsBell.tsx` (badge); add a `text-white`/`bg-white`/`text-black`/`bg-black` refusal to the shared architecture check in `packages/ui/test-kit/arch-checks.ts` (both apps run it)
- [X] T011 [P] [US1] Use `border-control-border` for form-control boundaries in the kit: `Input`, `Select`, `Textarea`, `Checkbox`, `Combobox`, `TimeField`, `ChipListInput`, `FilePicker` drop zone (files under `packages/ui/src/`), keeping `border-border` for cards, tables and dividers; adjust any kit test that asserted the old class
- [X] T012 [US1] Sweep `client/src` and `admin/src` for colour that bypasses tokens or assumes a light page (inline `style` colours, `opacity` on white overlays, SVG `fill`/`stroke` literals outside islands, `bg-surface` used as "white text background" on images) with Grep; fix each in place with tokens; record the list in `specs/030-dark-mode/research.md` (*R13 — sweep results*)

**Checkpoint**: dark theme renders correctly when the attribute is set by hand.

## Phase 4: User Story 2 — Choose Light, Dark or System (P1)

**Goal**: the clinic user menu offers the three choices; the choice is saved to the account and applied everywhere.

**Independent test**: user menu → *Dark* (two clicks) → dark at once; sign in on another browser → dark.

- [X] T013 [P] [US2] Server test `server/tests/users/preferences-theme.test.ts`: `PATCH /api/v1/users/me/preferences` with `{ theme: 'dark' }` → 200 and returned; `{ theme: 'purple' }` → 400 field `theme` (as every field error); the login payload carries it; an audit row records the preference change; during a support session the write is refused 403 (existing deny list)
- [X] T014 [US2] Add `theme: { kind: 'enum', values: ['light', 'dark', 'system'] }` to `PREFERENCE_RULES` in `server/src/modules/user/user.constants.ts` and document it in the rule comment; T013 passes
- [X] T015 [US2] Client store `client/src/preferences/store.ts`: `theme` rule (`'light' | 'dark' | 'system'`), default `'system'`; add `setPreferenceSaving(enabled: boolean)` — when false, `setPreference` updates state but queues nothing; tests in `client/src/test/preferences/` (theme accepted, bad value dropped, no request while saving is off)
- [X] T016 [US2] Add `client/src/layout/ThemeSync.tsx` (mounted once in the app shell next to the existing providers, e.g. `client/src/layout/AppShell.tsx`): while a user is signed in, `applyThemeChoice(usePreference('theme'))` on every change; calls `startThemeSync()` once; sets `setPreferenceSaving(!user.support_session)`; signed out → touches nothing; test `client/src/test/layout/ThemeSync.test.tsx` (applies on sign-in hydrate, default System, unchanged after sign-out, saving off in a support session)
- [X] T017 [US2] Add a *Theme* section with `ThemeChoiceControl` (size sm) to `client/src/layout/UserMenu.tsx`, bound to `usePreference('theme')` / `setPreference('theme', …)`; test in `client/src/test/layout/UserMenu.test.tsx`: open menu + pick *Dark* = two clicks, `<html data-theme="dark">` and one preferences PATCH after the save delay

**Checkpoint**: the clinic choice works end to end.

## Phase 5: User Story 3 — No flash of the wrong theme (P2)

**Goal**: the first painted frame already has the right theme, signed in or not.

**Independent test**: Dark chosen, throttled reload → no light frame; sign-in page dark after sign-out.

- [X] T018 [P] [US3] Write `packages/ui/test/theme-init.test.ts`: evaluate `packages/ui/theme/theme-init.js` in jsdom for stored `light`, `dark`, `system` (with `matchMedia` dark and light), an unknown value, a throwing `localStorage` and a missing `matchMedia`; assert `dataset.theme` and `style.colorScheme` match `resolveTheme` from `src/theme.ts` for each case
- [X] T019 [US3] Create `packages/ui/theme/theme-init.js` per contracts/ui.md (classic script, no imports, ≤ 1 KB, try/catch); extend `packages/ui/scripts/copy-ui-assets.mjs` to copy it to `<public>/theme-init.js` (idempotent); add `client/public/theme-init.js` and `admin/public/theme-init.js` to `.gitignore`; T018 passes
- [X] T020 [US3] Reference `<script src="/theme-init.js"></script>` as the first element of `<head>` in `client/index.html` and `admin/index.html`; architecture test in `packages/ui/test-kit/arch-checks.ts` (run by both apps): the script tag comes before any stylesheet or module script and no inline `<script>` exists
- [X] T021 [US3] `deploy/Caddyfile`: serve `/theme-init.js` with `Cache-Control: no-cache` on the app and admin sites (CSP unchanged); extend `server/tests/architecture/caddy-logging.test.ts` or a new `server/tests/architecture/caddy-theme.test.ts` to assert it; confirm the web image build runs the `prebuild` copy (`deploy/Dockerfile*` / `client/Dockerfile`) so the file ships

**Checkpoint**: no flash on load, reload, new tab, sign-in or sign-out.

## Phase 6: User Story 4 — Dark operator console (P2)

**Goal**: operators choose the theme in the console header; it is saved on their own account.

**Independent test**: console header → theme → *Dark* (two clicks); sign in elsewhere → dark; audit row present.

- [X] T022 [US4] Prisma: enum `UiTheme { light dark system }` and `theme UiTheme @default(system)` on `PlatformAdmin` in `server/prisma/schema.prisma`; migration `server/prisma/migrations/20261019100000_platform_admin_theme/migration.sql` (`CREATE TYPE "UiTheme" AS ENUM ('light','dark','system'); ALTER TABLE "platform_admins" ADD COLUMN "theme" "UiTheme" NOT NULL DEFAULT 'system';`) via `npm run prisma:migrate -- --name platform_admin_theme`
- [X] T023 [P] [US4] Server test `server/tests/platform/theme.test.ts`: `PUT /api/v1/platform/auth/me/theme` `{ theme: 'dark' }` → 200 `{ theme: 'dark' }` and the row changed for the caller only; `{ theme: 'x' }` / missing → 400; no token → 401; a clinic token → refused; `GET /auth/me` and the refresh payload carry `admin.theme`; a platform audit row `auth.theme` exists; add `{ method: 'put', path: '/auth/me/theme', key: null }` to `server/tests/platform/routes.fixture.ts`
- [X] T024 [US4] Implement in `server/src/modules/platform-auth/`: validator (`theme` ∈ light/dark/system), route `PUT /auth/me/theme` beside `GET /auth/me` (signed-in chain, no step-up), controller → service `setTheme(adminId, theme)` → repository update; include `theme` in every admin payload builder (sign-in factor steps, passkey sign-in, refresh, me); audit action name `auth.theme` in the platform audit registry; T023 and the platform matrix/fixture tests pass
- [X] T025 [US4] Admin client: `theme` on `PlatformAdmin` and `setTheme(theme)` in `admin/src/api/auth.ts`; `admin/src/context/AuthContext.tsx` applies `admin.theme` with `applyThemeChoice` on sign-in and restore (signed out → untouched) and calls `startThemeSync()` once; expose `setTheme` that applies at once, updates `admin` and saves (failure keeps the applied theme)
- [X] T026 [US4] `admin/src/layout/ThemeMenu.tsx` (icon button labelled `theme.menu_button` showing the resolved theme's icon → kit `Popover` with `ThemeChoiceControl`), mounted in `admin/src/layout/AppShell.tsx` before `LanguageToggle`; a *Theme* card with the same control in `admin/src/pages/MyAccount.tsx`; tests `admin/src/test/ThemeMenu.test.tsx` (two clicks to Dark, `PUT /auth/me/theme` sent, attribute set) and a MyAccount assertion

**Checkpoint**: console theme works and follows the operator.

## Phase 7: User Story 5 — Clinical colours and printouts stay the same (P2)

**Goal**: charts, the tooth chart, QR codes and print keep their light colours in Dark.

**Independent test**: in Dark, the tooth chart / perio graph / report chart look identical to Light; print and image
export are light.

- [X] T027 [P] [US5] Client architecture test `client/src/test/light-islands.test.ts`: each island file of contracts/ui.md spreads `LIGHT_ISLAND` on its root (source scan), and a render test of `ToothChart` and `BarChart` inside a `data-theme="dark"` wrapper finds the `data-theme="light"` root with `light-island`
- [X] T028 [US5] Apply `{...LIGHT_ISLAND}` + `lightIslandClassName` to the root of: `packages/ui/src/BarChart.tsx`, `client/src/components/dental/ToothChart.tsx` (covers both styles and `ChartLegend` — move the legend inside the island if it renders outside), `client/src/components/dental/picker/ToothPickerPanel.tsx` drawing area, `client/src/components/perio/PerioGraph.tsx`, `client/src/components/perio/PerioHeatmap.tsx`, the perio history graph in `client/src/pages/PerioHistory.tsx`, the comparison graph in `client/src/pages/PerioCompare.tsx`, `client/src/components/perio/Perio3DView.tsx`, the radar in `client/src/components/perio/MicrobiologyDialog.tsx`, the research charts in `client/src/pages/PerioResearch.tsx`, the QR area in `client/src/components/exchange/QrExportModal.tsx`; T027 passes; existing snapshot/class assertions updated
- [X] T029 [US5] *(jsdom computes no stylesheet values, so the export check is by construction: `utils/svgImage.ts` copies `getComputedStyle` of the in-page island; print is covered by T006 (c); the no-filter scan is in `client/src/test/light-islands.test.tsx`)* Verify the outputs stay light: a test in `client/src/test/utils/svgImage.test.ts` that an exported clone of an island inside a dark page carries the light computed fill; a test that `themes.css` blocks are wrapped in `@media screen` (print light — covered by T006 (c), cross-reference it); no CSS filter/inversion on `img`, `video`, `canvas` (Grep assertion in the island test, FR-020a)

**Checkpoint**: clinical colour meaning and printouts unchanged.

## Phase 8: User Story 6 — Both themes in the gallery (P3)

**Goal**: developers see every kit component in Light and Dark side by side.

**Independent test**: `/dev/gallery` shows two columns; `gallery.test.tsx` passes.

- [X] T030 [US6] *(done as a *Preview* switch that renders the whole gallery in Light or Dark, plus side-by-side Light / Dark columns of the theme-sensitive primitives — rendering 600 lines of stateful demos twice would duplicate ids and anchors)* `client/src/pages/dev/Gallery.tsx`: render the component sections twice, in a `data-theme="light"` column and a `data-theme="dark"` column (stacked on narrow screens), headed `gallery.theme_light` / `gallery.theme_dark`, plus a `ThemeChoiceControl` sample; update `client/src/test/gallery.test.tsx` to assert both columns exist with the attributes

**Checkpoint**: all stories complete.

## Phase 9: Polish & Cross-Cutting

- [X] T031 [P] Docs: `docs/rules.md` §3 (two themes, tokens only, `on-primary` / `control-border`, light islands, no `text-white`), `CLAUDE.md` (030 block in the structure section, kit theme files), `phases.md` Phase 8c ticked, `specs/README.md` row ✅, `docs/status-report.md` 030 section (verified / owner walks), `docs/todo-later.md` (owner: walk every page in Dark in en + ar)
- [X] T032 Run the local CI gate (constitution 1.4.2) and record it in `specs/030-dark-mode/quickstart.md` *Recorded results*: `packages/ui` tests + lint + typecheck; client tests (`--maxWorkers=3`), lint, typecheck, `build:check`; admin tests, lint, build; server — the touched folders (`tests/users`, `tests/platform` per file, `tests/architecture`, `tests/migrations`) one Jest process per folder, lint, typecheck, `check-migration-safety.mjs`
- [X] T033 *(local browser not connected — only a remote macOS browser; a headless local Chromium probe checked the first paint instead; the walk is an owner item)* Manual walk in the local Windows browser only (CLAUDE.md *Browser automation*): quickstart scenarios 1–10 in Dark, English and Arabic; record findings and fixes in quickstart.md; if the local browser is not connected, record that and leave the walk to the owner in `docs/status-report.md`
- [X] T034 Commit, `git merge --no-ff` into `master`, push `master` and `030-dark-mode` (CLAUDE.md finishing rule); update the memory note

## Dependencies & Execution Order

- Setup (T001) → Foundational (T002–T005) → stories.
- US1 (T006–T012) first: every later story's visible result needs the dark tokens.
- US2 (T013–T017) needs T003/T004 (module, control). US3 (T018–T021) needs T003 (shared resolution rule).
  US4 (T022–T026) needs T003/T004. US5 (T027–T029) needs T005 and US1. US6 (T030) needs US1 and T004.
- US2, US3, US4 and US5 are independent of each other after US1.
- Polish last; T034 after T032/T033.

## Parallel Opportunities

- T002, T004, T005 in parallel (different files).
- Within US1: T010 and T011 in parallel after T008.
- T013 (server test) in parallel with T015 (client store); T018 in parallel with US2 work; T023 in parallel with
  T025/T026 scaffolding.
- Test runs never in parallel with each other (shared test database — memory note).

## Implementation Strategy

MVP = Phases 1–4 (dark tokens + the clinic switch). Then US3 (polish of first paint), US4 (console), US5 (islands —
must land before the merge because charts would otherwise turn dark), US6, Polish.
