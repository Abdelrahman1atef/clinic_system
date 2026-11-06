---
description: "Task list for 025 reporting dashboard"
---

# Tasks: Reporting Dashboard

**Input**: `specs/025-reporting-dashboard/` — plan.md, spec.md (decisions D1–D17), research.md (R1–R16),
data-model.md, contracts/endpoints.md, contracts/ui.md, quickstart.md. MVP **v1.20** *Reporting Amendment*
(`aefd686`, amended `18faf96`), constitution 1.1.0.

**Tests**: required (constitution IX); write each story's tests first and see them fail.

**Constraints**: one server Jest run at a time (`--runInBand`; the machine is short of memory — never run two full
suites at once, never server and client suites together); every string in en/ar (server and client) in the same
commit; kit components and tokens only (`tokens.test.ts`); every new route added to `CONTRACT`
(`server/tests/architecture/auth-matrix.test.ts`) and `ROUTES` (`server/tests/rbac/matrix.test.ts`, with the
`allowed(slug)` override from contracts/endpoints.md *Auth matrix*) in the task that creates it; Prisma only in
`*.repository.ts` (aggregates through `prisma.$queryRaw` **tagged templates** only — never `$queryRawUnsafe`, never
string-built SQL); every module has the five layer files; `.withMessage()` with translation keys; tests creating
patients send `gender` and `date_of_birth`; dates in tests are built from the organisation's today
(`nowInZone(timezone)`) or a fixed clock through `reportClock` (T008) — never the machine's local date; money compared
as 2-decimal strings. The migration comes after the latest one on `master` (`20261008110000_message_send_params`, or
024's if it merged first).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Baseline on `025-reporting-dashboard`: server suite (`cd server; npm test -- --runInBand`), lint, build;
  then client suite, lint, build — all green on the current code; record the counts in the scratchpad (023 merge
  baseline: server 166+ suites, client 202+ files).

---

## Phase 2: Foundational (blocks every story)

- [X] T002 Migration `server/prisma/migrations/<ts>_reporting_indexes/migration.sql` via `cd server; npm run
  prisma:migrate -- --name reporting_indexes` (never `db push`) with exactly the five indexes of data-model.md:
  `payments_organization_id_payment_date_idx (organization_id, payment_date)`,
  `invoices_organization_id_issued_at_idx (organization_id, issued_at)`,
  `credit_notes_organization_id_created_at_idx (organization_id, created_at)`,
  `patients_branch_id_registration_date_idx (branch_id, registration_date)`,
  `appointments_rescheduled_from_idx (rescheduled_from)`; matching `@@index([...])` lines in
  `server/prisma/schema.prisma` on `Payment`, `Invoice`, `CreditNote`, `Patient`, `Appointment`. No table, enum,
  column or data step. `tests/architecture/migrations.test.ts` stays green.
- [X] T003 [P] `server/src/shared/report-periods.ts` (R6, data-model *Pure rules*): `defaultGrouping(from, to)` (≤ 31
  days `day`, ≤ 92 `week`, else `month`), `validatePeriod(from, to, group_by?)` → `{ field, key }[]`
  (`reports.invalid_range` on `to` when from > to; `reports.range_too_long` on `to` over 366 days;
  `reports.day_grouping_too_long` on `group_by` when `day` over 92 days), `bucketOf(day, group_by)` (Sunday weeks via
  `shared/time.ts` `startOfWeek`, calendar months), `buckets(from, to, group_by)` (every bucket, clipped `from`/`to`),
  `comparisonPeriod(from, to)` (whole month → previous whole month; month-to-date → previous month day 1 … min(day,
  its length); from 1 Jan in the same year → same dates a year earlier, 29 Feb → 28 Feb; else the equally long range
  ending the day before `from`), `rate(part, whole)` (`null` when whole = 0, else 4 decimals), `ageBucket(due,
  today)` (`not_due` ≤ 0, `d1_30`, `d31_60`, `d61_90`, `over_90`), `isSettled(date, status, today)`; fixture
  `server/tests/fixtures/report-periods-reference.json` (cases incl. 29 Feb, month ends, a year crossing, the 92/366
  limits) + `server/tests/reports/periods.test.ts`; client mirror `client/src/components/reports/periods.ts` (same
  functions + `presetRange(preset, today)` for `today`/`this_week`/`this_month`/`last_month`/`this_year` and
  `periodLabel(from, to, language)`), fixture copy `client/src/test/fixtures/report-periods-reference.json`,
  `client/src/test/components/reports/periods.test.ts` (parity + presets).
- [X] T004 [P] `server/src/shared/csv.ts` (R8): move `toCsv` from `server/src/modules/clinical-exchange/csv.ts`
  (delete it) to `toCsv(rows, columns?: { key: string; label: string }[])` — UTF-8 BOM, CRLF, RFC 4180 quoting, numbers
  as written, `null`/`undefined` empty, arrays joined with `;`, **text** cells starting with `=`, `+`, `-`, `@`,
  `\t` or `\r` prefixed with `'` (numbers untouched); without `columns` the first row's keys (today's behaviour); point
  `clinical-exchange.service.ts` at it; `server/tests/reports/csv.test.ts` (BOM, quoting, formula guard, negative
  numbers kept, Arabic text round-trip, column order); `server/tests/exchange/*` stay green.
