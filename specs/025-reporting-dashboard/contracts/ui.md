# UI Contract: Reporting Dashboard (025)

Kit components only (`components/ui`), token utilities, every string `t()` in en + ar, RTL by logical utilities, money
by `formatMoney(amount, currency, language)`, percentages by `formatPercent` (new, `components/reports/format.ts`,
`Intl.NumberFormat` `style: 'percent'`, one decimal, Arabic-Indic digits in Arabic as `formatMoney`). Entry points
follow `docs/rules.md` §6a (one or two clicks from where the user expects them).

## Home page (`pages/Dashboard.tsx`)

| Caller | Shows | Notes |
|---|---|---|
| `appointments:read` + `reports:read` (Owner, Admin, Doctor) | `ClinicDashboard` with **`TodayAtAGlance`** in the top row's middle slot instead of `TodayStats` | One set of figures (D5); `MyCard`, `PatientSearchBox`, `WaitingList`, `PreVisitPanel` unchanged |
| `appointments:read` only (Receptionist, Assistant) | `ClinicDashboard` unchanged (021 `TodayStats`) | — |
| `reports:read` only (Accountant) | **`FinanceDashboard`** | replaces `PlaceholderDashboard` |
| neither (custom roles) | **`WelcomeDashboard`** — greeting + quick links the user may open (patients, register patient, invoices, payments, …) | no placeholder figures (`PlaceholderDashboard.tsx` deleted) |

## New pieces

