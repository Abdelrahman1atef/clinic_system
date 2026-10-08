# Data Model: Billing and Payments (022)

Source: MVP **v1.17** §12 *Billing Amendment*. One migration `<ts>_billing`, created after 021's last migration
(`20261006083320_clinical_exchange`). All money `DECIMAL(12,2)`; percentages `DECIMAL(5,2)` 0–100. Every table:
UUID PK, `created_at`, `updated_at`, organisation/branch scoping.

**Existing columns used as they are (checked 2026-10-06 against 021 as implemented)**: `organizations.currency`
(default `SAR`), `organizations.tax_id` (the tax number on PDFs), `organizations.timezone` (invoice year, overdue
date), `organizations.logo` (storage key); `branches.country` (default `SA` — the organisation has no country, so the
citizen exemption compares with the branch); `patients.nationality` (`CHAR(2)`, nullable); `encounters.visit_category`
(`new_consultation | follow_up`); `users.is_provider`; 021's `patient_coverages` (`file_type` `FileType`,
`discount_pct`, `insurance_company_id`, `card_expiry`, `copay_pct`, `medication_copay_pct`, `valid_from`, `valid_to`,
`is_current`) and `insurance_companies`. No change to those tables; billing adds a coverage-on-a-date read only.

## Enums

| Enum | Values |
|---|---|
| `ServiceStatus` (NEW) | `active, inactive` (replaces free-text `services.status`; data step: `'active'` → active, else inactive) |
| `LineKind` (NEW) | `consultation, procedure, medication, other` (services use `procedure, medication, other`) |
| `InvoiceStatus` (NEW) | `draft, issued, partially_paid, paid, overdue, cancelled, refunded` |
| `DiscountType` (NEW) | `fixed, percentage` |
| `PaymentMethod` (NEW) | `cash, card, bank_transfer, insurance, other` — the §12 v1.0 values; the payment validator accepts only `cash, card, bank_transfer, other` (v1.17 rule 18: insurer money goes through insurer payments) |
| `PaymentStatus` (NEW) | `completed, refunded` — the §12 v1.0 values; v1.17 writes `completed` only (refunds are their own rows, rule 18) |
| `PaymentKind` (NEW) | `payment, refund` |
| `VatExemptReason` (NEW) | `none, citizen` |
| `InsurerPaymentMethod` (NEW) | `bank_transfer, cheque, other` |
| `NoChargeReason` (NEW, *2026-10-08*) | `free_follow_up, covered_by_plan, waived` — the first two set by billing on completion, `waived` by *Mark no charge* (TS `NO_CHARGE_REASONS`) |

## Changed tables

| Table | Change |
|---|---|
| `services` | rename `price DECIMAL(10,2)` → `default_price DECIMAL(12,2)`; `status` → `ServiceStatus` (seeded rows from `service.seed.ts` included); + `organization_id` (denormalised from branch, for code uniqueness), `category_id NULL FK`, `code VARCHAR(30) NULL` (partial UNIQUE `(organization_id, code)`), `name_ar VARCHAR(255) NULL`, `description TEXT NULL`, `specialty VARCHAR(50) NULL`, `line_kind LineKind DEFAULT procedure`, `vat_exempt BOOLEAN DEFAULT false`, `updated_at` |
| `organizations` | + `vat_rate DECIMAL(5,2) DEFAULT 15`, `vat_exempt_citizens BOOLEAN DEFAULT true`, `default_new_consultation_fee DECIMAL(12,2) DEFAULT 0`, `default_follow_up_fee DECIMAL(12,2) DEFAULT 0`, `payment_terms_days SMALLINT DEFAULT 0 CHECK 0–365` |
| `users` | + `new_consultation_fee DECIMAL(12,2) NULL`, `follow_up_fee DECIMAL(12,2) NULL` (providers only — service check) |
| `encounters` (*2026-10-08*, migration `20261008090000_no_charge_visits`) | + `no_charge_reason NoChargeReason NULL`, `no_charge_note VARCHAR(500) NULL` (CHECK: required with `waived`), `no_charge_by UUID NULL FK users`, `no_charge_at TIMESTAMP NULL`; index `(status, end_time)` — written by billing only (`invoice.repository.setNoCharge`), MVP §12 rule 27 |

## New tables

### `service_categories`
`organization_id`, `name VARCHAR(100)`, `name_ar VARCHAR(100) NULL`, `sort_order INT DEFAULT 0`; UNIQUE
`(organization_id, name)`.

