# Implementation Plan: Dark Mode

**Branch**: `030-dark-mode` | **Date**: 2026-10-19 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/030-dark-mode/spec.md` (MVP v1.25 §3 *Theming Amendment* T1–T6, §6 rule 9
`theme`, §25 `PlatformAdmin.theme` and `PUT /platform/auth/me/theme`, §23).

## Summary

A dark colour set for the shared design tokens, switched by one `data-theme` attribute on `<html>`; light islands
(`data-theme="light"`) inside the chart components; print always light. The choice Light / Dark / System is a clinic
user preference (`theme`) or an operator column (`platform_admins.theme`), applied before first paint by a same-origin
`theme-init.js` reading a per-browser copy. Four light-token corrections plus two new tokens make both themes pass WCAG
2.2 AA. Tests check every token's dark value, island parity and the contrast pairs.

## Technical Context

**Language/Version**: TypeScript 6 (server Node 24, front-ends React 19 + Vite), CSS (Tailwind 4 `@theme`)

**Primary Dependencies**: existing only — Tailwind 4, `@clinic/ui` kit, react-i18next, lucide-react, Prisma, Express

**Storage**: PostgreSQL — `users.preferences` JSONB key (no schema change); `platform_admins.theme` enum column
(additive migration); browser `localStorage` (`clinic-ui.theme`)

**Testing**: Vitest + RTL (kit, client, admin), Jest + Supertest (server)

**Target Platform**: evergreen browsers (CSS custom properties, `color-scheme`, `matchMedia` change events)

**Project Type**: web — `server/` API, `client/` clinic app, `admin/` console, `packages/ui` kit

**Performance Goals**: theme switch < 250 ms with no reload (SC-002); zero wrong-theme frames on load (SC-003);
`theme-init.js` ≤ 1 KB, synchronous

**Constraints**: CSP `script-src 'self'` (no inline script); tokens only (constitution IV, 1.4.3); clinical colours
unchanged (light islands); every string en + ar

**Scale/Scope**: ~50 colour tokens; ~60 clinic pages, ~20 console pages; 11 island components

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Check | Status |
|---|---|---|
| I. MVP spec is the source of truth | Amended first: MVP v1.25 (§3 T1–T6, §6 rule 9, §25 PlatformAdmin + endpoint, §23) committed `f7fcc85` before this plan | ✅ |
| II. Roadmap discipline | phases.md Phase 8c names feature 030; renumbering recorded (phases, specs/README, constitution 1.4.3) | ✅ |
| III. Bilingual | `theme.*` keys + gallery headings en + ar; kit keys added to `KIT_I18N_KEYS` so both apps' parity checks require them | ✅ |
| IV. Design system only (1.4.3) | Every colour from tokens; dark values in the kit's style folder; the switch is a kit component; no per-screen dark CSS; `text-white` replaced by the `on-primary` token | ✅ |
| V. One API envelope | New route returns through `successResponse`; validation errors through the shared validator | ✅ |
| VI. Layered backend | `platform-auth` route → validator → controller → service → repository (Prisma only in the repository); preference key added to the typed rules | ✅ |
| VII. Secure by default | Platform route behind address allow-list, platform token, matrix, audit; own account only; preferences refused in support sessions (deny list); no new inline script, CSP unchanged; local storage holds only the word | ✅ |
| VIII. Multi-tenant data model | No clinic table changed; `platform_admins` outside tenancy | ✅ |
| IX. Test what the spec promises | Token/contrast/parity tests, theme module and script tests, UI tests for the switch (two clicks), server tests for both writes, island architecture test, platform fixture/matrix/audit | ✅ |

Post-design re-check: no violations; no Complexity Tracking entries.

## Project Structure

### Documentation (this feature)

```text
specs/030-dark-mode/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/api.md, contracts/ui.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source Code (repository root)

```text
packages/ui/
├── styles/tokens.css          # light corrections; new on-primary, control-border, backdrop
├── styles/themes.css          # NEW — @media screen: [data-theme='dark'] dark set, [data-theme='light'] light set (islands)
├── styles/index.css           # imports themes.css after tokens.css
├── styles/base.css            # backdrop token, ring-offset colour from surface
├── theme/theme-init.js        # NEW — pre-paint classic script (copied to each app's public/)
├── scripts/copy-ui-assets.mjs # also copies theme-init.js
├── src/theme.ts               # NEW — choice, resolve, apply, sync
├── src/ThemeChoiceControl.tsx # NEW — Light / Dark / System segmented control
├── src/lightIsland.ts         # NEW — LIGHT_ISLAND attribute + class name
├── src/{Button,Avatar,SegmentedControl,Input,Select,Textarea,Checkbox,…}.tsx  # on-primary, control-border
├── src/BarChart.tsx           # light island
├── src/i18n-keys.ts           # theme keys
└── test/{tokens,theme,theme-init,ThemeChoiceControl}.test.ts(x)

client/
├── index.html                 # <script src="/theme-init.js"> first in <head>
├── src/preferences/store.ts   # theme rule + default; saving switch for support sessions
├── src/layout/{UserMenu,ThemeSync,AlertsBell}.tsx   # switch in the user menu; apply on sign-in
├── src/components/dental/{ToothChart,picker/ToothPickerPanel}.tsx, perio/*, exchange/QrExportModal.tsx  # islands
├── src/pages/dev/Gallery.tsx  # both themes
├── public/locales/{en,ar}/translation.json
└── src/test/…                 # store, UserMenu, ThemeSync, islands architecture, gallery

admin/
├── index.html                 # theme-init.js
├── src/layout/{AppShell,ThemeMenu}.tsx  # header theme button + popover
├── src/pages/MyAccount.tsx    # theme card
├── src/api/auth.ts            # theme on PlatformAdmin, setTheme()
├── src/context/AuthContext.tsx  # apply admin.theme on sign-in / restore
├── public/locales/{en,ar}/translation.json
└── src/test/…

server/
├── prisma/schema.prisma + migrations/20261019100000_platform_admin_theme/
├── src/modules/user/user.constants.ts            # theme preference rule
├── src/modules/platform-auth/*                    # PUT /auth/me/theme, theme in admin payloads
└── tests/{users/preferences-theme,platform/theme}.test.ts, tests/platform/routes.fixture.ts

deploy/Caddyfile                # Cache-Control: no-cache for /theme-init.js (both sites)
```

**Structure Decision**: the existing monorepo layout; the theme lives in the shared kit so both apps get one
implementation.

## Complexity Tracking

None.
