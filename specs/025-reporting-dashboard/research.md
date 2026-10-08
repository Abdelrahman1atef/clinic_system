# Research: Reporting Dashboard (025)

Decisions R1–R16, checked against the code on `master` at `39b154a` (023 merged; survey 2026-10-08). Code facts that
shaped them:

- `reports:read` already exists in `server/src/config/permissions.ts` (l.110): Owner/Admin `all`, Doctor `summary`,
  Accountant `financial`, others none — every organisation's system roles hold it since 003. **No grant change, no
  data step.** `SCOPE_RANK` (l.165) ranks `summary` and `financial` equal (1), so a user holding both through two
  roles gets whichever grant `permission.service.ts` `effectivePermissions` meets first (non-deterministic for this
  one pair — the only pair with both qualifiers).
- The home page: `client/src/pages/Dashboard.tsx` shows `components/dashboard/ClinicDashboard.tsx` to Appointments Read
  holders (021: `MyCard`, `TodayStats`, `PatientSearchBox`, `WaitingList`, `PreVisitPanel`) and
  `PlaceholderDashboard.tsx` (four `0` `StatCard`s with `dashboard.placeholder_hint`) to everyone else — today only
  the accountant among system roles. `TodayStats` reloads with the waiting list through `reloadKey`
  (`useTodayBoard` `updatedAt`, polled every 30 s — `POLL_INTERVAL_MS`).
- `GET /appointments/today/stats` = `appointment.today.ts` `todayStats(q: TodayQuery, actor: Actor, scope: Scope)`
  (`Scope = 'all' | 'own'` from `appointment.service.ts`), counted from `repo.findForBoard` plus the registered
  `visit_category` card field (`encounter.visit-category.ts`); `booked` = every status but `cancelled`. Not cached.
- 022 money reports (`modules/billing/`): `cashSummary` (Payments Read; `findDayPayments` — payments of the day on
  invoices of the branch, refunds apart), `providerIncome` (Invoices Read; doctors `summary` = their own; billed =
  `findBilled` — invoices in `issued/partially_paid/overdue/paid/refunded` whose `issued_at` falls on the local day,
  attributed through `encounter: { provider_id }` only; collected = `findCollected` — payments − refunds on those
  invoices by `payment_date`), `visitsToInvoice`, `billingStartedAt()` (via `billing.repository.migrationFinishedAt`).
  Insurer receivables per company: `insurer-payment.service.ts` `receivables`.
