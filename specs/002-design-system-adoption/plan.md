# Implementation Plan: Design System Adoption

**Branch**: `002-design-system-adoption` | **Date**: 2026-09-21 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-design-system-adoption/spec.md` (5 stories, 18 FRs, 7 SCs)

**Note**: This template is filled in by the `/speckit-plan` command; its definition describes the execution workflow.

## Summary

Translate the reference front-end's design vocabulary into the project's own UI kit: a Tailwind 4
`@theme` token set (project blue, neutral greys, reference status colours, reference type/spacing/
radius/shadow scales), self-hosted Cairo (4 weights), a complete set of React primitives under
`components/ui/` (rebuilt Button/Input/Select/Alert + 17 new components), a 264 px sidebar / 64 px
header shell and an auth "ticket" layout, the seven existing screens recomposed on the kit with
behaviour unchanged, a developer gallery at `/dev/gallery`, and three automated guards (design-system,
token-only styling, gallery coverage). Decisions in [research.md](./research.md) R1–R12.

## Technical Context

**Language/Version**: TypeScript 6.0 (client only — no server changes)

**Primary Dependencies**: React 19, React Router 7, Vite 8, Tailwind CSS 4 (`@theme`), `react-i18next`, `lucide-react`. **No new runtime dependencies.**

**Storage**: N/A (static assets: 4 Cairo TTF files ≈ 368 KB under `client/public/fonts/cairo/` + OFL licence)

**Testing**: Vitest + RTL + jsdom (existing harness); new suites for primitives, shell, gallery coverage, token guard; existing page tests unchanged

**Target Platform**: Evergreen desktop browsers ≥1024 px (clinic workstations); RTL + LTR

**Project Type**: Web application — frontend only

**Performance Goals**: first paint not blocked by fonts (`font-display: swap`, 2 preloads); CSS bundle growth < 40 KB gzipped; test run stays < 30 s

**Constraints**: constitution IV (kit only, Tailwind utilities, no per-page CSS) and III (every string in `en`+`ar`); existing behavioural tests must pass with zero assertion edits; no server or API changes; no Bootstrap/reference CSS import; reduced-motion respected

**Scale/Scope**: 21 primitives, 3 layout components, 7 screens + gallery, ~35 new locale keys, ~14 new test files

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Gate | Pre | Post | Evidence |
|---|---|---|---|---|
| I | Spec §§ cited; matches the MVP spec | ✅ | ✅ | §3 Frontend Structure (`components/`, `layouts/`, `styles/`), App. A; no entity/endpoint changes |
| II | `phases.md` items identified | ✅ | ✅ | "Design system components" ⚠, "UI layout & routing skeleton" |
| III | Strings keyed in `en` **and** `ar` | ✅ | ✅ | data-model §5; parity test already enforces |
| IV | Kit-only UI; new primitives in `components/ui/`; Tailwind utilities; no per-page CSS | ✅ | ✅ | 17 primitives added there; `styles/{tokens,fonts,base,effects}.css` are shared design-system stylesheets, not per-page (R9) |
| V | API envelope | n/a | n/a | no API changes |
| VI | Layered backend / migrations | n/a | n/a | no server changes |
| VII | Security | ✅ | ✅ | gallery route sits behind `ProtectedRoute`; fonts served same-origin (no third-party requests) |
| VIII | Data model | n/a | n/a | — |
| IX | Tests for acceptance criteria | ✅ | ✅ | SC-002/003/004 automated (gallery coverage, token guard, primitives, unchanged page tests); SC-001/005/006/007 via quickstart walk-through |
| — | New runtime deps justified | ✅ | ✅ | none added (R3, R4, R12) |

**Gate result**: PASS — no deviations.

## Project Structure

### Documentation (this feature)

```text
specs/002-design-system-adoption/
├── plan.md · research.md · data-model.md · quickstart.md
├── contracts/{components.md, shell-and-screens.md}
├── checklists/requirements.md
└── tasks.md   (/speckit-tasks)
```

### Source Code (client only)

```text
client/
├── index.html                          # title, lang, font preloads (400/700)
├── public/fonts/cairo/{Cairo-Regular,Cairo-Medium,Cairo-SemiBold,Cairo-Bold}.ttf + OFL.txt   # NEW
└── src/
    ├── index.css                       # imports tailwind + styles/*
    ├── styles/                         # NEW — design-system stylesheets (shared, token-driven)
    │   ├── tokens.css                  # @theme: colours, fonts, text scale, ds spacing, radii, shadows, motion, layout
    │   ├── fonts.css                   # 4 × @font-face Cairo, font-display: swap
    │   ├── base.css                    # body defaults, focus ring, dialog scroll lock, reduced motion, selection
    │   └── effects.css                 # .perforated-top, .auth-backdrop, .ticket-print, .inset-bar-start
    ├── components/ui/
    │   ├── cn.ts, index.ts             # NEW — class joiner, barrel export
    │   ├── Button.tsx Input.tsx Select.tsx Alert.tsx      # rebuilt on tokens (props preserved, extended)
    │   ├── Textarea.tsx Toggle.tsx FormField.tsx          # NEW
    │   ├── Badge.tsx IconWrapper.tsx Card.tsx StatCard.tsx StatsGrid.tsx PageHeader.tsx   # NEW
    │   ├── TableCard.tsx Table.tsx AvatarCell.tsx TableActions.tsx TableEmpty.tsx FilterBar.tsx  # NEW
    │   ├── Modal.tsx Pagination.tsx Avatar.tsx Timeline.tsx DetailCard.tsx  # NEW
    │   └── Toast.tsx EmptyState.tsx Skeleton.tsx           # NEW (Toast = provider + hook + region)
    ├── layout/
    │   ├── AppShell.tsx Sidebar.tsx TopHeader.tsx navigation.ts   # NEW (replaces MainLayout.tsx)
    │   └── AuthLayout.tsx                                        # NEW
    ├── pages/
    │   ├── Login.tsx Dashboard.tsx PatientsList.tsx AddPatient.tsx PatientProfile.tsx AdminUsers.tsx AdminOrg.tsx  # recomposed
    │   └── dev/Gallery.tsx                                       # NEW
    ├── api/auth.ts                     # AuthUser.is_provider?
    ├── App.tsx                         # AppShell, ToastProvider, /dev/gallery route
    └── test/
        ├── setup.ts                    # + <dialog> polyfill for jsdom
        ├── ui/{Badge,Modal,Toast,Pagination,Toggle,Table}.test.tsx   # NEW (StatCard asserted in Table.test)
        ├── layout/AppShell.test.tsx    # NEW — active item, RTL mirroring, profile block
        ├── gallery.test.tsx            # NEW — coverage + renders in en/ar
        ├── tokens.test.ts              # NEW — no raw colours / default palette classes
        └── pages/*.test.tsx            # UNCHANGED assertions
client/public/locales/{en,ar}/translation.json   # + nav.*, common.*, gallery.*, dashboard.*
```

**Structure Decision**: frontend-only change inside the existing `client/` workspace; `styles/` is
introduced exactly as MVP Spec §3 lists it ("Global styles & design tokens"); `layout/` gains the
shell/auth layouts (spec calls the folder `layouts/` — the existing singular name is kept to avoid a
rename with no behavioural value; noted for a future tidy-up).

## Phase 0 — Research (complete)

[research.md](./research.md): tokens via `@theme` and the blue/neutral palette table (R1), Cairo
self-hosting (R2), component architecture with logical utilities (R3), native `<dialog>` modal (R4),
toasts (R5), gallery + coverage test (R6), token-only guard (R7), shell (R8), auth layout & effects
stylesheet (R9), existing tests as behavioural contract (R10), reduced motion/responsiveness (R11),
non-goals (R12).

## Phase 1 — Design & Contracts (complete)

[data-model.md](./data-model.md) (token model, variant vocabulary, nav config, locale keys),
[contracts/components.md](./contracts/components.md) (props + a11y per component),
[contracts/shell-and-screens.md](./contracts/shell-and-screens.md) (shell markup, auth layout, screen
compositions, global stylesheets), [quickstart.md](./quickstart.md).

## Implementation order (input for `/speckit-tasks`)

1. **Foundation**: fonts copied + `fonts.css`; `tokens.css`; `base.css`; `effects.css`; `index.css`
   imports; `index.html` preloads/title; `cn.ts`; `test/setup.ts` dialog polyfill; `tokens.test.ts`
   (red until pages are migrated → run it last in the suite or start it scoped to `components/ui`).
2. **Kit — form & feedback**: Button, Input, Select, Textarea, Toggle, FormField, Alert, Badge,
   IconWrapper, Toast (+ tests).
3. **Kit — layout & data**: Card, StatCard, StatsGrid, PageHeader, TableCard/Table/AvatarCell/
   TableActions/TableEmpty, FilterBar, Avatar, Pagination, Modal, Timeline, DetailCard, EmptyState,
   Skeleton (+ tests); `index.ts` barrel.
4. **Shell**: navigation.ts, Sidebar, TopHeader, AppShell, AuthLayout; App.tsx wiring (ToastProvider,
   shell, gallery route); remove MainLayout; AppShell test.
5. **Screens**: Login → Dashboard → PatientsList → AddPatient → PatientProfile → AdminUsers (modal) →
   AdminOrg; run page tests after each.
6. **Gallery**: `pages/dev/Gallery.tsx` + `gallery.test.tsx`; then enable `tokens.test.ts` over pages.
7. **Close-out**: quickstart walk-through, locale parity, `phases.md`, `CLAUDE.md`, PR.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

No violations. (For transparency: shared stylesheets under `client/src/styles/` hold the tokens,
`@font-face` and four effects utilities that Tailwind cannot express as classes; they are
design-system files consumed by the kit, which constitution IV permits — the rule forbids *per-page*
CSS.)