- [X] T005 [P] `server/src/shared/attribution.ts` (R3): `attributedTo(provider_id): Prisma.InvoiceWhereInput` =
  `{ OR: [{ encounter: { provider_id } }, { encounter_id: null, treatment_plan: { provider_id } }] }` and
  `notLinked: Prisma.InvoiceWhereInput` = `{ encounter_id: null, treatment_plan_id: null }` (type-only Prisma import;
  `tests/architecture/layering.test.ts` green); the SQL twin is written in T020 and pinned by T018.
- [X] T006 [P] `server/src/shared/cache.ts` (R7): `remember(key, ttl, loader, opts?: { fresh?: boolean })` (`fresh`
  skips the read, still writes), `dashboardPrefix(branchId)` = `rpt:dash:<branchId>:`, `invalidateDashboard(branchId)`
  (never throws); `server/tests/reports/cache.test.ts`: hit, `fresh` recompute, prefix invalidation of one branch only,
  a Redis failure (disconnected client stub) falls through to the loader (FR-034).
- [X] T007 [P] `server/src/config/permissions.ts` `SCOPE_RANK` = `{ all: 3, own: 2, financial: 2, summary: 1 }` (R5,
  FR-028); `server/tests/rbac/scope-rank.test.ts`: a user holding the Doctor and Accountant roles resolves
  `reports:read` to `financial` (`permission.service.ts` `effectivePermissions`), and every other pair of every system
  role resolves exactly as before (snapshot of `DEFAULT_ROLE_GRANTS` merged scopes); `tests/rbac/*` green.
- [X] T008 Module skeleton `server/src/modules/report/` (R1, R5, R7): `report.constants.ts` (every constant of
  data-model *Constants*, plus `reportClock = { now: () => new Date() }` overridable by tests), `report.validator.ts`
  (query chains: `from`/`to` `YYYY-MM-DD` (`validation.invalid_date`), `group_by` ∈ day/week/month, `branch_id` /
  `provider_id` UUID, `fresh` boolean, `format` = `csv`, `part` per route from `CSV_PARTS`, `group` ∈ service/category,
  `min_balance` money ≥ 0, `date`, `pagination()`), `report.controller.ts` (`actorOf`, `scopeOf` → `'all' | 'summary'
  | 'financial'` from `resolvedPermission(req).scope`, JSON via `successResponse`, CSV via `fileResponse` with
  `Readable.from(buffer)`), `report.service.ts` (`resolveFilters` — defaults from the organisation's today and time
  zone, `validatePeriod` → 422 field errors; `assertAllowed(report, scope, query)` — 403 `errors.forbidden` per
  contracts *Scope refusals*, `summary` forces `provider_id = actor.id` and refuses another; branch/provider existence
  in the organisation → 404; `cached(report, scope, actor, filters, loader, fresh)` with keys
  `rpt:<orgId>:<report>:<all|fin|own:<userId>>:<canonical filters>` TTL 600 s and `generated_at`;
  `recordExport(...)` → `auditService.record({ action: 'export', entity_type: 'report', entity_id: organization_id,
  branch_id, description: 'export <report>/<part> csv <from>..<to> branch <id|all> provider <id|all>' })`),
  `report.repository.ts` (organisation `timezone` + `currency`, branch and provider look-ups), `report.routes.ts`
  (router with `authenticate`; routes added by each story with `requirePermission('reports', 'read')`, the route's
  validator and `validateRequestWith(422)`); mounted in `server/src/app.ts` as `app.use('/api/v1/reports',
  reportRoutes)` after the billing routes. (The shared filter behaviour is tested with the first period route, T017.)
- [X] T009 [P] Server locales `server/src/config/locales/{en,ar}/translation.json`: `reports.invalid_range`,
  `reports.range_too_long`, `reports.day_grouping_too_long`, `reports.too_many_rows`, `reports.sources.*` (walk_in,
  social_media, referral, insurance, advertising, other, not_recorded), `reports.buckets.*`, `reports.rows.*`
  (not_linked, insurers, invoice_discounts, vat, credit_notes, net_billed, total), `reports.csv.*` column names for
  every table of contracts/endpoints.md; `server/tests/locales` parity green.
- [X] T010 [P] Kit primitive `client/src/components/ui/BarChart.tsx` (R15, contracts/ui.md *BarChart*): props `{ data:
  { key, label, values: number[] }[], series: { name, token: 'chart-1' | 'chart-2' | 'chart-3' }[], format(value):
  string, orientation?: 'vertical' | 'horizontal', ariaLabel }`; flex bars with percentage sizes, one value axis, 2 px
  gap, rounded data end, legend only for 2+ series, tooltip with every series value on hover and keyboard focus
  (`role="tooltip"`), `role="img"` + `aria-label`, empty → *No data for this period*, order follows the document
  direction; tokens `--color-chart-1..3` in `client/src/styles/tokens.css` (aliases of `research-1..3`), checked with
  the dataviz validator (`node <dataviz skill>/scripts/validate_palette.js "<hex,hex,hex>" --mode light` against
  `--color-surface` when the skill is available; otherwise check each pair's contrast and colour-blind separation by
  hand against WCAG 3:1 for graphics and keep the legend + table as the secondary encoding; result noted in the
  scratchpad); export from `components/ui/index.ts`; gallery example in
  `client/src/pages/dev/Gallery.tsx` (one series, two series, horizontal); `client/src/test/ui/BarChart.test.tsx`;
  `gallery.test.tsx` and `tokens.test.ts` green.