- Money columns: `invoices.total`, `tax_amount`, `patient_total/insurer_total`, `patient_balance/insurer_balance`
  (stored, §12 rule 15), `issued_at` (timestamp), `due_date` (date), `encounter_id`, `treatment_plan_id`;
  `invoice_items.patient_share/insurer_share/patient_tax/insurer_tax/line_kind/service_id/quantity`;
  `payments.kind` (`payment`/`refund`), `payment_method`, `payment_date` (date), `organization_id` (no `branch_id` —
  the branch is the invoice's); `credit_notes.patient_amount/insurer_amount/patient_tax/insurer_tax/created_at`;
  `insurer_payments.branch_id/amount/payment_date/method`. `treatment_plans.provider_id`. Invoice-level discount:
  `shared/billing-math.ts` `invoiceTotals` — applied to the patient share only, so Σ line shares − (Σ `total` − Σ
  `tax_amount`) is exactly the discount given.
- `patients.registration_date` is a **timestamp** (`@default(now())`), `referral_source` nullable enum (six values),
  `no_show_count`; `appointments.date` (date), `start_time` (`HH:mm`), `status` (7 values), `rescheduled_from` (no
  index), `rebooked_from` (indexed); `encounters.encounter_date` (date), `status`, `provider_id`, `branch_id`
  (`(branch_id, encounter_date)` indexed); `messages.trigger`, `status`, `related_entity_type/id` (indexed).
- Indexes missing for period scans: `payments (organization_id, payment_date)`, `invoices (organization_id,
  issued_at)`, `credit_notes (organization_id, created_at)`, `patients (branch_id, registration_date)`,
  `appointments (rescheduled_from)`.
- Cache: `shared/cache.ts` `remember(key, ttl, loader)` (a cache failure never fails the request) and
  `invalidatePrefix(prefix)` (SCAN). Write paths that already clear caches: `appointment.service.ts` `invalidate
  (branch_id, patient_id)` (every appointment write), `patient.service.ts` `invalidatePatient(id, branch_id?)`
  (patient writes with the branch; encounter writes call it with the branch). Money writes clear nothing today:
  `payment.service.ts` `createPayment` / `refundPayment`, `invoice.service.ts` `issueInvoice` / `cancelInvoice`,
  `invoice.credit.ts` `createCreditNote`, `insurer-payment.service.ts` `createInsurerPayment`.
- CSV: `modules/clinical-exchange/csv.ts` `toCsv(rows)` (BOM, quoting) — module-local; no formula neutralising.
  Files go out through `utils/response.ts` `fileResponse` (`Readable.from(buffer)`), as the clinical exports do.
- Print: `client/src/reports/ReportDocument.tsx` (`ReportDocument`, `ReportSection` — label/value lines only; the
  invoice report draws its own table), `reports/pdf.ts` `renderPdfBlob`, `components/billing/reportHeaders.ts`
  `loadOrganizationHeader` / `printPdf`; `CashSummaryReport` is the precedent of a report with no patient (022:
  "no patient, so no report event"). `POST /report-events` (`clinical-exchange` module): `kind` ∈ `REPORT_KINDS`,
  `patient_id` required, permission per kind (`REPORT_KIND_PERMISSION`), audit `print` (`entity_type
  report_event`).
- Audit: the middleware records only routes in `audit.registry.ts`; `/reports` is not there, so report reads are not
  recorded unless the service calls `auditService.record({ action: 'export' | 'print', … })` itself.
- Client kit: `StatCard` / `StatsGrid` (label, value, icon, hint — no delta), `Tabs` / `TabPanel`,
  `SegmentedControl`, `FilterBar`, `Table` family, `Select`, `Input type=date`, `Popover`. No chart primitive and no
  chart library; colour tokens include `research-1..3` (categorical, from 021 US15). `usePermissions` exposes
  `can`, `canFully` and `user.scopes` (no scope reader). `formatMoney(amount, currency, language)`;
  `utils/svgImage.ts` `downloadBlob`; blob reads as in `api/documents.ts` `fetchFile`.
- Booking a rebooking: `pages/Appointments.tsx` takes router state `BookingRequest { bookPatient, rebookedFrom: { id,
  number }, … }` (021 rule 17). The send dialog: `components/messages/SendMessageDialog.tsx` (`patient`,
  `presetType`, `related`, `contextLabel`). The hub tab address: `components/patients/hub/hubTabs.ts`
  `hubPath(patientId, 'billing')`. Cash summary page reads its day from its own state (`localToday()`), no `?date=`.
- Tests: `tests/rbac/matrix.test.ts` (`ROUTES` with an `allowed(slug)` override for scope-refused roles),
  `tests/architecture/auth-matrix.test.ts` (`CONTRACT`), `layering.test.ts` (five layer files, Prisma only in
  repositories/constants), fixtures copied in `server/tests/fixtures` and `client/src/test/fixtures`; client
  `test/pages/{Dashboard,Dashboard.switch,ClinicDashboard,MyIncome,CashSummary}.test.tsx`, `gallery.test.tsx`
  (every kit primitive shown), `tokens.test.ts` (no raw colours).

## R1 — One read-only `report` module

**Decision**: `server/src/modules/report/` with the five layer files plus `report.constants.ts` and one file per
report family: `report.dashboard.ts`, `report.revenue.ts`, `report.appointments.ts`, `report.patients.ts`,
`report.outstanding.ts` (pure assembly of repository rows into answers), `report.csv.ts` (tables → CSV columns).
`report.service.ts` resolves the scope, validates the period against it, wraps every answer in the cache (R7) and
records exports (R8). `report.repository.ts` holds every query (R2). Imports go one way: `report` → `appointment`
(`appointment.today.ts` `todayStats`, for FR-002), `report` → `billing` (`billing.repository.ts`
`migrationFinishedAt`, R13); nothing imports `report`.
**Alternatives**: extending `billing` — rejected (appointment and patient reports are not billing; the module is
already 400 lines); one file per endpoint as modules — rejected (eight five-file modules for one read-only feature).

## R2 — Aggregate in SQL, by the organisation's local day

**Decision**: the period sums are `GROUP BY` queries in `report.repository.ts` through `prisma.$queryRaw` (tagged
template — every value bound, no string building), one per measure, grouped by the **local day**:
timestamps (`issued_at`, `credit_notes.created_at`, `registration_date`) as
`((col AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::date` (Prisma stores `DateTime` as UTC `timestamp(3)`); dates
(`payment_date`, `appointments.date`, `encounter_date`) as they are. Each returns `(day, sums…)` (at most 366 rows);
`shared/report-periods.ts` rolls days into weeks and months in JavaScript. Lists (no-shows, outstanding) use Prisma
`findMany` with `skip`/`take`, or one SQL `GROUP BY patient` for the outstanding totals and buckets.
Amounts are summed in SQL as `numeric` and returned as strings (`::text`), converted with `toCents` / `fromCents`
(`shared/billing-math.ts`) — no floating point.
**Alternatives**: `findMany` of every row and summing in Node (as `providerIncome`) — rejected for year-long reports
(20 000 invoices + 60 000 lines per request, SC-006); stored daily summary tables — rejected (D16: no stored
aggregates, and every late correction would need a rebuild); `date_trunc('week')` in SQL — rejected (ISO weeks start
on Monday; the clinic's start on Sunday, `shared/time.ts` `startOfWeek`).

## R3 — Provider attribution, once in SQL and once for Prisma, tested together

**Decision**: the rule (MVP v1.20 definitions): `COALESCE(encounter.provider_id, treatment_plan.provider_id)`;
neither → *Not linked to a provider*. SQL form in `report.repository.ts`
(`LEFT JOIN encounters e ON e.id = i.encounter_id LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id`).
Prisma form in a new pure `server/src/shared/attribution.ts`: `attributedTo(provider_id): Prisma.InvoiceWhereInput`
= `{ OR: [{ encounter: { provider_id } }, { encounter_id: null, treatment_plan: { provider_id } }] }` (type-only
Prisma import — allowed by `layering.test.ts`), used by `billing.repository.ts` `findBilled` and `findCollected`
(they now take it instead of `encounter: { provider_id }`), so *My income* counts plan invoices (§12 rule 25 as
amended). One test (`tests/reports/attribution-parity.test.ts`) seeds visit, plan and manual invoices with payments,
refunds and credit notes and asserts every doctor's `by-doctor` row = their `GET /billing/provider-income`.
**Alternatives**: keep 022's encounter-only rule — rejected (plan invoices, the largest dental amounts, would sit in
*Not linked*); attribute insurer allocations to doctors — rejected for now (lump sums; allocation dates differ from
the work; D3).

## R4 — Dashboard = 021's statistics + the §15 extras, one payload

**Decision**: `report.dashboard.ts` calls `todayStats({ date, branch_id }, actor, scope === 'summary' ? 'own' :
'all')` for `waiting`, `in_chair`, `completed` (= `done`), `no_show`, `new_consultations`, `follow_ups`, and adds
from its own repository, over the same branch/day/provider: `cancelled` and `rescheduled` (cancelled split by "named
in another appointment's `rescheduled_from`"), `total` = `booked` + `cancelled` (non-moves), `upcoming_next_hour`
(`status IN (scheduled, confirmed)` and `start_time` in `[now, now + 60)` minutes of `nowInZone(timezone)`; `null`
for another day), `new_today` (registrations of the branch that local day; `summary`: those with an appointment with
the caller that day), and the money: `revenue_today` (R2 sums for one day: payments − refunds on the branch's invoices
+ insurer payments of the branch; `summary`: attributed patient money only), `outstanding`, `overdue`,
`insurers_owe`, `month_to_date` (first of the month → the day). A `financial` caller skips the appointment and
patient parts (`null`), so the accountant never needs Appointments Read.
**Alternatives**: a second, independent count of the appointments — rejected (FR-002: the two cards must never
disagree); extending `GET /appointments/today/stats` with money — rejected (Appointments Read ≠ Reports Read; the
receptionist would see revenue).

## R5 — Scopes resolved once, refused early

**Decision**: the controller maps `resolvedPermission(req).scope` to `ReportScope = 'all' | 'summary' | 'financial'`.
`report.service.ts` `assertAllowed(report, scope)` refuses (403 `errors.forbidden`) `appointments`, `no-shows`,
`patients` for `financial`; `outstanding` and the patients' `acquisition` part for `summary`; and any `provider_id`
other than the caller for `summary` (as `providerIncome`). `summary` forces `provider_id = actor.id`. `SCOPE_RANK`
becomes `{ all: 3, own: 2, financial: 2, summary: 1 }` so `financial` wins over `summary` for the one pair that has
both (FR-028); no other pair carries two qualifiers (checked: `PERMISSION_CATALOGUE` qualifiers), so nothing else
changes. Client: `usePermissions` gains `scopeOf(resource, action)` (reads `user.scopes`) for the tabs and cards.
**Alternatives**: unioning (b) and (c) — rejected (two scopes per request through every query for a combination no
system role has).

## R6 — Periods, grouping and comparison as shared pure rules

**Decision**: `server/src/shared/report-periods.ts`: `defaultGrouping(from, to)`, `validatePeriod(from, to,
group_by)` (→ field error keys), `bucketOf(day, group_by)` (Sunday weeks, calendar months), `buckets(from, to,
group_by)` (every bucket listed, empty ones as zeros), `comparisonPeriod(from, to)` (rule 4 of the amendment:
whole month, month-to-date, year-to-date / whole year, otherwise the equal range before), `rate(part, whole)`
(4 decimals, `null` when `whole` is 0), `ageBucket(dueDate, today)`. Client mirror
`client/src/components/reports/periods.ts` (`presetRange(preset, today)` for *Today / This week / This month / Last
month / This year*, `defaultGrouping`, `comparisonPeriod` for the "vs …" label). Both tested against
`tests/fixtures/report-periods-reference.json` (copied to `client/src/test/fixtures/`), as billing and intake rules
are.
**Alternatives**: computing presets on the server — rejected (the filter bar must show the dates before any request).

## R7 — Caching: dashboard invalidated, reports time-limited

**Decision**: `shared/cache.ts` gains `remember(key, ttl, loader, { fresh })` (`fresh` skips the read and rewrites),
`dashboardPrefix(branchId)` = `rpt:dash:<branchId>:` and `invalidateDashboard(branchId)`. Keys:
`rpt:dash:<branchId>:<date>:<scopeKey>` (TTL 300 s) and `rpt:<orgId>:<report>:<scopeKey>:<canonical query>` (TTL
600 s), `scopeKey` = `all` | `fin` | `own:<userId>`, the canonical query = the validated filters sorted by name
(`fresh`, `format`, `part` left out). `invalidateDashboard` is called from: `appointment.service.ts` `invalidate`,
`patient.service.ts` `invalidatePatient` (when a branch is given — covers patient and encounter writes),
`payment.service.ts` `createPayment` / `refundPayment` (the invoice's branch), `invoice.service.ts` `issueInvoice` /
`cancelInvoice`, `invoice.credit.ts` `createCreditNote`, `insurer-payment.service.ts` `createInsurerPayment` — after
the write is committed. Every answer carries `generated_at` (the time the loader ran).
`upcoming_next_hour` may lag by at most the 5-minute TTL (documented in the card's "as of" time).
**Alternatives**: invalidating report keys too — rejected (the MVP §15 strategy gives reports a TTL only; org-wide
SCANs on every payment); an event bus — rejected (023's `appointment-events` covers only some appointment changes).

## R8 — CSV from the same answer, shared writer, audited

**Decision**: move `toCsv` to `server/src/shared/csv.ts` as `toCsv(rows, columns: { key, label }[])` — BOM, CRLF,
RFC 4180 quoting, numbers written as numbers, text cells starting with `=`, `+`, `-`, `@`, `\t` or `\r` prefixed with
`'` (formula injection) — and point `clinical-exchange` at it (its column order = the row's keys, as today). Every
`/reports` route accepts `format=csv` (+ `part`): the service computes (or reads from cache) the JSON answer,
`report.csv.ts` turns the chosen table into rows with translated headers and labels (`req.t('reports.csv.…')`,
statuses / methods / sources through their existing keys), and the controller streams it with `fileResponse`
(`text/csv; charset=utf-8`, `<report>-<part>-<from>-<to>.csv`). Lists (no-shows, outstanding) export every matching
row up to 10 000 (more → 422 `reports.too_many_rows`). The service records `auditService.record({ action:
'export', entity_type: 'report', entity_id: organization_id, branch_id, description: 'export <report>/<part> csv
<from>..<to> branch <id|all> provider <id|all>' })`.
**Alternatives**: client-side CSV from the JSON — rejected (the download would not be audited and Excel needs the BOM
and the formula guard anyway).

## R9 — Print through the existing pipeline, recorded as a report event

**Decision**: `client/src/reports/ReportDocument.tsx` gains `ReportTable` (columns, rows, a bold totals row; RTL
mirrors the column order), lifted from `InvoiceReport`'s table styles; `client/src/reports/BusinessReport.tsx` builds
one PDF per tab (`buildBusinessReportBlob({ tab, data, filters, organization, rtl, language, t })`: header with
the organisation letterhead, title, period, branch, generated time; the tab's tables). *Print* first records
`POST /report-events` `{ kind: 'business_report', report: <tab>, format: 'pdf', from, to }` — the clinical-exchange
validator makes `patient_id` optional for this kind and requires `report`; `REPORT_KIND_PERMISSION.business_report =
reports:read`, and the service applies R5's tab rule, skips the patient lookup and records `print` with `entity_type
report`, `entity_id` = organisation id. Then `printPdf` opens the PDF (as the cash summary).
**Alternatives**: server-rendered PDF — rejected (the project renders PDFs in the browser, lazily, with Cairo);
not recording prints (022's cash summary precedent) — rejected for reports (the outstanding list names patients and
amounts).

## R10 — One index-only migration

**Decision**: `server/prisma/migrations/<ts>_reporting_indexes/migration.sql` + `@@index` lines in
`schema.prisma`: `payments (organization_id, payment_date)`, `invoices (organization_id, issued_at)`,
`credit_notes (organization_id, created_at)`, `patients (branch_id, registration_date)`, `appointments
(rescheduled_from)`. No table, no enum, no data step.
**Alternatives**: an expression index on the local day — rejected (the time zone is a parameter).

## R11 — Home page: one card, a finance dashboard, no fake zeros

**Decision**: `client/src/components/dashboard/TodayAtAGlance.tsx` (reports:read + appointments:read) replaces
`TodayStats` inside `ClinicDashboard` and reloads on the same `reloadKey`; tiles are buttons/links (FR-006).
`FinanceDashboard.tsx` (reports:read without appointments:read) and `WelcomeDashboard.tsx` (neither; greeting +
quick links from the user's grants) replace `PlaceholderDashboard.tsx` (deleted; the gallery keeps the
`dashboard.placeholder_hint` example or switches to a new key). `Dashboard.tsx` chooses among the three.
**Alternatives**: a KPI row above 021's card — rejected (the same figures twice on one screen, D5).

## R12 — The Reports page

**Decision**: `client/src/pages/Reports.tsx` (`/reports`, lazy, `RequirePermission permission="reports:read"`),
kit `Tabs` with the allowed tabs in Owner order (`components/reports/reportTabs.ts` `tabsFor(scope)`), filters in the
address (`?tab=&period=&from=&to=&group_by=&branch_id=&provider_id=` — `useSearchParams`), one `ReportFilters` bar,
per-tab components `RevenueTab`, `PatientsTab`, `AppointmentsTab`, `OutstandingTab`, shared `ReportTotals` (StatCards
with the delta hint), `GeneratedAt` + *Refresh* (`fresh=true`), `CsvButton` per table and one *Print*. Navigation:
*Reports* after *Dashboard* in `nav.main` (`reports:read`). Drill-downs: dashboard tiles → `/reports?tab=…&period=
today`; a revenue day row → `/billing/cash-summary?date=YYYY-MM-DD` (the cash summary page reads `?date=` — a one-line
change); a doctor row → `?provider_id=`; outstanding row → `hubPath(id, 'billing')`; *Send payment reminder* →
`SendMessageDialog presetType="payment_reminder"`; *Rebook* → `navigate('/appointments', { state: { bookPatient,
rebookedFrom } })`.
**Alternatives**: one page per report — rejected (the Owner workflow is one flow; tabs keep the filters).

## R13 — Reminder effectiveness from 023's messages

**Decision**: settled appointments in the period (R2 filters) left-joined to `messages` with
`related_entity_type = 'appointment'`, `trigger IN ('appointment_reminder_24h', 'appointment_reminder_2h')` and
`status IN ('sent', 'delivered', 'read')` (indexed `(related_entity_type, related_entity_id)`); `reminded` = with at
least one. `available` = the period ends on or after the day the communication migration
(`20261008100000_communication`) was applied (`billing.repository.ts` `migrationFinishedAt`, read once per
process); otherwise the figures are `null` (§21 Reporting #18).
**Alternatives**: counting the confirmation message too — rejected (it is sent at booking, not before the visit).

## R14 — The doctor's own practice

**Decision**: `summary` = provider filter fixed to the caller across every query: appointments `provider_id`,
encounters `provider_id` (seen / new / returning — *new* still decided across the organisation), money by
attribution (R3); `insurers` figures `null`; by-doctor has only the caller's row (no reconciling rows); dashboard
`new_today` = registrations of the day with an appointment with the caller that day; `outstanding` / `overdue` = the
patient balances of invoices attributed to the caller. The doctor's *My income* page stays (022) and equals their
revenue row (SC-003).
**Alternatives**: clinic-wide counts for doctors ("summary" read as "totals only") — rejected (it would show other
providers' work, which (a)/(b) avoid elsewhere — Invoices Read (b) and provider income are own-only).

## R15 — Charts: an HTML bar chart in the kit

**Decision**: `client/src/components/ui/BarChart.tsx` — vertical bars as flex columns (heights as percentages; the
time axis follows the reading direction, so Arabic mirrors without extra code), one or up to three series side by
side, one value axis, a legend for two or more series, values on hover and keyboard focus (`aria-describedby`
tooltip), `role="img"` with an `aria-label` summary; series colours from new tokens `--color-chart-1..3`
(`tokens.css`, aliases of the validated `research-1..3` hues) checked with the dataviz palette validator; the data
table is always rendered next to it (FR-039). Added to `components/ui/index.ts` and the gallery.
**Alternatives**: a chart library (Recharts, Chart.js) — rejected (a runtime dependency and a hex palette for three
bar charts; constitution: dependencies need justification).

## R16 — What is audited

**Decision**: report JSON reads are not recorded (`/reports` stays out of `audit.registry.ts`, like the invoice list
and *Visits to invoice*); every CSV download is an `export` entry and every print a `print` entry (R8, R9).
**Alternatives**: recording every report read — rejected (the dashboard reloads every 30 s; thousands of rows a day
with no value; the exports are where data leaves the system).
