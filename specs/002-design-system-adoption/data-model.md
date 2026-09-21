# Data Model: Design System Adoption

This feature adds **no business data**. Its "model" is the design-token set every component consumes,
the component variant vocabulary, and the navigation configuration of the shell.

## 1. Token model (`client/src/styles/tokens.css`, `@theme`)

| Group | Tokens | Utility form |
|---|---|---|
| Colour — brand | `primary`, `primary-hover`, `primary-strong`, `primary-light`, `primary-soft`, `primary-deep`, `accent`, `accent-soft`, `ring` | `bg-primary`, `text-primary-strong`, `ring-ring`, … |
| Colour — surfaces & text | `bg`, `surface`, `surface-subtle`, `border`, `text`, `text-secondary`, `text-faint`, `table-header`, `sidebar-hover` | `bg-surface`, `text-text-secondary`, `border-border` |
| Colour — status (×4: success, warning, info, danger) | `<s>`, `<s>-bg`, `<s>-text` | `bg-success-bg text-success-text` |
| Typography | fonts `sans/display/data` (= Cairo stack); sizes `h1 h2 h3 lg md sm` with line-height + weight modifiers | `font-sans`, `text-h2`, `text-md` |
| Spacing | `ds-1 … ds-10` = 5,10,12,15,20,24,30,40,48,56 px | `p-ds-6`, `gap-ds-3`, `mb-ds-7` |
| Radii | `sm 10px`, `md 14px`, `lg 18px`, `xl 24px`, `pill 999px`, `full 50%` | `rounded-md` |
| Shadows | `xs sm md lg xl primary` | `shadow-sm`, `shadow-primary` |
| Motion | `duration-fast 150ms`, `duration-base 220ms`, `ease-ds` | `duration-base ease-ds` |
| Layout | `sidebar 264px`, `header 64px`, `content 1560px` | `w-sidebar`, `h-header`, `max-w-content` |

Rule (SC-003): outside `client/src/styles/*.css` no raw colour, radius or shadow value and no Tailwind
default palette class may appear in `components/ui`, `layout` or `pages`.

## 2. Component variant vocabulary (`contracts/components.md` has the props)

| Component | Variants / states |
|---|---|
| Button | `primary` `secondary` `danger` `ghost`; `size: md \| sm`; `iconOnly`; `isLoading`; `disabled` |
| Badge | `success` `warning` `info` `danger` `primary` `secondary` `neutral`; `size: md \| lg` |
| IconWrapper | `primary` `blue` `amber` `green` `neutral`; `size: md (46px) \| sm (32px)` |
| Alert | `error` `success` `info` `warning` |
| Input / Select / Textarea | `label`, `hint`, `error`, `required`, `disabled`, `size: md` |
| Toggle | `checked`, `disabled`, `label` |
| StatCard | `label`, `value` (tabular), `icon` (IconWrapper variant), optional `trend` |
| PageHeader | `title`, `icon?`, `subtitle?`, `actions?` |
| Card / DetailCard / DetailRow | `title?`, `actions?`; row `label`, `value`, `full?` |
| TableCard | `title`, `actions?`, `footer?` (e.g. Pagination); `Table` head/body; `AvatarCell name sub? initials`; `TableActions`; `TableEmpty message` |
| FilterBar | children (Input/Select/Button) |
| Modal | `open`, `onClose`, `title`, `footer?`, `size: sm \| md \| lg` |
| Pagination | `page`, `pageCount`, `onChange`; renders first/prev/…/next/last with logical order |
| Avatar | `name` → initials or `src`; `size: sm(28) md(40) lg(80) xl(100)`; `shape: circle \| rounded` |
| Timeline / TimelineItem | `marker: success \| info \| warning \| danger`; `date`, `title`, `children` |
| Toast | `variant: success \| error \| info \| warning`; `message`; `duration?` |
| EmptyState | `icon?`, `title`, `description?`, `action?` |
| Skeleton | `variant: text \| block \| circle`; `width/height` |

## 3. Shell navigation configuration (`layout/navigation.ts`)

```
NavSection { labelKey: string; items: NavItem[] }
NavItem    { to: string; labelKey: string; icon: LucideIcon; end?: boolean }
```
Sections for this feature: *Main* (dashboard, patients) · *Administration* (users, organisation).
Later modules append items; the sidebar renders whatever the config holds.

## 4. Auth user shape consumed by the shell

`AuthUser` gains optional `is_provider?: boolean` (already returned by `POST /auth/login`), used for
the profile block's role label until roles arrive with feature 003.

## 5. Localisation keys added (both catalogues)

`nav.{main,administration}`, `common.{close,dismiss,previous,next,first_page,last_page,page_of,actions,view,edit,delete,confirm,open_menu,no_results}`,
`gallery.{title,subtitle}` (developer-only but still bilingual), `dashboard.{checked_in,today_revenue,placeholder_hint}` (placeholder stats),
`users.{add_user_title,cancel}` (modal), `messages.user_created` (toast). This is the single authoritative list; T018 adds exactly these.
