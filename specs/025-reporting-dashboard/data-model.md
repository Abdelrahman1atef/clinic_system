# Data Model: Reporting Dashboard (025)

**No new table, enum or column** (spec D16; MVP v1.20 §15 *Reporting Amendment*). Every figure is computed from the
existing records at read time and cached in Redis for minutes. This document lists what is read, the one index-only
migration, the computed answer shapes and the cache keys.

## Migration `<ts>_reporting_indexes` (MVP v1.20 §19)

```sql
CREATE INDEX "payments_organization_id_payment_date_idx"     ON "payments" ("organization_id", "payment_date");
CREATE INDEX "invoices_organization_id_issued_at_idx"        ON "invoices" ("organization_id", "issued_at");
CREATE INDEX "credit_notes_organization_id_created_at_idx"   ON "credit_notes" ("organization_id", "created_at");
CREATE INDEX "patients_branch_id_registration_date_idx"      ON "patients" ("branch_id", "registration_date");
CREATE INDEX "appointments_rescheduled_from_idx"             ON "appointments" ("rescheduled_from");
```

With the matching `@@index` lines in `schema.prisma` (`Payment`, `Invoice`, `CreditNote`, `Patient`, `Appointment`),
created with `npm run prisma:migrate -- --name reporting_indexes` (never `db push`). No data step: `reports:read`
exists since 003 with the §20 defaults.

## What each report reads

| Report | Records (columns) | Day used |
|---|---|---|
| Dashboard — appointments | `appointments` (status, date, start_time, provider_id, branch_id, rescheduled_from) via 021 `todayStats` + own counts | `date` |
| Dashboard / Patients — registrations | `patients` (branch_id, registration_date, referral_source) | local day of `registration_date` (timestamp) |
| Revenue — billed, VAT | `invoices` (status, issued_at, total, tax_amount, branch_id, encounter_id, treatment_plan_id) + `encounters.provider_id`, `treatment_plans.provider_id` | local day of `issued_at` |
| Revenue — credit notes | `credit_notes` (created_at, patient_amount, insurer_amount, patient_tax, insurer_tax) → invoice | local day of `created_at` |
| Revenue — collected from patients | `payments` (kind, amount, payment_method, payment_date) → invoice (branch, attribution) | `payment_date` |
| Revenue — collected from insurers | `insurer_payments` (amount, payment_date, branch_id) | `payment_date` |
| Revenue by service | `invoice_items` (service_id, line_kind, description, quantity, patient_share, insurer_share) of billed invoices + `services` (name, name_ar, category_id) + `service_categories` + `encounters.visit_category` | invoice's issue day |
| Revenue by doctor — visits | `encounters` (status completed, encounter_date, provider_id, branch_id) | `encounter_date` |
| Appointments, no-shows | `appointments` (+ `rebooked_from`, `rescheduled_from`), `patients.no_show_count`, `messages` (trigger, status, related_entity_type/id) | `date` |
| Patients — seen, new | `encounters` (status completed, encounter_date, patient_id, provider_id, branch_id); first completed encounter per patient across the organisation | `encounter_date` |
| Outstanding | `invoices` (status, patient_balance, insurer_balance, due_date, branch_id) + `patients` (number, names, phone) + latest `payments.payment_date` per patient | today vs `due_date` |

Attribution (MVP v1.20 definitions; research R3): `COALESCE(encounters.provider_id, treatment_plans.provider_id)`;
in Prisma `shared/attribution.ts` `attributedTo(provider_id)`.

## Pure rules (`server/src/shared/report-periods.ts`, mirrored in `client/src/components/reports/periods.ts`)

| Function | Rule |
|---|---|
| `defaultGrouping(from, to)` | ≤ 31 days `day`; ≤ 92 `week`; else `month` |
| `validatePeriod(from, to, group_by?)` | `from` ≤ `to` (`reports.invalid_range`, field `to`); ≤ 366 days (`reports.range_too_long`, field `to`); `day` ≤ 92 days (`reports.day_grouping_too_long`, field `group_by`) |
| `bucketOf(day, group_by)` | `day` → the day; `week` → the Sunday on or before it; `month` → the 1st |
| `buckets(from, to, group_by)` | every bucket start from `from` to `to`, each with `from`/`to` clipped to the period |
| `comparisonPeriod(from, to)` | whole month → previous whole month; from = 1st, same month → previous month day 1 … min(day, its length); from = 1 Jan, same year (YTD or whole year) → same dates a year earlier (29 Feb → 28 Feb); otherwise the equally long range ending the day before `from` |
| `rate(part, whole)` | `whole` = 0 → `null`; else `part / whole` rounded to 4 decimals |
| `ageBucket(due_date, today)` | days = today − due_date: ≤ 0 `not_due`, 1–30 `d1_30`, 31–60 `d31_60`, 61–90 `d61_90`, > 90 `over_90` |
| `isSettled(date, status, today)` | `date < today`, or `date = today` and status ∈ completed / cancelled / no_show (reschedule moves are excluded before) |
| `presetRange(preset, today)` *(client only)* | `today`; `this_week` (Sunday → today); `this_month` (1st → today); `last_month` (previous whole month); `this_year` (1 Jan → today) |

Fixture `tests/fixtures/report-periods-reference.json` (server; copy in `client/src/test/fixtures/`): cases for each
function, including 29 February, month ends, a period crossing a year, the 92-day and 366-day limits.

## Constants (`server/src/modules/report/report.constants.ts`)

