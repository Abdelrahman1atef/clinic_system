# Data Model: Subscription Billing (032)

One migration `20261020100000_subscription_billing` (additive; the `StatusCause` value `payment_failed` in its own
migration `20261020090000_status_cause_payment_failed`, as enum values cannot be used in the transaction that adds them).
Money: `Decimal(12,2)` SAR. Tables carrying `organization_id` get forced row-level-security tenant policies (028); the
console and the billing run read across clinics through the audited bypass client.

## Enums

- `SubscriptionStatus`: `incomplete`, `active`, `past_due`, `unpaid`, `canceled`
- `BillingCycle`: `monthly`, `yearly`
- `BillingMethod`: `card`, `bank_transfer`
- `PlatformInvoiceStatus`: `draft`, `issued`, `paid`, `void`
- `PlatformInvoiceKind`: `subscription`, `proration`, `manual`
- `EInvoiceType`: `standard`, `simplified`
- `EInvoiceStatus`: `pending`, `cleared`, `reported`, `rejected`
- `PlatformPaymentStatus`: `pending`, `succeeded`, `failed`, `refunded`, `partially_refunded`, `canceled`
- `DeclineKind`: `soft`, `hard`
- `RevenueMovementKind`: `new`, `expansion`, `contraction`, `churn`, `reactivation`
- `StatusCause` gains `payment_failed`

## subscriptions

| Column | Type | Rules |
|---|---|---|
| id | uuid | PK |
| organization_id | uuid | FK; partial unique where `status <> 'canceled'` (one live subscription) |
| plan_id | uuid | FK plans |
| cycle | BillingCycle | |
| method | BillingMethod | |
| status | SubscriptionStatus | state machine (research R2) |
| current_period_start, current_period_end | timestamptz | null while `incomplete` |
| cancel_at_period_end | boolean | default false |
| canceled_at | timestamptz NULL | |
| scheduled_plan_id | uuid NULL | downgrade at renewal |
| scheduled_cycle | BillingCycle NULL | cycle change at renewal |
| past_due_since | timestamptz NULL | first failure / overdue time — grace counts from it |
| retry_count | int | default 0 |
| next_retry_at | timestamptz NULL | |
| hard_declined | boolean | default false — no more retries until a new card |
| payment_method_id | uuid NULL | FK payment_methods |
| first_paid_at | timestamptz NULL | trial conversion |
| created_by_user_id / created_by_admin_id | uuid NULL | Owner (checkout) or operator (bank transfer) |
| created_at, updated_at | timestamptz | |

Indexes: `(status, current_period_end)`, `(status, next_retry_at)`, `(organization_id)`.

## subscription_events

`id`, `organization_id`, `subscription_id`, `kind` (varchar 40: `created`, `activated`, `renewed`, `payment_failed`,
`retry`, `past_due`, `unpaid`, `recovered`, `upgraded`, `change_scheduled`, `change_applied`, `change_unscheduled`,
`cancel_requested`, `resumed`, `canceled`, `card_replaced`, `plan_set_by_operator`), `from_status`, `to_status`,
`data` jsonb (no card data), `actor` (`system` / `owner` / `operator`), `actor_id` uuid NULL, `created_at`. The
subscription's history (console) and the clinic audit trail's detail.

## saved_payment_methods (model `SavedPaymentMethod` — `PaymentMethod` is the clinic payment enum)

`id`, `organization_id`, `provider` (varchar 30), `token_sealed` (text — secret-box envelope, never returned),
`brand` (varchar 20), `last4` (char 4), `exp_month` (int), `exp_year` (int), `status` (`active` / `replaced`),
`expiry_notices` jsonb (claimed reminder markers), `created_at`. One `active` per organisation.

## platform_invoices

| Column | Type | Rules |
|---|---|---|
| id | uuid | PK |
| organization_id, subscription_id | uuid | FKs (subscription nullable for manual invoices) |
| number | varchar 20 | unique, `PINV-YYYY-NNNNN`, set on issue |
| kind | PlatformInvoiceKind | |
| status | PlatformInvoiceStatus | |
| issue_date, due_date | timestamptz NULL | due date for bank transfer |
| period_start, period_end | timestamptz NULL | |
| subtotal, vat_rate, vat_amount, total, amount_paid | decimal | `vat_amount = round_half_up(subtotal × rate)` |
| currency | char 3 | `SAR` |
| seller, buyer | jsonb | snapshots at issue (R7) |
| einvoice_type | EInvoiceType NULL | standard when buyer VAT number present |
| einvoice_status | EInvoiceStatus NULL | |
| einvoice_uuid | uuid NULL | |
| einvoice_icv | bigint NULL | chain counter |
| einvoice_pih, einvoice_hash | text NULL | previous / own hash (base64) |
| einvoice_qr | text NULL | TLV base64 |
| einvoice_message | text NULL | provider message (rejection reason) |
| einvoice_submitted_at, einvoice_reported_at | timestamptz NULL | |
| void_reason | varchar 300 NULL | |
| paid_at | timestamptz NULL | |
| created_at, updated_at | timestamptz | |

Indexes: `(organization_id, created_at desc)`, `(status, due_date)`, `(einvoice_status)`.

## platform_invoice_lines

`id`, `organization_id`, `invoice_id`, `description`, `description_ar`, `plan_id` NULL, `period_start`, `period_end`,
`quantity` (decimal 10,4 — proration fraction shown as days), `unit_amount`, `amount`, `sort_order`.

## platform_credit_notes

`id`, `organization_id`, `invoice_id`, `number` (`PCN-YYYY-NNNNN`, unique), `subtotal`, `vat_amount`, `total`,
`reason` (varchar 300), the same `einvoice_*` columns as invoices, `payment_id` NULL (the refund it records),
`created_by_admin_id`, `created_at`.

## platform_payments

`id`, `organization_id`, `invoice_id`, `amount`, `method` (BillingMethod), `status` (PlatformPaymentStatus),
`provider` (varchar 30 NULL), `provider_payment_id` (unique NULL), `checkout_session` (varchar 80 NULL), `attempt` (int),
`decline_code` (varchar 40 NULL), `decline_kind` (DeclineKind NULL), `transfer_reference` (varchar 100 NULL),
`refunded_amount` (decimal, default 0), `received_at`, `created_by_admin_id` NULL, `created_at`, `updated_at`.

## gateway_events *(platform-level, row-level-security exempt)*

`id`, `provider`, `event_id` (unique with provider), `type` (varchar 60), `signature_valid` (bool), `payload_digest`
(SHA-256 hex — the payload itself is not stored), `outcome` (`applied` / `ignored` / `refused` / `failed`),
`error` (varchar 300 NULL), `received_at`, `processed_at`.

## revenue_movements

`id`, `organization_id`, `subscription_id`, `occurred_at`, `month` (date, first of month, Asia/Riyadh), `kind`
(RevenueMovementKind), `plan_id`, `mrr_before`, `mrr_after` (decimal), `invoice_id` NULL. Index `(month)`.

## platform_counters *(platform-level, exempt)*

`name` (PK, e.g. `pinv:2026`, `pcn:2026`), `value` (int).

## einvoice_chains *(platform-level, exempt)*

`id` (smallint PK = 1), `counter` (bigint), `last_hash` (text) — locked `FOR UPDATE` while an invoice or credit note
takes its counter and previous hash.

## Organization

`status_cause` gains `payment_failed`. No new columns: the buyer snapshot reads `name`, `name_ar`, `tax_id` and the main
branch's address.
