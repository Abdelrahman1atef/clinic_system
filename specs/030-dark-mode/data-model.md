# Data Model: Dark Mode (030)

## Stored data

### User interface preference `theme` (clinic users — no schema change)

`users.preferences` (JSONB, §6 rule 9) gains the key `theme`:

| Key | Values | Default when missing | Written by |
|---|---|---|---|
| `theme` | `light` / `dark` / `system` | `system` | the user only, `PATCH /api/v1/users/me/preferences` (validated by `PREFERENCE_RULES`, audited by the user service) |

Refused during a support session by the existing deny list (`/users/*` writes).

### `PlatformAdmin.theme` (operators — additive migration)

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `theme` | enum `UiTheme` (`light`, `dark`, `system`) | NOT NULL, default `system` | Changed only by the administrator, `PUT /api/v1/platform/auth/me/theme` |

Migration `20261019100000_platform_admin_theme`: `CREATE TYPE "UiTheme" AS ENUM ('light','dark','system');
ALTER TABLE platform_admins ADD COLUMN theme "UiTheme" NOT NULL DEFAULT 'system';` — additive, no data step, safe for
rollback (an older release ignores the column). `platform_admins` is not a clinic table (no row-level policy).

### Remembered theme (per browser)

`localStorage['clinic-ui.theme']` = `light` | `dark` | `system`. Nothing else (no user id). Written by
`applyThemeChoice`; read by `theme-init.js` and `readStoredChoice()`. Anything else reads as `system`. Each app has its
own origin, so the clinic app and the console keep separate values.

## Document state

`<html data-theme="light|dark" style="color-scheme: light|dark">` — always the **resolved** theme. Light islands:
`data-theme="light"` on the island's root element.

## Token table

Light values are the `@theme` block (`packages/ui/styles/tokens.css`); dark values live in
`packages/ui/styles/themes.css`. **Bold** light values are corrections made by this feature (research R2).

| Token | Light | Dark | Notes |
|---|---|---|---|
| `primary` | `#2563eb` | `#6aa8ff` | fills, links, active states |
| `primary-hover` | `#1d4ed8` | `#94c0ff` | |
| `primary-strong` | `#1e40af` | `#b9d5ff` | text on `primary-soft` |
| `primary-light` | `rgba(37,99,235,0.08)` | `rgba(106,168,255,0.14)` | tint behind active items |
| `primary-soft` | `#dbeafe` | `#1c3358` | selection, soft badges |
| `primary-deep` | `#172554` | `#dbe8ff` | strongest text on soft |
| `on-primary` (new) | `#ffffff` | `#08101f` | text and icons on `primary` fills (replaces `text-white`) |
| `accent` | `#64748b` | `#94a3b8` | |
| `accent-soft` | `#f1f5f9` | `#1b263b` | |
| `ring` | `#2563eb` | `#6aa8ff` | focus ring |
| `bg` | `#f5f7fa` | `#0b1220` | page |
| `surface` | `#ffffff` | `#131c2e` | cards, dialogs, menus |
| `surface-subtle` | `#fafbfc` | `#172236` | |
| `border` | `#e2e8f0` | `#2a3852` | dividers, card edges |
| `control-border` (new) | **`#7d8ba0`** | `#5f7090` | inputs, selects, check boxes (WCAG 1.4.11) |
| `text` | `#0f172a` | `#e6ebf2` | |
| `text-secondary` | `#475569` | `#b0bccd` | |
| `text-faint` | **`#5d6b80`** (was `#94a3b8`) | `#8d9bb0` | |
| `table-header` | `#f1f5f9` | `#1b263b` | |
| `sidebar-hover` | `#f1f5f9` | `#1b263b` | |
| `success` / `-bg` / `-text` | **`#187a4e`** (was `#1e8a5a`) / `#e4f4eb` / `#116b44` | `#3ccf8e` / `#12301f` / `#7fe0b1` | |
| `warning` / `-bg` / `-text` | **`#a35f0c`** (was `#d08a1e`) / `#faf0df` / `#8a5a10` | `#f0b44c` / `#36260c` / `#f6cd85` | |
| `info` / `-bg` / `-text` | `#2f6fb2` / `#e7f0f9` / `#1f5285` | `#6aa8ff` / `#12294a` / `#a9cbff` | |
| `danger` / `-bg` / `-text` | `#b13b32` / `#f9e9e7` / `#922b24` | `#ff7b6e` / `#3a1513` / `#ffaba2` | |
| `compare-improved` | **`#187a4e`** | `#3ccf8e` | |
| `compare-stable` | **`#5d6b80`** | `#8d9bb0` | |
| `compare-worse` | `#b13b32` | `#ff7b6e` | |
| `visit-new` / `-bg` | `#1d5fc4` / `#e7effc` | `#8ab4ff` / `#16294a` | |
| `visit-followup` / `-bg` | `#6d3fc0` / `#efe9fa` | `#c3a6ff` / `#2a1d47` | |
| `visit-emergency` / `-bg` | `#b9461a` / `#fcebe3` | `#ff9a6b` / `#3d1d10` | |
| `backdrop` (new) | `rgba(15,23,42,0.45)` | `rgba(2,6,16,0.66)` | `dialog::backdrop` |
| `material-*` (13), `pulp`, `bone`, `gum`, `heatmap-1…5`, `research-1…3`, `chart-1…3` | unchanged | — | **same in both themes** (light islands only, R3) |

Shadows (`shadow-xs … xl`, `shadow-primary`) get dark values in `themes.css` (black, higher opacity; primary glow from
the dark primary).

### Contrast pairs checked by the test (both themes)

Text ≥ 4.5:1 — `text`, `text-secondary`, `text-faint` on `bg`, `surface`, `surface-subtle`, `table-header`; `primary`
on `surface` and `bg`; `on-primary` on `primary` and `primary-hover`; `primary-strong` and `primary-deep` on
`primary-soft`; `primary` on `primary-light` over `surface`; each status `-text` on its `-bg`; `success`, `warning`, `info`, `danger` on `surface` and `bg` (they are used as text,
e.g. the danger button); each `visit-*` on its `-bg` and on `surface`; `compare-*` and `accent` on `surface`; `text` on `accent-soft`.

Non-text ≥ 3:1 — `ring` on `surface` and `bg`; `control-border` on `surface` and `bg` (also the off track of the
toggle).

## State: the theme choice

```
             pick Light / Dark / System (menu)
   ┌──────────────────────────────────────────────┐
   ▼                                              │
 choice ──resolve(System → device setting)──► data-theme on <html> ──► token values
   │                                              ▲
   ├─ saved to the account (clinic preference /   │ device changes (System only)
   │  operator column) — not in a support session │ storage event (another tab)
   └─ remembered in this browser (first paint) ───┘
```