```ts
REPORT_KEYS        = ['dashboard','revenue','revenue_by_doctor','revenue_by_service','appointments','no_shows','patients','outstanding']
PRINTABLE_TABS     = ['revenue','patients','appointments','outstanding']        // report-events business_report
GROUP_BY           = ['day','week','month']
SERVICE_GROUPS     = ['service','category']
CSV_PARTS          = { revenue: ['periods','methods'], appointments: ['status','providers','trend'],
                       patients: ['seen','acquisition'], no_shows: ['list','repeat'], revenue_by_doctor: ['rows'],
                       revenue_by_service: ['rows'], outstanding: ['rows'] }
AGE_BUCKETS        = ['not_due','d1_30','d31_60','d61_90','over_90']
ACQUISITION_SOURCES = [...ReferralSource values, 'not_recorded']
MAX_PERIOD_DAYS = 366; MAX_DAY_GROUPING_DAYS = 92; CSV_MAX_ROWS = 10_000
DASHBOARD_TTL_SECONDS = 300; REPORT_TTL_SECONDS = 600
UPCOMING_WINDOW_MINUTES = 60; REPEAT_NO_SHOW_THRESHOLD = NO_SHOW_FLAG_THRESHOLD (3, appointment.constants)
SCOPE_ALLOWS = { all: every report; summary: all but outstanding (+ patients without acquisition);
                 financial: dashboard (money parts), revenue, revenue_by_doctor, revenue_by_service, outstanding }
```

## Computed answers (TypeScript shapes — full JSON in [contracts/endpoints.md](./contracts/endpoints.md))

Money is a 2-decimal string (as every 022 amount); rates are numbers 0–1 with 4 decimals or `null`; counts are
integers (0, never absent).

- `ReportMeta` — `generated_at` (ISO instant), `scope` (`all` | `summary` | `financial`), `currency`,
  `filters` (`from`, `to`, `group_by`, `branch_id | null`, `provider_id | null`), `comparison` (`{ from, to } | null`).
- `DashboardAnswer` — `date`, `branch_id`, `appointments` (`total`, `upcoming_next_hour | null`, `waiting`,
  `in_chair`, `completed`, `cancelled`, `no_show`, `rescheduled`, `new_consultations`, `follow_ups`) `| null`,
  `patients` (`new_today`) `| null`, `money` (`revenue_today { total, patients, insurers | null }`, `outstanding`,
  `overdue`, `insurers_owe | null`, `month_to_date { from, to, net_billed, collected, collection_ratio }`).
- `MoneyFigures` — `billed`, `vat`, `credit_notes`, `net_billed`, `collected_patients`, `collected_insurers | null`,
  `collected`, `collection_ratio`.
- `RevenueAnswer` — `totals: MoneyFigures`, `previous: MoneyFigures | null`, `rows: (Bucket & MoneyFigures)[]`,
  `by_method { methods: { method, received, refunded, net }[], insurers | null, total }`.
- `ByDoctorAnswer` — `rows: { provider: PersonRef & { is_active }, visits, billed, credit_notes, net_billed,
  collected_patients, per_visit | null }[]`, `not_linked | null`, `insurers | null`, `totals`.
- `ByServiceAnswer` — `group`, `rows: { key, kind: 'service' | 'category' | 'consultation' | 'description', label
  fields, quantity, amount, share }[]`, `subtotal`, `invoice_discounts`, `vat`, `credit_notes`, `net_billed`.
- `AppointmentsAnswer` — `by_status` (7 statuses), `total`, `rescheduled`, `settled`, `not_closed`, `no_show_rate`,
  `cancellation_rate`, `previous { total, no_show_rate, cancellation_rate } | null`, `reminders { available,
  reminded, reminded_no_show_rate, not_reminded, not_reminded_no_show_rate }`, `by_provider[]`, `trend[]`.
- `NoShowsAnswer` — `items[]` (appointment, patient with `no_show_count`, provider, `rebooked_by | null`), `total`,
  `skip`, `take`, `repeat_patients[]`.
- `PatientsAnswer` — `seen`, `new`, `returning`, `registrations`, `converted | null`, `previous | null`, `trend[]`,
  `acquisition: { source, count, share, converted }[] | null`.
- `OutstandingAnswer` — `items[]` (patient, `invoices`, `outstanding`, `buckets`, `oldest_due_date`,
  `last_payment_date`, `credit_due`), `total`, `skip`, `take`, `totals { patients, outstanding, buckets }`,
  `below_minimum { patients, amount }`, `credit_due { patients, amount }`, `insurers_owe`.

## Cache keys (Redis; research R7)

| Key | TTL | Cleared by |
|---|---|---|
| `rpt:dash:<branchId>:<date>:<all\|fin\|own:<userId>>` | 300 s | `invalidateDashboard(branchId)` from appointment, patient, encounter (via `invalidatePatient`), payment, refund, invoice issue/cancel, credit note and insurer payment writes of that branch |
| `rpt:<orgId>:<report>:<all\|fin\|own:<userId>>:<canonical filters>` | 600 s | time only; `fresh=true` replaces it |

Values are the JSON answers (with `generated_at`); CSV files are built from them and never cached separately. A
Redis failure falls through to the loader (`remember`).

## Audit entries (no new entity type in the database — `entity_type` is free text)

| Event | action | entity_type | entity_id | description |
|---|---|---|---|---|
| CSV download | `export` | `report` | organisation id | `export <report>/<part> csv <from>..<to> branch <id\|all> provider <id\|all>` |
| Print | `print` | `report` | organisation id | `print <tab> report (pdf) <from>..<to>` |

## State machines

None (reports are read-only). No §18 change.