### `invoices`
| Column | Notes |
|---|---|
| `branch_id`, `patient_id` | FK |
| `encounter_id` | NULL FK; partial UNIQUE `(encounter_id) WHERE status <> 'cancelled'` |
| `treatment_plan_id` | NULL FK; index |
| `invoice_number` | `VARCHAR(20) NULL` until issued; UNIQUE `(organization_id, invoice_number)` (organisation denormalised) |
| `invoice_date`, `due_date` | DATE |
| `status` | `InvoiceStatus` DEFAULT draft |
| coverage snapshot | `file_type FileType`, `insurance_company_id NULL`, `discount_pct`, `copay_pct`, `medication_copay_pct` NULL, `coverage_expired BOOLEAN` |
| tax | `vat_rate DECIMAL(5,2)`, `vat_exempt_reason VatExemptReason` |
| invoice discount | `discount_amount DECIMAL DEFAULT 0`, `discount_type DiscountType NULL` (patient share only) |
| totals (stored, recomputed) | `subtotal`, `tax_amount`, `total`, `patient_total`, `insurer_total`, `patient_paid`, `insurer_paid`, `credit_patient`, `credit_insurer`, `patient_balance`, `insurer_balance`, `paid_amount` (= patient_paid, v1.0 name), `balance` (= patient_balance) |
| lifecycle | `issued_at/by`, `cancelled_at/by`, `cancellation_reason`, `notes`, `created_by` |
Indexes: `(patient_id, status)`, `(branch_id, invoice_date)`, `(insurance_company_id, status)`, `(treatment_plan_id)`.

### `invoice_items`
`invoice_id`, `service_id NULL`, `procedure_id NULL` (index), `planned_procedure_id NULL` (index), `line_kind`,
`description VARCHAR(255)`, `quantity INT CHECK ≥ 1`, `unit_price`, `discount` (CHECK ≤ unit_price × quantity),
`total` (net), `tooth_number SMALLINT NULL`, `vat_exempt BOOLEAN`, `patient_share`, `insurer_share`, `patient_tax`,
`insurer_tax`.

### `payments`
`invoice_id`, `patient_id`, `payment_number VARCHAR(20)` (UNIQUE per organisation), `kind PaymentKind`,
`refund_of_payment_id NULL FK payments`, `amount DECIMAL CHECK > 0`, `payment_method PaymentMethod`, `payment_date`,
`reference_number`, `notes`, `refund_reason` (refunds), `status PaymentStatus DEFAULT completed`, `received_by`.
Index `(patient_id, payment_date)`, `(invoice_id)`.

### `credit_notes`
`invoice_id` (index), `credit_number` (UNIQUE per organisation), `reason TEXT`, `procedure_id NULL`,
`patient_amount`, `insurer_amount`, `patient_tax`, `insurer_tax`, `created_by`.

### `insurer_payments` / `insurer_payment_allocations`
`insurer_payments`: `branch_id`, `insurance_company_id`, `payment_number` (UNIQUE per organisation), `amount > 0`,
`payment_date`, `method InsurerPaymentMethod`, `reference_number`, `notes`, `received_by`.
`insurer_payment_allocations`: `insurer_payment_id`, `invoice_id` (index), `amount > 0`; service check Σ ≤ payment
amount and each ≤ the invoice's `insurer_balance`.

## State machine (§18)

| From | To (cause) |
|---|---|
| draft | issued (issue) · paid (issue with total 0) · cancelled (cancel) |
| issued | partially_paid / paid (payment, credit) · overdue (due date passed) · cancelled (cancel, no payments) |
| partially_paid | paid (payment, credit) · overdue (due date) · issued (refund of all money, balance > 0) |
| overdue | paid (payment, credit) · partially_paid (the patient share cleared, the insurer still owes) — a part payment past the due date keeps it overdue (rule 23, review 2026-10-07) |
| paid | partially_paid / issued / overdue (refund) · refunded (all money refunded and balance cleared by credit) |
| cancelled, refunded | — |

## Derived

- Patient balance (§12 rule 24), provider income and cash summary (rule 25), receivables ageing (rule 22) — queries,
  not tables.
- (*2026-10-08*, rule 27) A completed visit's billing state: live invoice → `invoiced`; else `no_charge_reason` →
  `no_charge`; else `not_invoiced`. *Not invoiced* counts only visits whose `end_time` is at or after the billing
  migration's `finished_at` in `_prisma_migrations` (fallback: the migration's own time, 2026-10-06 20:00 UTC) — visits
  completed before billing existed are never flagged. A *stale draft* is a live visit draft whose `created_at` falls on a
  local day (organisation time zone) more than 2 days before today.

## Reference fixture

`server/tests/fixtures/billing-reference.json` (+ client copy): cases with inputs (lines, coverage, VAT settings,
nationality, branch country) and expected shares, taxes, totals, balances and statuses after payment/refund/credit
sequences.