- [X] T011 [P] Client plumbing: `client/src/api/reports.ts` (types `ReportMeta`, `DashboardAnswer`, `MoneyFigures`,
  `RevenueAnswer`, `ByDoctorAnswer`, `ByServiceAnswer`, `AppointmentsAnswer`, `NoShowsAnswer`, `PatientsAnswer`,
  `OutstandingAnswer` exactly as contracts/endpoints.md; helpers `dashboard`, `revenue`, `revenueByDoctor`,
  `revenueByService`, `appointments`, `noShows`, `patients`, `outstanding` with a `fresh` flag; `downloadCsv(path,
  params)` (blob, as `api/documents.ts` `fetchFile`)); `client/src/hooks/usePermissions.ts` `scopeOf(resource,
  action)` from `user.scopes`; `client/src/components/reports/{format.ts (formatPercent, formatDelta — percentage
  points for rates), reportTabs.ts (tabsFor(scope), isTabAllowed), useReport.ts (loading/error/data/refresh(fresh),
  stale-response guard), GeneratedAt.tsx, ReportTotals.tsx (StatCards + delta hint with sign and words),
  ReportFilters.tsx (period SegmentedControl, custom dates `dir="ltr"`, grouping with *Day* disabled over 92 days,
  branch Select only with > 1 branch, provider Select for `all`/`financial`, `useFieldErrors`), CsvButton.tsx}`;
  tests `client/src/test/components/reports/{format,reportTabs,useReport,ReportFilters,ReportTotals,CsvButton}.test.ts(x)`.
- [X] T012 Client page shell `client/src/pages/Reports.tsx` (R12, FR-027, FR-031, FR-040): `PageHeader` + `GeneratedAt`,
  kit `Tabs` from `tabsFor(scopeOf('reports','read'))` in the order Revenue, Patients, Appointments, Outstanding,
  filters in the address (`tab`, `period`, `from`, `to`, `group_by`, `branch_id`, `provider_id` via
  `useSearchParams`, history replaced), unknown/disallowed tab → first allowed, tab bodies filled by the stories;
  `client/src/App.tsx` lazy route `reports` behind `RequirePermission permission="reports:read"`;
  `client/src/layout/navigation.ts` item `{ to: '/reports', labelKey: 'nav.reports', icon: ChartColumn, permissions:
  ['reports:read'] }` right after *Dashboard*; client locales `nav.reports`, `reports.page.*`, `reports.tabs.*`,
  `reports.periods.*`, `reports.grouping.*`, `reports.filters.*`, `reports.empty` (en + ar); tests
  `client/src/test/pages/Reports.test.tsx` (tabs per scope, disallowed tab, address round-trip) and the navigation
  test (item visible for Owner/Admin/Doctor/Accountant, hidden for Receptionist/Assistant).

**Checkpoint**: foundation ready — the stories can start (US1 and US2 in parallel; server parts one at a time).

---

## Phase 3: User Story 1 — The owner's day at a glance (P1) 🎯 MVP

**Goal**: §15 daily figures on the home page, equal to the waiting list and the cash summary. **Independent test**:
spec US1 *Independent Test*.

