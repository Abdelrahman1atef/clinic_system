# UI contract (030)

## Document attribute

- `<html data-theme="light|dark">` — resolved theme, set by `theme-init.js` before first paint and by
  `applyThemeChoice()` afterwards. Inline `style="color-scheme: light|dark"` set alongside.
- Any element with `data-theme="light"` is a **light island**: tokens inside it take their light values on screen.
- In print every element uses the light values (both theme blocks are `@media screen`).

## Storage

- `localStorage['clinic-ui.theme']` ∈ `light` | `dark` | `system`; other or missing → `system`; storage errors →
  `system`. Written only by `applyThemeChoice()`.

## `packages/ui` exports

```ts
export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export const THEME_CHOICES: readonly ThemeChoice[];          // ['light', 'dark', 'system']
export const THEME_STORAGE_KEY = 'clinic-ui.theme';
export function readStoredChoice(): ThemeChoice;
export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): ResolvedTheme;
export function applyThemeChoice(choice: ThemeChoice): ResolvedTheme;  // stores, sets attribute + color-scheme, watches the device while System
export function startThemeSync(): () => void;                  // storage-event + device listeners; returns a stop function
export function ThemeChoiceControl(props: { value: ThemeChoice; onChange(choice: ThemeChoice): void; size?: 'sm' | 'md' }): JSX.Element;
export const LIGHT_ISLAND: { 'data-theme': 'light' };          // spread on an island's root element
export const lightIslandClassName: string;                     // 'light-island …' — visible edge on a dark page
```

`ThemeChoiceControl` renders a `SegmentedControl` (radiogroup) labelled `theme.label` with options `theme.light`,
`theme.dark`, `theme.system` (Sun, Moon, Monitor icons). Keys added to `KIT_I18N_KEYS`.

## `theme-init.js` (classic script, ~1 KB, no imports)

1. `choice = localStorage.getItem('clinic-ui.theme')` → if not one of the three, `system` (any exception → `system`).
2. `resolved = choice === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : choice`
   (no `matchMedia` → `light`).
3. `documentElement.dataset.theme = resolved; documentElement.style.colorScheme = resolved`.

Referenced as the first element of `<head>` in `client/index.html` and `admin/index.html`:
`<script src="/theme-init.js"></script>`.

## Where the switch lives

| App | Entry | Clicks |
|---|---|---|
| Clinic | user menu (header) → *Theme* control | 2 (open menu, pick) |
| Console | header theme button → popover control | 2 (open, pick) |
| Console | *My account* page → *Theme* card | on the page |

## Light islands (root element carries `LIGHT_ISLAND`)

Clinic: `components/dental/ToothChart.tsx` (both styles, legend included), the tooth picker drawing
(`components/dental/picker/ToothPickerPanel.tsx`), `components/perio/PerioGraph.tsx`, `PerioHeatmap.tsx`, the perio
history and comparison graphs, `Perio3DView.tsx`, the microbiology radar, the research charts, the QR panel
(`components/exchange/QrExportModal.tsx`). Kit: `BarChart.tsx`. The architecture test lists the exact files.

## Strings (en + ar)

`theme.label` Theme / المظهر · `theme.light` Light / فاتح · `theme.dark` Dark / داكن · `theme.system` System /
حسب الجهاز · `theme.menu_button` Change theme / تغيير المظهر (console header button) · gallery headings
`gallery.theme_light` / `gallery.theme_dark`.