| Piece | Where | Grant | Behaviour |
|---|---|---|---|
| `components/dashboard/TodayAtAGlance.tsx` | `ClinicDashboard` top row | `reports:read` (+ `appointments:read`) | `Card` titled *Today at a glance* (*My day at a glance* for `summary`). `GET /reports/dashboard?date=` reloaded on the waiting list's `reloadKey` (as `TodayStats`) and by its *Refresh* icon button (`fresh=true`). Figures, each a link-styled tile (button) opening its target: **Appointments** `total` (hint: *N rescheduled*) → `/today`; **Next hour** → `/today`; **Waiting**, **In chair**, **Completed** → `/today`; **Cancelled**, **No-shows** → `/reports?tab=appointments&period=today`; **New consultations / Follow-ups** (one tile, two numbers) → `/today`; **New patients** → `/reports?tab=patients&period=today`; money row: **Today's revenue** (hint *of which X from insurance companies* when > 0) → `/reports?tab=revenue&period=today`, **Outstanding** (hint *X overdue*) → `/reports?tab=outstanding` (`all`/`financial`) or `/billing/income` (`summary`), **Insurers owe** → `/billing/receivables` (hidden for `summary`). Footer: *As of HH:mm* (`generated_at`, the user's `time_format`). A failed reload keeps the last figures with a warning `Alert` (as `TodayStats`). Zero is shown as 0. |
| `components/dashboard/FinanceDashboard.tsx` | home page | `reports:read`, no `appointments:read` | `PageHeader` greeting; `StatsGrid` of `StatCard`s: Today's revenue, Month-to-date net billed, Month-to-date collected (hint: collection ratio), Outstanding (hint overdue), Insurers owe — each card wrapped in a link to the report or page; quick-link `Button`s: *Reports*, *Cash summary* (`payments:read`), *Invoices* (`invoices:read`), *Receivables* (`invoices:read`). Branch = the user's. |
| `components/dashboard/WelcomeDashboard.tsx` | home page | none | Greeting + the quick links the user's grants allow (`New patient` when `patients:create`, as 014 P1). |
| `pages/Reports.tsx` (`/reports`, lazy) | sidebar *Reports* (section `nav.main`, after *Dashboard*) | `reports:read` (`RequirePermission`) | `PageHeader` *Reports* + *Print* button (current tab) + `GeneratedAt` (*As of HH:mm* + *Refresh*). Kit `Tabs` from `reportTabs.ts` `tabsFor(scope)`: `all` → Revenue, Patients, Appointments, Outstanding; `summary` → Revenue, Patients, Appointments; `financial` → Revenue, Outstanding. Address carries `tab`, `period`, `from`, `to`, `group_by`, `branch_id`, `provider_id` (`useSearchParams`, replace history); an unknown or disallowed tab opens the first allowed. |
| `components/reports/ReportFilters.tsx` | top of every tab (not Outstanding's period) | — | `FilterBar`: period `SegmentedControl` (*Today*, *This week*, *This month* (default), *Last month*, *This year*, *Custom*); *Custom* shows two date `Input`s (`dir="ltr"`); grouping `SegmentedControl` (*Day / Week / Month*, *Day* disabled over 92 days); branch `Select` (*All branches* + branches — only when the organisation has more than one); provider `Select` (`all`/`financial`, on Revenue and Appointments; `summary` never sees it). Server field errors shown under the controls (`useFieldErrors`). |
| `components/reports/ReportTotals.tsx` | each tab's headline | — | `StatsGrid` of `StatCard`s with a delta hint *▲ 12 % vs 1–8 Sep* / *▼ …* / *— no comparison* (the comparison period's label from `periods.ts`). For rates, the delta is in percentage points. The arrow is text + sign, never colour alone. |
| `components/reports/RevenueTab.tsx` | Reports *Revenue* | revenue scope | Totals: Net billed, Collected, Collection ratio, VAT (hint: billed and credit notes). `BarChart` (series *Net billed*, *Collected*) over the rows + the period `Table` (Period, Billed, Credit notes, Net billed, VAT, From patients, From insurers, Collected, Ratio; Total row; a day row is a link to `/billing/cash-summary?date=` for `payments:read`). Sections below, each a `Card` with its `Table` and `CsvButton`: **By doctor** (`GET …/by-doctor`; a provider name filters the page to that provider; *Not linked to a provider* and *Insurance companies* rows in italics; `summary`: own row, a link *Open My income*), **By service** (`SegmentedControl` *Services / Categories*; reconciling rows), **By payment method**. Each section loads when scrolled into view (first view) to keep the first paint quick. |
| `components/reports/PatientsTab.tsx` | Reports *Patients* | `all`, `summary` | Totals: Seen, New, Returning, Registrations (hint: converted). `BarChart` (*New*, *Returning*) + trend `Table`. **Where patients come from** (`all` only): `Table` Source, Registered, Share, Had a first visit + horizontal share bars (`BarChart` `orientation="horizontal"`). |
| `components/reports/AppointmentsTab.tsx` | Reports *Appointments* | `all`, `summary` | Totals: Appointments, No-show rate, Cancellation rate, Rescheduled (hint *N not closed* with a link to `/appointments` list view on the period). `BarChart` trend (*Completed*, *Cancelled*, *No-shows*). **By status** `Table`; **By doctor** `Table` (`all`); **Reminders** card: *With a reminder: 50 — no-shows 4 %*, *Without: 30 — 20 %* (or *Reminder figures start on <date>* when unavailable). **No-shows** `Table` (`GET /reports/no-shows`, paged `Pagination`): Date, Time, Patient (link `hubPath(id)`), Phone (`dir="ltr"`), Provider, No-shows (Badge warning when ≥ 3), Rebooked (date + status Badge) or *Rebook* `Button` (`appointments:create` → `navigate('/appointments', { state: { bookPatient, rebookedFrom } })`) and *Message* (`messages:send` → `SendMessageDialog presetType="general"`); **Repeated no-shows** list below. |
| `components/reports/OutstandingTab.tsx` | Reports *Outstanding* | `all`, `financial` | Filter: minimum amount `Input type="number"` (debounced 400 ms) + branch. Totals: Outstanding (hint patients), Over 90 days, Credits due to patients, Insurers owe (a link to `/billing/receivables`). Ageing `BarChart` (one series over the five buckets) + `Table` (Patient → `hubPath(id, 'billing')`, Phone, Invoices, Outstanding, the five buckets, Oldest due, Last payment, *Send payment reminder* `Button` for `messages:send` → `SendMessageDialog presetType="payment_reminder"` (2 clicks to send)), `Pagination`, totals row for the whole list, *N patients below the minimum* note. |
| `components/reports/CsvButton.tsx` | each table | — | `Button` *Download CSV* (secondary, small, icon); `GET` the same route with `format=csv&part=…` as a blob (`api/reports.ts` `downloadCsv`), `downloadBlob(blob, fileName)`; error toast. 1 click. |
| `components/reports/PrintReportButton.tsx` | `Reports` header | — | `recordPrint({ report: tab, from, to })` then `printPdf(() => import('../../reports/BusinessReport').then(m => m.buildBusinessReportBlob(…)))` with `loadOrganizationHeader`; disabled until the tab's data is loaded. 1 click. |
| `components/reports/GeneratedAt.tsx` | dashboard card footer, Reports header | — | *As of 10:42* + *Refresh* `Button` (icon, `aria-label`), calls the loader with `fresh`. |
| `components/reports/periods.ts`, `format.ts`, `reportTabs.ts`, `useReport.ts` | shared | — | `periods.ts` mirror of `shared/report-periods.ts` (+ `presetRange`, `periodLabel`); `format.ts` `formatPercent`, `formatDelta`; `reportTabs.ts` `tabsFor(scope)`, `isTabAllowed`; `useReport(loader, deps)` — loading / error / data / `refresh(fresh)` with stale-response protection. |
| `components/ui/BarChart.tsx` | kit (+ `index.ts`, gallery) | — | Props `{ data: { key, label, values: number[] }[], series: { name, token: 'chart-1' \| 'chart-2' \| 'chart-3' }[], format(value): string, orientation?: 'vertical' \| 'horizontal', ariaLabel }`. Bars as flex columns (vertical) or rows (horizontal), heights/widths as percentages of the largest value, one value axis (no dual axis), 2 px gap between bars of a group, rounded data end; legend (series name + swatch) when 2+ series, none for one; on hover/focus of a group a tooltip with every series value (`role="tooltip"`, keyboard focusable groups); the label row truncates with `title`; empty data → *No data for this period*. The time axis follows the document direction (Arabic: first period on the right). |
| `reports/BusinessReport.tsx` + `ReportTable` in `reports/ReportDocument.tsx` | PDF (lazy) | — | `ReportDocument` with the organisation letterhead; subtitle line: period, branch (or *All branches*), provider (when filtered), *Generated <date time>*; the tab's totals as `ReportSection` lines and every table as `ReportTable` (column headers, rows, bold total row; RTL reverses the column order). No charts in the PDF. |

## Changed pieces

| File | Change |
|---|---|
| `pages/Dashboard.tsx` | chooses `ClinicDashboard` / `FinanceDashboard` / `WelcomeDashboard` (table above) |
| `components/dashboard/ClinicDashboard.tsx` | renders `TodayAtAGlance` instead of `TodayStats` when `can('reports','read')`, same `date` and `reloadKey` |
| `components/dashboard/PlaceholderDashboard.tsx` | deleted |
| `pages/CashSummary.tsx` | initial date from `?date=` and branch from `?branch_id=` when valid (drill-down from the revenue report) |
| `layout/navigation.ts` | `{ to: '/reports', labelKey: 'nav.reports', icon: ChartColumn, permissions: ['reports:read'] }` after *Dashboard* |
| `App.tsx` | `const Reports = lazy(() => import('./pages/Reports'))`; route `reports` behind `RequirePermission permission="reports:read"` |
| `hooks/usePermissions.ts` | `scopeOf(resource, action)` → `'all' \| 'own' \| 'summary' \| 'financial' \| null` from `user.scopes` |
| `api/report-events.ts` | `ReportKind` += `business_report`; `ReportEventInput` `patient_id` optional, `report?`, `from?`, `to?` |
| `api/reports.ts` (new) | typed helpers for the eight routes + `downloadCsv(path, params)` + `recordPrint` |
| `styles/tokens.css` | `--color-chart-1..3` (validated with the dataviz palette script against `--color-surface`) |
| `pages/dev/Gallery.tsx` | a `BarChart` example (one and two series, horizontal); the placeholder hint example keeps its key or moves to `reports.empty` |

## Entry points and click counts (§6a; quickstart records them)

| From | Action | Opens | Clicks |
|---|---|---|---|
| Sign-in → home page | — | *Today at a glance* / finance dashboard | **0** (SC-001) |
| Home page | *Today's revenue* tile | Reports → Revenue (Today) | **1** |
| Reports → Revenue | *Patients* tab | Patients (same period) | **1** |
| Reports → Patients | *Appointments* tab | Appointments (same period) | **1** — §1 Owner workflow = **3** (SC-002) |
| Sidebar | *Reports* | Reports, first allowed tab, this month | 1 |
| Any report table | *Download CSV* | the file | **1** |
| Reports header | *Print* | the PDF | **1** |
| Revenue period row (day) | click | that day's cash summary | 1 |
| By doctor row | provider name | the report filtered to that provider | 1 |
| Outstanding row | *Send payment reminder* → *Send* | 023 dialog, pre-filled | **2** |
| Outstanding row | patient name | hub *Billing* tab | 1 |
| No-show row | *Rebook* → pick a slot → *Book* | booking dialog with patient, provider, link | **3** |
| Dashboard *No-shows* tile | click | Reports → Appointments (Today), no-show list | 1 |

## i18n

Namespaces: `reports.*` (page, tabs, periods, grouping, filters, totals, columns, reconciling rows, buckets, sources
incl. `not_recorded`, reminders, no-shows, outstanding, CSV/print, errors), `dashboard.glance.*`,
`dashboard.finance.*`, `dashboard.welcome.*`, `nav.reports`; server `reports.*` errors and `reports.csv.*` column
names. Statuses and methods reuse their existing keys (`appointments.statuses.*`, `payment.method.*`); the
patient referral sources have no client labels yet (only the appointment `appointments.sources.*`), so they are new
`reports.sources.*` keys (six values + `not_recorded`), on the server too for the CSV. Every key in en and ar; Arabic plural
forms for counts.

## Accessibility

Every chart is `role="img"` with a summary `aria-label` and has its table beside it; tiles and rows that navigate are
real buttons/links with visible focus; deltas carry a sign and words, not colour alone; tables keep header cells
(`TableHeaderCell`) for screen readers.
