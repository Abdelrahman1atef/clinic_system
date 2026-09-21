# Contract: Application Shell, Auth Layout and Screen Compositions

## AppShell (`client/src/layout/AppShell.tsx`)

```
<div class="flex h-dvh bg-bg">
  <Sidebar/>                                   w-sidebar (264px), bg-surface, border-e border-border
  <div class="flex-1 flex flex-col min-w-0">
    <TopHeader/>                               h-header (64px), bg-surface, border-b
    <main class="flex-1 min-w-0 overflow-y-auto p-ds-7">
      <div class="mx-auto max-w-content"><Outlet/></div>
    </main>
  </div>
</div>
```

**Sidebar** — header row (h-header: logo icon + `common.app_name`), `nav` with sections from
`layout/navigation.ts` (`nav.main`, `nav.administration`), items = `NavLink` (`flex items-center gap-ds-3
px-[14px] py-ds-3 rounded-sm text-md font-medium`), **active** = `bg-primary-light text-primary font-bold`
plus a 3px inset bar on the *logical start* edge (`shadow-[inset_3px_0_0]` expressed via a token utility
`inset-bar-start` in `styles/effects.css` so it flips in RTL). Section label: 11px/700 uppercase
`text-text-faint tracking-wide`. Bottom profile block: `Avatar size="sm"` + name + role label
(`common.provider`/`common.staff`), then `Button variant="ghost" iconOnly aria-label={t('common.logout')}`.

**TopHeader** — right-aligned (logical end) cluster: language toggle (`Button variant="secondary"
size="sm"` with `Globe`), greeting `dashboard.welcome_nav, {first_name}`.

Direction: `document.documentElement.dir` is set by the shell effect (unchanged); all spacing uses
logical utilities so no `rtl:` overrides are needed except icon mirroring.

## AuthLayout (`client/src/layout/AuthLayout.tsx`)

Full-viewport `bg-bg` with a subtle radial tint (`styles/effects.css .auth-backdrop`), centred card
`max-w-[420px] w-full bg-surface border border-border rounded-lg shadow-lg p-ds-8 relative
overflow-hidden perforated-top ticket-print`. Slots: logo section (icon in `IconWrapper` + product
name `text-lg font-bold`), title `text-[22px]/600` (token `text-h3`-ish → use `text-h3` scaled by a
`title` slot class), body (form), footer links.

## Screen compositions (behaviour unchanged — existing tests are the contract)

| Screen | Composition |
|---|---|
| Login | `AuthLayout` → `Alert` (banner) → `Input` ×2 → `Button className="w-full"`; same labels (`login.email`, `login.password`, `login.sign_in`) |
| Dashboard | `PageHeader` (`dashboard.welcome`) → `StatsGrid` with 4 `StatCard`s: today's appointments, new patients, checked-in, today's revenue (values 0 / placeholders until modules 007/013 — labelled as such via `hint`) |
| Patients list | `PageHeader` with action `Button` (link to `/patients/new`) → `FilterBar` (search `Input type="search"` + `Button variant="secondary"`) → `TableCard` title `patients.title`: `Table` columns patient_id / name (`AvatarCell`) / contact / last_visit / actions (`TableActions` → view) · `TableEmpty` · optional `Alert` for load errors · `Pagination` slot in `footer` (rendered when `pageCount > 1`; list API is not paginated yet → hidden) |
| Add patient | `PageHeader` (title + cancel action) → `Card` → form grid with `Input`/`Select` + inline errors + `Alert` banner (unchanged behaviour) |
| Patient profile | two-column: `DetailCard` (avatar `lg`, name, patient number `Badge primary`, `DetailRow`s phone/e-mail/DOB/tags) + `DetailCard` "timeline" with `Timeline` of appointments (`marker` by status: completed→success, scheduled/confirmed→info, cancelled/no_show→danger, else warning) · `EmptyState` when none |
| Admin users | `PageHeader` + action `Button` "Add user" opens `Modal` (title `users.add_user`); modal body = form (`Input`×4 + `Select` provider) with inline errors + `Alert`; footer = cancel/save `Button`s; success closes modal, `useToast().show(success)`, refreshes `TableCard` table (name `AvatarCell`, email, status `Badge success/danger`, role) |
| Admin organisation | `PageHeader` → `Card` → form (`Input`×3) + `Alert` banner/success (keep `Alert` success for test stability) + `Button` |
| Gallery (`/dev/gallery`) | `PageHeader` + one `Card` per primitive with every variant labelled; language toggle in header |

## Global styles

- `client/src/index.css`: `@import "tailwindcss"; @import "./styles/tokens.css"; @import "./styles/fonts.css"; @import "./styles/base.css"; @import "./styles/effects.css";`
- `base.css`: `html { font-family: var(--font-sans) } body { @apply bg-bg text-text text-md antialiased }`,
  `:focus-visible` ring, `body:has(dialog[open]) { overflow: hidden }`, reduced-motion rule, `::selection` tint.
- `effects.css`: `.perforated-top`, `.auth-backdrop`, `.ticket-print` keyframe, `.inset-bar-start`.
