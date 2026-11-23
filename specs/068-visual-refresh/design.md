# 068 — The deep-teal design system (what the kit now is)

This is the durable record of the look built in 068. The values live in `packages/ui/styles/tokens.css` (light) and
`themes.css` (dark + the light-island copy); this file says what each one is for.

## The world

Bilingual medicine packaging: a white box, one deep committed colour, printed square-cornered labels, a colour band that
tells one product line from another. On a working screen the world lends only four things — the palette, the type
density, small corners, and one signature (the category band and label on visit rows). Navigation, controls and layout
are the standard ones and were not changed.

**Scene**: reception desks and treatment rooms in Egyptian and Gulf clinics, bright daylight or white LED, long days into
the evening. Light is the default; the dark theme is for the evening hours and keeps the same teal hue.

## Colour roles

| Role | Light | Dark | Used for |
|---|---|---|---|
| `primary` | `#0d6b63` | `#55c4b5` | primary buttons, links, selected tab, focus edge |
| `primary-soft` / `-strong` | `#d6ebe7` / `#084a44` | `#143b37` / `#ade7de` | selected pagination, primary badge, initials |
| `rail` | `#0b3c37` | `#11302c` | the side menu field (clinic app + console), the upper field of the sign-in screens |
| `rail-text` / `rail-muted` | `#e4f2ef` / `#9dc4bc` | `#dcece8` / `#8eb3ab` | menu labels / menu group names |
| `rail-active` / `-active-text` | `#d2eae4` / `#06332e` | `#235650` / `#f0fbf8` | the selected menu item's own fill |
| `bg` / `surface` | `#f1f4f3` / `#ffffff` | `#0b1413` / `#111d1b` | page ground / panels |
| `border` / `control-border` | `#dae1df` / `#788985` | `#253936` / `#5f7773` | panel hairlines / input edges (≥ 3:1) |
| `text` / `-secondary` / `-faint` | `#122220` / `#43524e` / `#566561` | `#e3eeec` / `#acbfbb` / `#8aa09b` | ink, green-tinted |
| `success` | `#2b7623` | `#72cf5f` | leaf green, so it never reads as the primary teal |
| `info` / `warning` / `danger` | blue / amber / brick | lighter inks | status, unchanged in meaning |
| `visit-*` | blue / violet / ember | lighter inks | the category band and label on waiting-list rows |

Every pair in `packages/ui/test/themes.test.ts` reaches 4.5:1 (text) or 3:1 (rings, control edges) in both themes,
including `rail-text` on `rail` and on `rail-hover`.

## Shape and depth

- Corners: `sm` 6 px (buttons, inputs, badges, chips, menu items), `md` 8 px (panels, cards, tables, toasts, popovers),
  `lg` 10 px (dialogs, the sign-in card), `xl` 12 px. Pills only for counters, dots, toggles and progress bars.
- Panels: a 1 px `border` hairline, no shadow, no hover lift.
- Floating layers only: `shadow-md` (menus), `shadow-lg` (popovers, toasts, the sign-in card), `shadow-xl` (sheets) —
  each with a real vertical offset. `shadow-primary` is a 1 px edge, not a coloured halo.

## Component rules

- **Buttons**: primary teal fill with a pressed state (`primary-strong`); secondary white with a hairline that firms on
  hover; `rail` variant for an action on the teal menu (the Owner's *Clinic settings*).
- **Inputs**: control edge at rest, `text-faint` edge on hover, a two-pixel teal edge on focus (border + 1 px ring), a
  two-pixel danger edge when invalid.
- **Badges, chips, visit-category labels**: square-cornered printed labels (`rounded-sm`).
- **Stat cards**: label above, the figure large and tabular, a plain icon in its tone at the end — no tile.
- **Empty states**: a plain 32 px icon in `text-faint`, then the title.
- **Toasts**: a full 1 px border in the message's tone, never a side stripe.
- **Field labels**: sentence case `text-sm` medium, never small tracked capitals.
- **Side menu**: the teal field; groups named in `rail-muted`; the current item filled with `rail-active`; focus outline
  in `rail-text` so it shows on the teal.
- **Browser surfaces**: `accent-color`, `caret-color` and `scrollbar-color` from the palette; tabular numerals in tables.

## Not changed on purpose

The tooth chart, perio and research colours (clinical meaning, light islands), every print and PDF layout, the Cairo
font, the type scale, the spacing scale and every layout.
