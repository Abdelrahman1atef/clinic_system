# API Contract: Reporting Dashboard (025)

Base `/api/v1`, JSON envelope `{ status, message, data | error }` (constitution V); a `format=csv` request answers
with the file itself (`fileResponse`, `text/csv; charset=utf-8`, `Content-Disposition: attachment`). Every route needs
a JWT and **Reports Read** (`requirePermission('reports', 'read')`), then narrows by the grant's scope (MVP v1.20 §15
rule 3; research R5). Errors are translation keys (`req.t`); field errors are 422 (`validateRequestWith(422)`, as
the billing routes). Mounted at `/api/v1/reports` (`app.ts`, after the billing routes).

## Common query parameters

| Param | Routes | Rule |
|---|---|---|
| `from`, `to` | all but dashboard, outstanding | `YYYY-MM-DD`; default the 1st of the current month → today (organisation's day); `from` ≤ `to` (`reports.invalid_range`, field `to`); ≤ 366 days (`reports.range_too_long`, field `to`) |
| `group_by` | revenue, appointments, patients | `day` \| `week` \| `month`; default `defaultGrouping`; `day` over 92 days → `reports.day_grouping_too_long` (field `group_by`) |
| `branch_id` | all | a branch of the caller's organisation (else 404 `errors.branch_not_found`); dashboard default = the caller's branch; reports default = all branches |
| `provider_id` | revenue*, appointments, no-shows | a user of the organisation (else 404 `errors.not_found`); `summary` scope: must be the caller or absent (else 403) — forced to the caller |
| `fresh` | all | `true` recomputes and replaces the cached answer |
| `format` | all but dashboard | `csv` → the file (R8); absent → JSON |
| `part` | as listed per route | which table goes in the CSV (default = first listed) |
| `skip`, `take` | no-shows, outstanding | `pagination()` (`take` 1–100, default 20); ignored by CSV (every row up to 10 000, else 422 `reports.too_many_rows`) |

Every JSON answer starts with `ReportMeta`: `{ generated_at, scope, currency, filters: { from, to, group_by,
branch_id, provider_id }, comparison: { from, to } | null }` (the dashboard has `date` and `branch_id` instead of
`filters`/`comparison`).

Scope refusals (403 `errors.forbidden`, nothing computed): `financial` → appointments, no-shows, patients;
`summary` → outstanding, `patients` `part=acquisition`; `summary` + another `provider_id`.

## `GET /reports/dashboard` — rule 1

Query: `branch_id`, `date` (`YYYY-MM-DD`, default today), `fresh`. All three scopes.

```json
{
  "date": "2026-10-08", "branch_id": "…", "generated_at": "2026-10-08T07:42:10.000Z", "scope": "all", "currency": "SAR",
  "appointments": { "total": 11, "upcoming_next_hour": 2, "waiting": 2, "in_chair": 1, "completed": 3, "cancelled": 1,
                    "no_show": 1, "rescheduled": 1, "new_consultations": 4, "follow_ups": 6 },
  "patients": { "new_today": 2 },
  "money": {
    "revenue_today": { "total": "1700.00", "patients": "700.00", "insurers": "1000.00" },
    "outstanding": "650.00", "overdue": "200.00", "insurers_owe": "3400.00",
    "month_to_date": { "from": "2026-10-01", "to": "2026-10-08", "net_billed": "18250.00", "collected": "15020.00", "collection_ratio": 0.823 }
  }
}
```

`financial`: `appointments` and `patients` are `null`. `summary`: own figures (research R14); `insurers` and
`insurers_owe` are `null`, `revenue_today.total` = `patients`. `upcoming_next_hour` is `null` for a `date` other than
today. Cache: `rpt:dash:<branch>:<date>:<scopeKey>`, 300 s, cleared by `invalidateDashboard`.

## `GET /reports/revenue` — rule 5

Query: `from`, `to`, `group_by`, `branch_id`, `provider_id`, `fresh`, `format`, `part` = `periods` | `methods`.
Scopes `all`, `financial`, `summary` (own attributed money; insurer figures `null`).

```json
{
  "…ReportMeta": "…",
  "totals":   { "billed": "21000.00", "vat": "2739.13", "credit_notes": "500.00", "net_billed": "20500.00",
                "collected_patients": "14800.00", "collected_insurers": "3000.00", "collected": "17800.00", "collection_ratio": 0.8683 },
  "previous": { "…": "same shape for the comparison period, or null" },
  "rows": [ { "period": "2026-10-01", "from": "2026-10-01", "to": "2026-10-01", "billed": "…", "vat": "…", "credit_notes": "…",
              "net_billed": "…", "collected_patients": "…", "collected_insurers": "…", "collected": "…", "collection_ratio": 0.91 } ],
  "by_method": { "methods": [ { "method": "cash", "received": "9000.00", "refunded": "200.00", "net": "8800.00" } ],
                 "insurers": "3000.00", "total": "17800.00" }
}
```

`rows` lists every bucket of the period (empty ones with zeros). With `provider_id`, `collected_insurers` and
`by_method.insurers` are `null` (insurer payments are not attributed).
CSV `periods`: Period start, Period end, Billed, VAT, Credit notes, Net billed, Collected from patients, Collected
from insurers, Collected, Collection ratio (%) + a Total row. CSV `methods`: Method, Received, Refunded, Net +
Insurance companies + Total.

## `GET /reports/revenue/by-doctor` — rule 6

Query: `from`, `to`, `branch_id`, `provider_id`, `fresh`, `format`. Scopes `all`, `financial`, `summary` (own row
only, no reconciling rows).

```json
{
  "…ReportMeta": "…",
  "rows": [ { "provider": { "id": "…", "name": "Sara Ali", "name_ar": "سارة علي", "is_active": true },
              "visits": 64, "billed": "12000.00", "credit_notes": "300.00", "net_billed": "11700.00",
              "collected_patients": "9800.00", "per_visit": "182.81" } ],
  "not_linked": { "billed": "450.00", "credit_notes": "0.00", "net_billed": "450.00", "collected_patients": "450.00" },
  "insurers":   { "collected": "3000.00" },
  "totals":     { "visits": 120, "billed": "21000.00", "credit_notes": "500.00", "net_billed": "20500.00",
                  "collected_patients": "14800.00", "collected": "17800.00" }
}
```

Rows: every active provider of the organisation (zeros allowed) and every provider with figures (inactive ones
marked), sorted by net billed descending. Σ rows + `not_linked` = totals; + `insurers.collected` = rule 5's
`collected`. `per_visit` = net billed ÷ visits (`null` without visits). CSV `rows`: Provider, Visits, Billed, Credit
notes, Net billed, Collected from patients, Net billed per visit + Not linked + Insurance companies + Total.

## `GET /reports/revenue/by-service` — rule 7

Query: `from`, `to`, `branch_id`, `provider_id`, `group` = `service` (default) | `category`, `fresh`, `format`.

```json
{
  "…ReportMeta": "…", "group": "service",
  "rows": [ { "key": "svc:…", "kind": "service", "service": { "id": "…", "name": "Composite filling", "name_ar": "حشوة تجميلية" },
              "category": { "id": "…", "name": "Restorative", "name_ar": "ترميمي" }, "quantity": 42, "amount": "8400.00", "share": 0.4421 },
            { "key": "cat:new_consultation", "kind": "consultation", "visit_category": "new_consultation", "quantity": 30, "amount": "3000.00", "share": 0.1579 },
            { "key": "desc:Night guard", "kind": "description", "description": "Night guard", "quantity": 1, "amount": "600.00", "share": 0.0316 } ],
  "subtotal": "19000.00", "invoice_discounts": "-260.87", "vat": "2260.87", "credit_notes": "-500.00", "net_billed": "20500.00"
}
```

`amount` = Σ (`patient_share` + `insurer_share`); `share` = amount ÷ subtotal. `group=category`: rows per service
category (`kind: 'category'`, uncategorised services as `category: null`), consultations and description lines as
their own rows. Here `invoice_discounts` (= −(Σ shares − (Σ `total` − Σ `tax_amount`))) and `credit_notes` are signed
(≤ 0) so that `subtotal + invoice_discounts + vat + credit_notes = net_billed` exactly (in `/reports/revenue`
`credit_notes` is the positive amount subtracted). CSV `rows`: Item, Category,
Quantity, Amount, Share (%) + Invoice discounts + VAT + Credit notes + Net billed.

## `GET /reports/appointments` — rule 8

Query: `from`, `to`, `group_by`, `branch_id`, `provider_id`, `fresh`, `format`, `part` = `status` | `providers` |
`trend`. Scopes `all`, `summary` (own). `financial` → 403.

```json
{
  "…ReportMeta": "…",
  "by_status": { "scheduled": 9, "confirmed": 6, "checked_in": 0, "in_progress": 0, "completed": 60, "cancelled": 12, "no_show": 8 },
  "total": 95, "rescheduled": 5, "settled": 80, "not_closed": 2,
  "no_show_rate": 0.1, "cancellation_rate": 0.15,
  "previous": { "total": 88, "no_show_rate": 0.125, "cancellation_rate": 0.1136 },
  "reminders": { "available": true, "reminded": 50, "reminded_no_show_rate": 0.04, "not_reminded": 30, "not_reminded_no_show_rate": 0.2 },
  "by_provider": [ { "provider": { "id": "…", "name": "…", "name_ar": "…", "is_active": true }, "total": 50, "completed": 33,
                     "cancelled": 6, "no_show": 3, "rescheduled": 2, "settled": 42, "no_show_rate": 0.0714, "cancellation_rate": 0.1429 } ],
  "trend": [ { "period": "2026-10-04", "from": "2026-10-04", "to": "2026-10-10", "total": 20, "completed": 14, "cancelled": 3, "no_show": 2 } ]
}
```

`reminders` with `available: false` has `null` figures (period before 023). CSV `status`: Status, Count + Rescheduled
+ Total + Settled + Not closed + No-show rate + Cancellation rate; `providers`: Provider, Total, Completed, Cancelled,
No-shows, Rescheduled, No-show rate, Cancellation rate; `trend`: Period start, Period end, Total, Completed,
Cancelled, No-shows.

## `GET /reports/no-shows` — rule 9

Query: `from`, `to`, `branch_id`, `provider_id`, `skip`, `take`, `fresh`, `format`, `part` = `list` | `repeat`.
Scopes `all`, `summary` (own). `financial` → 403.

```json
{
  "…ReportMeta": "…",
  "items": [ { "appointment": { "id": "…", "appointment_number": "APT-00321", "date": "2026-10-05", "start_time": "10:30" },
               "patient": { "id": "…", "patient_number": "P-00088", "name": "…", "name_ar": "…", "phone": "0551234567", "no_show_count": 3 },
               "provider": { "id": "…", "name": "…", "name_ar": "…" },
               "rebooked_by": { "id": "…", "appointment_number": "APT-00340", "date": "2026-10-12", "status": "confirmed" } } ],
  "total": 8, "skip": 0, "take": 20,
  "repeat_patients": [ { "patient": { "id": "…", "patient_number": "…", "name": "…", "name_ar": "…", "phone": "…" },
                         "no_show_count": 3, "last_no_show_date": "2026-10-05" } ]
}
```

Newest first (date, then time). `repeat_patients`: patients with a no-show in the period and `no_show_count` ≥ 3,
highest count first (at most 50). CSV `list`: Date, Time, Number, Patient, Phone, Provider, No-shows in total,
Rebooked on; `repeat`: Patient number, Patient, Phone, No-shows, Last no-show.

## `GET /reports/patients` — rule 10

Query: `from`, `to`, `group_by`, `branch_id`, `fresh`, `format`, `part` = `seen` | `acquisition`. Scopes `all`,
`summary` (own seen/new/returning; `acquisition` and `converted` `null`; `part=acquisition` → 403). `financial` →
403.

```json
{
  "…ReportMeta": "…",
  "seen": 40, "new": 12, "returning": 28, "registrations": 15, "converted": 9,
  "previous": { "seen": 36, "new": 9, "returning": 27, "registrations": 11 },
  "trend": [ { "period": "2026-10-04", "from": "2026-10-04", "to": "2026-10-10", "seen": 14, "new": 4, "returning": 10 } ],
  "acquisition": [ { "source": "social_media", "count": 6, "share": 0.4, "converted": 4 },
                   { "source": "not_recorded", "count": 5, "share": 0.3333, "converted": 2 } ]
}
```

`acquisition` lists the six referral sources and `not_recorded` (zeros included), in the enum order then
`not_recorded`. CSV `seen`: Period start, Period end, Seen, New, Returning + Total; `acquisition`: Source, Registered,
Share (%), Had a first visit + Total.

## `GET /reports/outstanding` — rule 11

Query: `branch_id`, `min_balance` (money ≥ 0, default `0.01`), `skip`, `take`, `fresh`, `format`. Scopes `all`,
`financial`. `summary` → 403.

```json
{
  "generated_at": "…", "scope": "financial", "currency": "SAR", "filters": { "branch_id": null, "min_balance": "0.01" },
  "items": [ { "patient": { "id": "…", "patient_number": "P-00012", "name": "…", "name_ar": "…", "phone": "…" },
               "invoices": 2, "outstanding": "1200.00",
               "buckets": { "not_due": "0.00", "d1_30": "0.00", "d31_60": "0.00", "d61_90": "0.00", "over_90": "1200.00" },
               "oldest_due_date": "2026-07-05", "last_payment_date": "2026-08-01", "credit_due": "0.00" } ],
  "total": 37, "skip": 0, "take": 20,
  "totals": { "patients": 37, "outstanding": "15840.00", "buckets": { "not_due": "…", "d1_30": "…", "d31_60": "…", "d61_90": "…", "over_90": "…" } },
  "below_minimum": { "patients": 0, "amount": "0.00" },
  "credit_due": { "patients": 1, "amount": "50.00" },
  "insurers_owe": "3400.00"
}
```

Largest outstanding first, then the oldest due date, then the patient number. CSV `rows`: Patient number, Patient,
Phone, Invoices, Outstanding, Not yet due, 1–30, 31–60, 61–90, Over 90, Oldest due date, Last payment, Credit due +
Total.

## `POST /report-events` — extended (rule 15)

Body `{ kind: 'business_report', report: 'revenue' | 'patients' | 'appointments' | 'outstanding', format: 'pdf',
from?: 'YYYY-MM-DD', to?: 'YYYY-MM-DD' }` — `patient_id` not allowed/needed for this kind, `report` required (422
otherwise); the other kinds unchanged (`patient_id` still required). Grant: `reports:read` with R5's tab rule (403
otherwise). 204; audit `print`, `entity_type: 'report'`, `entity_id` = organisation id, description `print <report>
report (pdf) <from>..<to>`.

## Changed existing route

`GET /billing/provider-income` (Invoices Read; §12 rule 25 as amended in v1.20): `billed` and `collected` (and
`by_day`, `by_service`) also count plan invoices of the provider's treatment plans (`shared/attribution.ts`). Shape
unchanged.

## Audit (§17)

`GET /reports/*` JSON reads: not recorded. `format=csv`: one `export` entry per download (`entity_type: 'report'`,
description `export <report>/<part> csv <from>..<to> branch <id|all> provider <id|all>`). Prints: through
`POST /report-events` as above.

## Auth matrix and §20 replay

`tests/architecture/auth-matrix.test.ts` `CONTRACT` += the eight `GET /reports/*` routes (401 without a token).
`tests/rbac/matrix.test.ts` `ROUTES` += the eight routes with `permission: 'reports:read'` and `allowed(slug)`:
dashboard and revenue* → owner, admin, doctor, accountant; appointments, no-shows, patients → owner, admin, doctor;
outstanding → owner, admin, accountant. Assistant and receptionist → 403 everywhere.
