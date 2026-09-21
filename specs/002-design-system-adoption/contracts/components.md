# Contract: Primitive Component APIs (`client/src/components/ui/`)

All components: function components, `className` passthrough (appended last), logical-direction
styling only, visible focus ring `focus-visible:ring-2 ring-ring ring-offset-2`, and no default
Tailwind palette classes (token utilities only). Every component is exported from
`components/ui/index.ts` and rendered in `pages/dev/Gallery.tsx`.

| Component | Props (TypeScript) | Behaviour / a11y |
|---|---|---|
| `Button` | `variant?: 'primary'\|'secondary'\|'danger'\|'ghost'` (default primary) · `size?: 'md'\|'sm'` · `iconOnly?: boolean` · `isLoading?: boolean` · `type` defaults to `button` · native button attrs | `disabled` while loading, `aria-busy`; iconOnly requires `aria-label` (TS: `aria-label` required when `iconOnly`) |
| `Input` | `label?` `hint?` `error?` `required?` + native input attrs | `id` defaults to `name`; `aria-invalid` when error; `aria-describedby` → hint/error ids; `role="alert"` on error text; localised `setCustomValidity` |
| `Select` | as Input + `options: {value,label}[]` `placeholder?` | custom chevron (`ChevronDown`, `rtl:` mirrored), same a11y as Input |
| `Textarea` | as Input + `rows?` | resizable vertically, min-height 100px |
| `Toggle` | `checked` `onChange(checked)` `label?` `disabled?` `name?` | native checkbox inside a `<label>`; track/thumb via CSS; keyboard toggles with Space |
| `FormField` | `label` `hint?` `error?` `required?` `htmlFor` `children` | shared wrapper used by Input/Select/Textarea internally; exported for custom controls |
| `Alert` | `variant: 'error'\|'success'\|'info'\|'warning'` `children` `onDismiss?` | `role="alert"` for error, `role="status"` otherwise |
| `Badge` | `variant?: 'success'\|'warning'\|'info'\|'danger'\|'primary'\|'secondary'\|'neutral'` (default neutral) · `size?: 'md'\|'lg'` | inline pill, `white-space: nowrap` |
| `IconWrapper` | `variant?: 'primary'\|'blue'\|'amber'\|'green'\|'neutral'` · `size?: 'md'\|'sm'` · `children` (icon) | 46/32 px square, `rounded-md`, `aria-hidden` unless `label` given |
| `Card` | `title?` `actions?` `padding?: 'md'\|'none'` `children` | surface + border + `rounded-md` + `shadow-xs` |
| `StatCard` | `label` `value: string\|number` `icon?: ReactNode` `iconVariant?` `hint?` | value in `tabular-nums`, `dir="ltr"` |
| `StatsGrid` | `children` | `grid-cols-2 xl:grid-cols-4 gap-ds-5` |
| `PageHeader` | `title` `icon?` `subtitle?` `actions?` | `<h1 class="text-h2">` (page title size 26px → nearest token h2), actions wrap |
| `TableCard` | `title` `actions?` `footer?` `children` | header bar 44px (`bg-table-header`), body `overflow-x-auto`, `rounded-lg` |
| `Table` / `Table.Head` / `Table.Body` / `Table.Row` / `Table.Cell` / `Table.HeaderCell` | native table elements with token styling; `HeaderCell align?: 'start'\|'end'` | `th` 12px/600 secondary; `td` 46px rows; hover tint |
| `AvatarCell` | `name` `sub?` `src?` | Avatar(sm) + name + sub (truncate + title) |
| `TableActions` | `children` | `flex gap-1 whitespace-nowrap`, use `Button iconOnly variant="ghost" size="sm"` |
| `TableEmpty` | `message` `colSpan` `icon?` | single row, centred, `text-text-secondary` |
| `FilterBar` | `children` | `flex flex-wrap gap-ds-2 mb-ds-5`; child Input/Select `min-w-[160px]` (layout token `--container-filter: 160px`) |
| `Modal` | `open` `onClose()` `title` `footer?` `size?: 'sm'\|'md'\|'lg'` `children` `initialFocusRef?` | `<dialog>`; Escape and backdrop click call `onClose`; focus restored to opener; body scroll locked; close button `aria-label={t('common.close')}` at the logical end |
| `Pagination` | `page` `pageCount` `onChange(page)` `siblings?=1` | `<nav aria-label>`; first/prev/next/last `Button iconOnly ghost` with mirrored chevrons; current page `aria-current="page"`; gap `…` |
| `Avatar` | `name?` `src?` `alt?` `size?: 'sm'\|'md'\|'lg'\|'xl'` `shape?: 'circle'\|'rounded'` | initials (first letters of first two words) on primary gradient when no `src` |
| `Timeline` / `TimelineItem` | item: `marker?: 'success'\|'info'\|'warning'\|'danger'` `date` `title` `children?` | vertical line on the logical start side; marker 12px circle |
| `DetailCard` / `DetailRow` | card: `title` `actions?`; row: `label` `value` `full?` `icon?` | two-column grid `md:grid-cols-2`, `full` spans both |
| `ToastProvider` / `useToast()` | `show({ variant, message, duration? }): id` · `dismiss(id)` | region `role="status" aria-live="polite"` fixed `bottom-ds-5 end-ds-5`; max 5; default 4000 ms |
| `EmptyState` | `icon?` `title` `description?` `action?` | centred, `py-ds-8` |
| `Skeleton` | `variant?: 'text'\|'block'\|'circle'` `className?` | `animate-pulse bg-table-header`, `motion-reduce:animate-none` |

Removed/renamed: none — `Button`, `Input`, `Select`, `Alert` keep their current prop names (existing
pages and tests compile unchanged). `Button` gains `size`/`iconOnly`; `Alert` gains `warning`/`onDismiss`.