- [X] T013 [P] [US1] `server/tests/reports/dashboard.test.ts`: US1 scenarios 1–4 with the exact numbers (11 total, 2
  upcoming via `reportClock`, 2 waiting, 1 in chair, 3 completed, 1 cancelled, 1 no-show, 1 rescheduled; 2 new
  patients; revenue 1 700 with 1 000 from insurers; outstanding 650; credit due not netted); FR-002/SC-003 identities
  (waiting/in chair/completed = `GET /appointments/today/stats` and the `GET /appointments/today` groups; no-show +
  cancelled + rescheduled = the *No-show / Cancelled* group; `new_consultations`/`follow_ups` = 021's; patient
  revenue = `GET /billing/cash-summary` `net` for the branch and day); another `date` → `upcoming_next_hour` null; an
  empty or holiday day → zeros (§21 Reporting #1); `branch_id` of another branch; `month_to_date`; cache: second read
  served from Redis (same `generated_at`), `fresh=true` recomputes, and the next read after a check-in, a payment, a
  refund, an invoice issue, a cancel, a credit note, an insurer payment and a patient registration shows the change
  (SC-005, FR-032).
- [X] T014 [US1] Dashboard server (rule 1, R4): `report.repository.ts` queries (non-move cancelled and rescheduled
  counts, upcoming next hour from `start_time`, registrations by local day of `registration_date` via `AT TIME ZONE`,
  the day's patient payments − refunds on the branch's invoices, insurer payments of the branch, patient outstanding
  and overdue, insurers owe, month-to-date net billed and collected); `server/src/modules/report/report.dashboard.ts`
  (assembles with `appointment.today.ts` `todayStats(q, actor, scope === 'summary' ? 'own' : 'all')`; `financial` →
  `appointments`/`patients` `null`; `summary` → own figures per R14, insurer figures `null`);
  `report.service.ts` `getDashboard` cached under `rpt:dash:<branch>:<date>:<scopeKey>` 300 s;
  route `GET /reports/dashboard` (+ `CONTRACT`, `ROUTES` allowed owner/admin/doctor/accountant).
- [X] T015 [US1] `invalidateDashboard(branch_id)` after each committed write (R7): `server/src/modules/appointment/
  appointment.service.ts` `invalidate`, `server/src/modules/patient/patient.service.ts` `invalidatePatient` (when a
  branch is given), `server/src/modules/payment/payment.service.ts` `createPayment` / `refundPayment` (the invoice's
  branch), `server/src/modules/invoice/invoice.service.ts` `issueInvoice` / `cancelInvoice`,
  `server/src/modules/invoice/invoice.credit.ts` `createCreditNote`,
  `server/src/modules/insurer-payment/insurer-payment.service.ts` `createInsurerPayment`; T013's invalidation cases
  pass; existing appointment, patient and billing suites stay green.
- [X] T016 [P] [US1] Client `client/src/components/dashboard/TodayAtAGlance.tsx` (contracts/ui.md, FR-003, FR-006,
  FR-007): tiles per contracts with their link targets, *My day at a glance* title for `summary`, money row
  (*of which … from insurance companies*, *… overdue*, *Insurers owe* hidden for `summary`), *As of* + *Refresh*
  (`fresh`), reload on `reloadKey`, failed reload keeps the figures with a warning; `ClinicDashboard.tsx` renders it
  instead of `TodayStats` when `can('reports','read')`; locales `dashboard.glance.*` (en + ar, plural forms);
  tests `client/src/test/components/dashboard/TodayAtAGlance.test.tsx` and `client/src/test/pages/ClinicDashboard.test.tsx`
  (Owner sees the glance card and no `TodayStats`; Receptionist sees `TodayStats` unchanged; each tile's link).

**Checkpoint**: the owner's home page answers "how is today going" (MVP).

---

## Phase 4: User Story 2 — Revenue (P1)

**Goal**: billed vs collected per period, by doctor, by service, by method — reconciling to the cent.
**Independent test**: spec US2 *Independent Test*.

- [X] T017 [P] [US2] `server/tests/reports/revenue.test.ts`: US2 scenarios 1–3 and 6 (billed by issue day with a
  later-cancelled invoice left out — §21 Reporting #4; credit note and refund in a later period reduce that period —
  #5; zero-total invoice adds 0; an invoice issued at 00:30 local time lands on that local day — #11; insurer payment
  partly allocated counted whole — #6; VAT; collection ratio and `null` with no net billed; comparison period for
  month-to-date, a whole month and a custom range; every bucket listed for day/week/month; `branch_id`; `provider_id`
  drops insurer figures; a future period → money zeros and a `null` ratio); report cache keyed per scope and filters (FR-033: same filters → cached `generated_at`, other
  filters → new answer, `fresh` → recompute); plus `server/tests/reports/filters.test.ts` on `/reports/revenue` (FR-029:
  defaults = 1st of the month → today in the organisation's time zone, 422 `to` for from > to and over 366 days, 422
  `group_by` for day over 92 days — §21 Reporting #12, 422 for a malformed date, 404 for a branch or provider of
  another organisation).
- [X] T018 [P] [US2] `server/tests/reports/revenue-by-doctor.test.ts` + `server/tests/reports/attribution-parity.test.ts`:
  US2 scenario 4 — Dr A (visit invoices), Dr B (a plan invoice of Dr B's plan — §21 Reporting #7), a manual invoice →
  *Not linked*, insurer payments → *Insurance companies*; rows + reconciling rows = rule 5 totals to the cent
  (SC-003); `visits` = completed encounters; `per_visit`; every active provider listed with zeros, an inactive one
  only with figures; a visit whose provider was changed while open counts for its current provider (spec Edge Cases);
  parity: each doctor's `billed` and `collected_patients` = `GET /billing/provider-income` `billed`
  / `collected` for the same period (with refunds and credit notes present).
- [X] T019 [P] [US2] `server/tests/reports/revenue-by-service.test.ts`: US2 scenario 5 — per service (current
  bilingual name) and per category (uncategorised as `null`), consultation lines by visit category, description lines,
  quantity and `share`; with a discount coverage, an insurance coverage, an invoice-level discount and a credit note:
  `subtotal + invoice_discounts + vat + credit_notes = net_billed` exactly (signed per contracts).
- [X] T020 [US2] Revenue server (rules 5–7, R2, R3): `report.repository.ts` `$queryRaw` aggregates by local day —
  billed and VAT (`issued_at`), credit notes (`created_at`), patient payments/refunds (`payment_date`), insurer
  payments (`payment_date`), by method, by attributed provider (`COALESCE(e.provider_id, tp.provider_id)` via
  `LEFT JOIN encounters` / `LEFT JOIN treatment_plans`), completed encounters per provider, invoice lines by
  service/category/visit category/description; `server/src/modules/report/report.revenue.ts` (rows into
  `buckets`, totals, `previous` from `comparisonPeriod`, reconciling rows, ratio via `rate`; money via
  `toCents`/`fromCents`); service + routes `GET /reports/revenue`, `GET /reports/revenue/by-doctor`,
  `GET /reports/revenue/by-service` (+ `CONTRACT`, `ROUTES` allowed owner/admin/doctor/accountant).
- [X] T021 [US2] `server/src/modules/billing/billing.repository.ts` `findBilled` / `findCollected` take
  `attributedTo(provider_id)` (§12 rule 25 as amended, FR-012) instead of `encounter: { provider_id }`;
  `server/tests/billing/provider-income.test.ts` += a plan invoice of the provider's plan counted in `billed`,
  `collected` and `by_service`; a plan invoice of another provider's plan left out; T018 parity passes.
- [X] T022 [P] [US2] Client `client/src/components/reports/RevenueTab.tsx` (contracts/ui.md, FR-008–FR-015): totals with
  deltas, `BarChart` (*Net billed*, *Collected*) + period table (day rows link to `/billing/cash-summary?date=` for
  `payments:read`, carrying `branch_id` when the report is filtered to a branch), *By doctor* (provider name filters the page; *Not linked* / *Insurance companies* rows; `summary`:
  own row + *Open My income*), *By service* (`SegmentedControl` Services / Categories, reconciling rows), *By payment
  method*; sections load on first view; `client/src/pages/CashSummary.tsx` initial date from a valid `?date=` and
  branch from a valid `?branch_id=`;
  locales `reports.revenue.*`; tests `client/src/test/components/reports/RevenueTab.test.tsx`,
  `client/src/test/pages/CashSummary.test.tsx` (`?date=`, `?branch_id=`).

**Checkpoint**: Owner workflow step 2 complete; the accountant's revenue reports work.

---

## Phase 5: User Story 3 — Who owes the clinic money (P2)

**Goal**: patients owing, aged, with actions. **Independent test**: spec US3 *Independent Test*.

- [X] T023 [P] [US3] `server/tests/reports/outstanding.test.ts`: US3 scenarios 1–4 (order 1 200 / 300 / 80; buckets by
  `due_date` vs today via `reportClock` — 95 days → `over_90`, due in 5 days → `not_due`; totals per bucket over the
  whole filtered list; `min_balance` 100 → `below_minimum`; insurer-only patient not listed — §21 Reporting #9, in
  `insurers_owe`; debt + credit due on two invoices → listed with the debt and `credit_due` — #8; `credit_due`
  totals); `last_payment_date`; paging and ordering ties; `branch_id`.
- [X] T024 [US3] Outstanding server (rule 11): `report.repository.ts` per-patient `GROUP BY` (positive
  `patient_balance` of `issued`/`partially_paid`/`overdue` invoices into the five buckets, count, oldest `due_date`,
  credit due from billed invoices' negative balances, latest payment date) + totals + `insurers_owe`;
  `server/src/modules/report/report.outstanding.ts`; route `GET /reports/outstanding` (+ `CONTRACT`, `ROUTES` allowed
  owner/admin/accountant).
- [X] T025 [P] [US3] Client `client/src/components/reports/OutstandingTab.tsx` (FR-016–FR-018): minimum amount input
  (debounced 400 ms) + branch, totals (Outstanding, Over 90 days, Credits due to patients, Insurers owe → `/billing/receivables`),
  ageing `BarChart` + table (patient → `hubPath(id, 'billing')`, phone `dir="ltr"`, buckets, oldest due, last payment,
  *Send payment reminder* for `messages:send` → `SendMessageDialog presetType="payment_reminder"`), `Pagination`,
  *N patients below the minimum*; locales `reports.outstanding.*`; test
  `client/src/test/components/reports/OutstandingTab.test.tsx` (order, buckets, the dialog opens pre-filled, hub link).

---

## Phase 6: User Story 4 — Appointments and no-shows (P2)

**Goal**: statuses, rates over settled appointments, by doctor, reminders, no-show list with *Rebook*.
**Independent test**: spec US4 *Independent Test*.

- [X] T026 [P] [US4] `server/tests/reports/appointments.test.ts`: US4 scenarios 1–4 (5 reschedule moves counted only as
  `rescheduled` — §21 Reporting #2; settled per `isSettled` with `reportClock`; `not_closed` — #3; rates 10 % / 15 %;
  `null` rates with nothing settled — #1, and for a future period (bookings only); by provider; trend buckets; comparison); reminders: reminded = a 24 h / 2 h
  reminder message related to the appointment in `sent`/`delivered`/`read` (a `failed` or `skipped` one does not
  count; the confirmation does not count), rates with and without; a period ending before the communication
  migration's `finished_at` → `available: false`, `null` figures — #18.
- [X] T027 [P] [US4] `server/tests/reports/no-shows.test.ts`: US4 scenarios 5–6 (`rebooked_by` from `rebooked_from`
  with its date and status; newest first; paging; `repeat_patients` with a no-show in the period and `no_show_count`
  ≥ 3, at most 50, highest first; `provider_id`).
- [X] T028 [US4] Appointments server (rules 8–9, R13): `report.repository.ts` status counts excluding reschedule
  moves (`EXISTS (SELECT 1 FROM appointments n WHERE n.rescheduled_from = a.id)`), settled / not closed, by
  provider, trend, reminder join on `messages (related_entity_type, related_entity_id)`; no-show list with the
  rebooking (`appointments.rebooked_from`) and repeat patients; reminder availability from
  `billing.repository.ts` `migrationFinishedAt('20261008100000_communication')` (read once per process);
  `server/src/modules/report/report.appointments.ts`; routes `GET /reports/appointments`, `GET /reports/no-shows`
  (+ `CONTRACT`, `ROUTES` allowed owner/admin/doctor).
- [X] T029 [P] [US4] Client `client/src/components/reports/AppointmentsTab.tsx` (FR-019–FR-022): totals (Appointments,
  No-show rate, Cancellation rate, Rescheduled with *N not closed*), trend `BarChart` (*Completed*, *Cancelled*,
  *No-shows*), *By status*, *By doctor* (`all`), *Reminders* card (or *Reminder figures start on <date>*),
  *No-shows* table with `Pagination` (patient → `hubPath`, phone, no-shows `Badge` warning ≥ 3, rebooked date + status
  or *Rebook* for `appointments:create` → `navigate('/appointments', { state: { bookPatient, rebookedFrom: { id,
  number } } })`, *Message* for `messages:send`), *Repeated no-shows*; locales `reports.appointments.*`; test
  `client/src/test/components/reports/AppointmentsTab.test.tsx` (rates as percentages, *Rebook* navigates with the
  state, reminders unavailable text).

---

## Phase 7: User Story 5 — Patients (P2)

**Goal**: new vs returning and acquisition. **Independent test**: spec US5 *Independent Test*.

- [X] T030 [P] [US5] `server/tests/reports/patients.test.ts`: US5 scenarios 1–4 (seen/new/returning with a first visit
  before the period and one registered last year first seen now; first completed encounter decided across the
  organisation and every branch — §21 Reporting #10; a cancelled encounter is not a visit; registrations by local day
  of `registration_date` (a patient registered and made inactive the same day still counts — spec Edge Cases); acquisition — six sources + `not_recorded` with zeros, share, converted; trend counts
  distinct patients per bucket while totals count each once; comparison; `branch_id`).
- [X] T031 [US5] Patients server (rule 10): `report.repository.ts` seen (distinct patients with completed encounters
  by `encounter_date`), first completed encounter per patient (`MIN(encounter_date)` over the organisation), per-bucket
  distinct counts, registrations by source with conversion; `server/src/modules/report/report.patients.ts`; route
  `GET /reports/patients` (+ `CONTRACT`, `ROUTES` allowed owner/admin/doctor).
- [X] T032 [P] [US5] Client `client/src/components/reports/PatientsTab.tsx` (FR-023–FR-024): totals (Seen, New,
  Returning, Registrations with converted), `BarChart` (*New*, *Returning*) + trend table, *Where patients come from*
  (`all` only: table + horizontal `BarChart`); locales `reports.patients.*`, `reports.sources.*`; test
  `client/src/test/components/reports/PatientsTab.test.tsx`.

---

## Phase 8: User Story 6 — Reports shaped by role (P2)

**Goal**: doctor = own practice, accountant = money, others none. **Independent test**: spec US6 *Independent Test*.

- [X] T033 [P] [US6] `server/tests/reports/scopes.test.ts` (FR-025–FR-028, SC-004, §21 Reporting #13–#15): for each of
  the six system roles × the eight routes the expected 200/403 of contracts *Auth matrix*; Doctor — dashboard own
  (own appointments, new patients among them, own revenue, outstanding on own invoices, insurer figures `null`),
  revenue / by-doctor (own row only, no reconciling rows) / by-service own, appointments and no-shows own, patients own
  with `acquisition` `null`, `part=acquisition` 403, `provider_id` of another doctor 403 on every route, outstanding
  403; Accountant — dashboard `appointments`/`patients` `null` with money present, revenue* and outstanding 200,
  appointments / no-shows / patients 403; a custom role with Reports Read `financial` behaves as the Accountant; a
  user with Doctor + Accountant roles is `financial`; CSV requests follow the same scope.
- [X] T034 [P] [US6] Client home pages (FR-004, FR-005, R11): `client/src/components/dashboard/FinanceDashboard.tsx`
  (Today's revenue, month-to-date net billed and collected with the ratio, outstanding with overdue, insurers owe —
  each a link; quick links *Reports*, *Cash summary* (`payments:read`), *Invoices* / *Receivables* (`invoices:read`)),
  `client/src/components/dashboard/WelcomeDashboard.tsx` (greeting + the user's quick links, *New patient* for
  `patients:create`), `client/src/pages/Dashboard.tsx` choosing Clinic / Finance / Welcome; delete
  `client/src/components/dashboard/PlaceholderDashboard.tsx` (the gallery's `dashboard.placeholder_hint` example
  switches to `reports.empty`; the unused key removed from both locales); locales `dashboard.finance.*`,
  `dashboard.welcome.*`; tests `client/src/test/components/dashboard/FinanceDashboard.test.tsx`,
  `client/src/test/pages/Dashboard.test.tsx`, `client/src/test/pages/Dashboard.switch.test.tsx` (Accountant → finance,
  custom role without grants → welcome without figures, Owner → clinic dashboard).
- [X] T035 [US6] Client role views (FR-027, D4): `Reports.tsx` tabs by scope verified end to end, provider `Select`
  never shown for `summary`, `TodayAtAGlance` outstanding tile → `/billing/income` for `summary`, *Insurers owe*
  hidden, acquisition hidden, *Open My income* link on the doctor's revenue; test
  `client/src/test/pages/Reports.scopes.test.tsx` (Doctor: Revenue, Patients, Appointments; Accountant: Revenue,
  Outstanding; `?tab=appointments` as Accountant opens Revenue).

---

## Phase 9: User Story 7 — Download and print (P3)

**Goal**: CSV per table and a bilingual PDF per tab, both audited. **Independent test**: spec US7 *Independent Test*.

- [X] T036 [P] [US7] `server/tests/reports/csv-export.test.ts` (FR-035, FR-037, SC-007): every route × `part` returns
  `text/csv` with the BOM, the column names of contracts/endpoints.md in English and (with `Accept-Language: ar`) in
  Arabic, translated statuses / methods / sources, totals rows, amounts as plain 2-decimal numbers, dates
  `YYYY-MM-DD`, a patient name starting with `=` neutralised (§21 Reporting #17), the same scope as the JSON (Doctor's
  CSV own), lists over 10 000 rows → 422 `reports.too_many_rows`, one `export` audit entry per download with the
  description of R8, and **no** audit entry for the same report read as JSON (FR-037, R16); `server/tests/exchange/report-events.test.ts` += `business_report`: 204 + one `print` entry
  (`entity_type report`, `entity_id` = organisation id), `patient_id` optional only for this kind, `report` required
  (422), Accountant printing `appointments` → 403, Assistant → 403.
- [X] T037 [US7] Server CSV and print (R8, R9): `server/src/modules/report/report.csv.ts` (columns per contracts for
  every route/part, labels by `req.t`, totals and reconciling rows), controller CSV path for all eight routes
  (`format=csv`, file name `<report>-<part>-<from>-<to>.csv`, export audit); `server/src/modules/clinical-exchange/
  clinical-exchange.constants.ts` (`REPORT_KINDS` += `business_report`, `REPORT_KIND_PERMISSION.business_report =
  { resource: 'reports', action: 'read' }`, `PRINTABLE_TABS`), `clinical-exchange.validator.ts` (`patient_id`
  required unless `kind = business_report`; `report` ∈ revenue/patients/appointments/outstanding required for it;
  optional `from`/`to` dates), `clinical-exchange.service.ts` `recordReportEvent` (tab rule of R5 for the caller's
  reports scope, no patient lookup, `print` entry `entity_type: 'report'`, description `print <report> report (pdf)
  <from>..<to>`); server locales `reports.csv.*` complete.
- [X] T038 [P] [US7] Client print and download (FR-036): `ReportTable` in `client/src/reports/ReportDocument.tsx`
  (columns, rows, bold totals, RTL reverses the column order; `InvoiceReport` table styles reused),
  `client/src/reports/BusinessReport.tsx` (`buildBusinessReportBlob({ tab, data, filters, organization, rtl, language,
  t })`: letterhead, title, period, branch / *All branches*, provider when filtered, generated time, the tab's totals
  and tables, no charts), `client/src/components/reports/PrintReportButton.tsx` (records `POST /report-events`
  `business_report` then `printPdf` with `loadOrganizationHeader`), `client/src/api/report-events.ts` (`ReportKind` +=
  `business_report`, optional `patient_id`, `report`, `from`, `to`), a `CsvButton` on every table of the four tabs;
  tests `client/src/test/reports/BusinessReport.test.tsx` (sections per tab, RTL column order),
  `client/src/test/components/reports/PrintReportButton.test.tsx` (event recorded before printing; a failed event
  still prints, as `ReportMenu`).

---

## Phase 10: Polish & cross-cutting

- [X] T039 §21 Reporting coverage map `server/tests/reports/README.md`: every case #1–#18 → its named test; the six
  SC-003 identities → their tests (SC-008).
- [X] T040 Demo and volume data `server/scripts/seed-report-demo.ts` + `server/package.json` script
  `"seed:report-demo": "tsx scripts/seed-report-demo.ts"` (refuses to run unless `NODE_ENV` is `development` [amended 2026-11-06, DOC-02: it refuses `APP_ENV=production`, any database not on this machine and any `*_test` database - `server/scripts/seed-report-demo.ts:484-488`; it does not read `NODE_ENV`]; a month
  for the walk — two doctors, every appointment status, a reschedule, a rebooked no-show, reminders, visit / plan /
  manual invoices, payments by every method, a refund, a credit note, insurer payments, balances in every bucket;
  `--volume year` → a throw-away organisation with 25 000 appointments / 20 000 invoices and one day of 150
  appointments); time SC-006 (year revenue, appointments and patients reports, `fresh=true` ≤ 5 s, cached ≤ 1 s) and
  SC-001 (the home page with *Today at a glance* on the 150-appointment day, first figures ≤ 2 s) and check `EXPLAIN`
  uses the T002 indexes;
  numbers in the scratchpad and `docs/status-report.md`.
- [X] T041 Full server suite (`npm test -- --runInBand`), lint, build; then the full client suite, lint, build — one
  run at a time; fix everything (incl. `layering`, `envelope`, `auth-matrix`, `matrix`, `locales`, `tokens`,
  `gallery`, `design-system`, `architecture` tests).
- [X] T042 Quickstart walk in the browser — Brave through the Chrome extension — EN and AR per quickstart.md steps
  1–15 with the demo data (Owner, Doctor, Accountant, Receptionist, Assistant); count the clicks against
  contracts/ui.md; fix what the walk finds (a component that is built but not reachable is a bug — rules §6a);
  screenshots of the glance card, each tab and a PDF in the scratchpad.
- [X] T043 Docs and merge: in the final docs commit just before the merge, apply plan.md *Merge-time doc edits*
  (left out of the documentation cycle to avoid conflicts with 024) — `phases.md` (Phase 5 *Daily dashboard*, *Revenue
  reports*, *Appointment reports*, *Patient reports* ticked with notes; Phase 6 *Redis caching* note),
  `docs/status-report.md` (025 section: built, verified, the owner's walk), `CLAUDE.md` project structure (report
  module, shared files, client pieces, migration), `specs/README.md` 025 row ✅, `docs/mvp-specification-v1.md`
  version line 1.20 (after 024's 1.19 entry when 024 is already on `master`); commit; `git merge --no-ff
  025-reporting-dashboard` into `master`; push `master` and the feature branch.

---

## Dependencies & execution order

- Phase 1 → Phase 2 → stories. T002–T007, T009–T011 are independent ([P]); T008 after T003/T006; T012 after T011.
- US1 (Phase 3) and US2 (Phase 4) depend only on Phase 2; US2's T021 depends on T005. US3 (Phase 5), US4 (Phase 6) and
  US5 (Phase 7) depend only on Phase 2 (T028 also reads `billing.repository.migrationFinishedAt`). US6 (Phase 8)
  verifies the scope paths built by US1–US5 (run after them). US7 (Phase 9) needs every route (after US1–US5).
  Polish last.
- Within a story: the server test task ([P]) first and failing → server implementation (sequential: the
  repository and service files are shared across stories) → the client task ([P] with the server work).

## Parallel opportunities

- Phase 2: T003, T004, T005, T006, T007, T009, T010, T011 touch different files.
- Each story: its server test file and its client task are [P] with each other and with the other stories' client
  tasks; server implementation tasks (T014, T020, T024, T028, T031, T037) edit `report.repository.ts` /
  `report.service.ts` / `report.routes.ts` and run one after another.
- Subagents may take one story's server part and another story's client part at once; server suites never run
  concurrently.

## Implementation strategy

MVP = Phases 1–3 (the owner's home page with today's figures). Then revenue (4) — the owner and accountant's main
report — then outstanding (5), appointments (6), patients (7), role shaping (8), export and print (9), polish (10).
Each phase ends with its tests green and a commit (Conventional Commits, `feat(reports): …` / `test(reports): …`).

## Requirement coverage (spec FR / SC → tasks)

| Requirement | Tasks |
|---|---|
| FR-001, FR-002 dashboard figures, same appointments as the waiting list | T013, T014 |
| FR-003 *Today at a glance* replaces 021's card | T016 |
| FR-004, FR-005 finance / welcome dashboards | T034 |
| FR-006, FR-007 one-click figures, reload, *as of*, failed reload | T016, T034 |
| FR-008, FR-009, FR-010 revenue figures, day rules, comparison | T003, T017, T020, T022 |
| FR-011, FR-012 by doctor, equal to *My income* | T005, T018, T020, T021, T022 |
| FR-013 by service with reconciling rows | T019, T020, T022 |
| FR-014 by payment method | T017, T020, T022 |
| FR-015 drill-downs (day → cash summary, doctor → filter) | T022 |
| FR-016, FR-017, FR-018 outstanding list, credits / insurers, row actions | T023, T024, T025 |
| FR-019, FR-020, FR-021 appointment counts and rates, by provider, reminders | T026, T028, T029 |
| FR-022 no-show list with *Rebook* | T027, T028, T029 |
| FR-023, FR-024 seen / new / returning, acquisition | T030, T031, T032 |
| FR-025, FR-026, FR-027, FR-028 scopes, refusals, tabs, (b)+(c) | T007, T008, T012, T033, T035 |
| FR-029, FR-030, FR-031 periods and branches, local day, address | T003, T008, T012, T013, T017, T030 |
| FR-032, FR-033, FR-034 caching, invalidation, *generated_at*, cache failure | T006, T008, T013, T015, T017 |
| FR-035, FR-036, FR-037 CSV, print, audit | T004, T036, T037, T038 |
| FR-038 English / Arabic, currency and digits, mirroring | T009, T011, T012, T016, T022, T025, T029, T032, T034, T042 |
| FR-039 charts next to tables, tokens, legend, hover/focus | T010, T022, T025, T029, T032 |
| FR-040 *Reports* in the navigation | T012 |
| SC-001 (≤ 2 s, 0 clicks), SC-002 (3 clicks) | T016, T040, T042 |
| SC-003 reconciliation identities | T013, T017, T018, T019 |
| SC-004 0 out-of-scope figures | T033 (+ `ROUTES` entries in T014, T020, T024, T028, T031) |
| SC-005 freshness | T013, T015, T017 |
| SC-006 year report timing | T002, T040 |
| SC-007 CSV / PDF in both languages, 100 % audited | T036, T037, T038, T042 |
| SC-008 §21 Reporting #1–#18 tested | T039 (map) and the story test tasks |
