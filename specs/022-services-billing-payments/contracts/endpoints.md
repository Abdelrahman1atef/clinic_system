# Endpoint Contracts: 022

`/api/v1`, JWT, standard envelope, organisation scoping, `Accept-Language` messages. Money as strings with 2
decimals. 422 field errors, 403 permission, 409 state.

## Services and settings

| Route | Permission | Notes |
|---|---|---|
| `GET /services?include_inactive&category_id&q` | services:read | adds code, name_ar, category, line_kind, vat_exempt, status |
| `POST /services`, `PUT /services/:id` | services:write | code unique per organisation (409 `service.code_taken`); `default_price ≥ 0`; `status` active/inactive |
| `DELETE /services/:id` | services:write | sets `inactive` (never deletes) |
| `GET /service-categories`, `POST`, `PUT /service-categories/:id` | read / write | name unique per organisation |
| `GET /billing-settings` | services:read | `{ vat_rate, vat_exempt_citizens, default_new_consultation_fee, default_follow_up_fee, payment_terms_days, currency, tax_id, country }` — `currency`, `tax_id` from the organisation (read-only here), `country` = the caller's branch |
| `PUT /billing-settings` | services:write | validated ranges; audit `update` |
| `PUT /users/:id/fees` | services:write | `{ new_consultation_fee?, follow_up_fee? }` (null = default); provider only (422 `user.not_provider`) |

## Invoices

| Route | Permission | Notes |
|---|---|---|
| `POST /encounters/:id/invoice` | invoices:create | completed encounter; returns the existing non-cancelled invoice (200) or a new draft (201); 409 `invoice.encounter_not_completed`; (*2026-10-08*) also for a no-charge visit — the draft may be empty (charging anyway, rule 27), the stored reason stays |
| `POST /encounters/:id/no-charge` (*2026-10-08*) | invoices:update | *Mark no charge* `{ note }` (`reasonText`, 3–500, 422); completed encounter without a live invoice (409 `invoice.encounter_not_completed` / `invoice.visit_has_invoice`); answers `{ id, encounter_number, no_charge_reason: 'waived', no_charge_note, no_charge_by, no_charge_at, billing_state }` (`messages.visit_no_charge`); one audit entry — the generic encounter update (before/after of the four columns); mounted before the encounter router |
| `POST /treatment-plans/:id/invoices` | invoices:create | `{ scope: 'plan'\|'phase'\|'items', phase_id?, planned_procedure_ids? }`; plan accepted / in_progress / completed (409 otherwise); already-invoiced items skipped and listed in `skipped[]` |
| `GET /treatment-plans/:id/invoices` | invoices:read | `{ invoices[], billed, paid, remaining, currency, invoiced_item_ids[] }` for the plan page (doctors: summary figures only); `invoiced_item_ids` = the plan's items already on a live invoice (directly, through the items they were amended from, or through their visit procedure) — the *Invoice plan…* dialog disables them; billing router mounted before the treatment-plan router |
| `POST /invoices` | invoices:create | manual draft `{ patient_id, items[] }` |

Every new invoice (manual, visit or plan) for a patient whose status is not `active` is refused with 409
`errors.patient_inactive` (the existing key encounters use); the automatic draft is skipped and logged. Payments,
refunds and credit notes on existing invoices stay allowed.

| Route | Permission | Notes |
|---|---|---|
| `GET /invoices?status&from&to&patient_id&provider_id&insurance_company_id&overdue&page` | invoices:read | doctors: own encounters, summary fields only |
| `GET /invoices/:id` | invoices:read | lines, shares, coverage snapshot, warnings (`billing.card_expired`, `billing.no_nationality`), payments (each with `refunded`, the sum of its refund rows), credit notes; `encounter` carries `visit_category` and `status` |
| `PUT /invoices/:id` | invoices:create (draft) | `due_date`, `notes`, invoice discount; a percentage above 100 is refused against the stored type / amount when the body leaves one out (422) |
| `POST /invoices/:id/items`, `PUT /invoice-items/:id`, `DELETE /invoice-items/:id` | invoices:create (draft) | recompute totals; discount ≤ line (422 `invoice.discount_too_high`) |
| `POST /invoices/:id/refresh` | invoices:create (draft) | re-read coverage, fees and encounter lines; 409 `invoice.encounter_cancelled` when the visit was cancelled; audited by the service (the lines rebuilt) |
| `POST /invoices/:id/issue` | invoices:create | number `INV-YYYY-00001` (year in the organisation time zone, restarting at 00001 — counter and printed year from one instant), due date, freeze; total 0 → paid; 409 `invoice.encounter_cancelled`; no confirmation step in the UI (the draft review is the check) |
| `POST /invoices/:id/cancel` | invoices:update | `{ reason }`; 409 `invoice.has_payments` when a payment, an insurer allocation or a credit note exists |

Owner decision 2026-10-07: preparing a draft (its lines, header, refresh) and issuing it need **Invoices Create** — the front
desk issues the draft it reviewed and takes the payment (SC-001); cancel, credit notes and insurer payments, which undo or
settle billed money, keep **Invoices Update**. The §20 matrix rows are unchanged. A reopened visit that is cancelled
cancels its draft (`cancellation_reason` `visit cancelled`, audited as an update by the person who cancelled the visit).

| Route | Permission | Notes |
|---|---|---|
| `POST /invoices/:id/credit-notes`, `GET` | invoices:update / read | `{ reason, procedure_id? \| patient_amount?, insurer_amount? }`; ≤ remaining per share; a procedure credit takes what its line added to `patient_total` (share and tax scaled by the invoice discount) and to `insurer_total`; the tax inside an amount credit is the share's own tax-to-total ratio (0 when the invoice charged no VAT) |

## Payments

| Route | Permission | Notes |
|---|---|---|
| `POST /invoices/:id/payments` | payments:create | `{ amount, payment_method, payment_date?, reference_number?, notes? }`; `payment_method` one of `cash`, `card`, `bank_transfer`, `other` (`insurance` refused — insurer payments); ≤ `patient_balance` (422 `payment.exceeds_balance`); invoice issued/partially_paid/overdue (409 otherwise) |
| `GET /payments?from&to&method&received_by&patient_id` | payments:read | each row adds `refunded` (sum of the refund rows linked to it; `0.00` on a refund row) — the refundable amount is `amount − refunded` |
| `POST /payments/:id/refund` | payments:refund | `{ amount, reason }`; ≤ remaining refundable (422 `payment.refund_too_high`) |

## Insurer receivables

| Route | Permission | Notes |
|---|---|---|
| `GET /insurance-companies/:id/receivables` | invoices:read | invoices with `insurer_balance > 0`, ageing buckets, total; recorded as a sensitive read of the company (§17); the client's company picker lists inactive companies too. (*2026-10-08*, rule 20/22) Also the issued invoices (any status but draft/cancelled, `paid` included) with `insurer_balance < 0` — a credit due to the insurer, the row's `insurer_balance` stays signed; `{ company, invoices[], ageing, total, credit_due, net, currency }`: `ageing` and `total` sum the positive balances only, `credit_due` = Σ of the negative ones as a positive amount, `net` = `total − credit_due` (negative when the clinic owes the insurer more) |
| `POST /insurer-payments` | invoices:update | `{ insurance_company_id, amount, payment_date, method, reference_number?, allocations: [{ invoice_id, amount }] }`; Σ ≤ amount; each ≤ `insurer_balance` (so a credit row takes none: 422) |
| `GET /insurer-payments?insurance_company_id&from&to` | invoices:read | |

## Balance and summaries

| Route | Permission | Notes |
|---|---|---|
| `GET /patients/:id/balance` | invoices:read | `{ billed, paid, credits, outstanding, credit_due, insurer_pending, currency }` — (*2026-10-08*) `outstanding` and `insurer_pending` sum the positive balances only, `credit_due` = Σ of the negative patient balances (rule 20) as a positive amount; the hub summary's `balance` is the same object; **replaces** 021's placeholder route (`patients:read`, `{ total_billed, total_paid, outstanding, currency, pending_module }`) — the grant change is in the §20 replay and auth matrix |
| `GET /patients/:id/outstanding` | invoices:read | issued/partially_paid/overdue invoices with balance (new — no route existed) |
| `GET /patients/:id/credit-notes` | invoices:read | `{ items[], total }` — the credit notes of the patient's invoices, newest first, each with `invoice_id` and `invoice_number` (the hub's *Billing* tab); doctors (summary) get none. Balance, outstanding and credit notes are recorded as sensitive reads of the patient (§17) |
| `GET /billing/cash-summary?date&branch_id` | payments:read | totals by method and receiver; refunds listed separately |
| `GET /billing/visits-to-invoice?state&reason&provider_id&from&to&skip&take` (*2026-10-08*) | invoices:read | rule 27: `state` = `not_invoiced` (default; completed, no live invoice, no reason, completed since the billing migration) / `no_charge` (a reason, no live invoice; `reason` filter) / `stale_draft` (live draft created on a local day more than 2 days ago); `from`/`to` on the encounter date; organisation-wide, doctors (summary) their own visits whatever `provider_id` says; `{ state, items[], total, skip, take }`, each item `{ encounter_id, encounter_number, encounter_date, completed_at, visit_category, patient{…, status}, provider, state, reason, note, no_charge_by, no_charge_at, invoice: { id, invoice_number, status, created_at, total } \| null }`; a list — not recorded as a read (like `GET /invoices`) |
| `GET /billing/provider-income?provider_id&from&to` | invoices:read | doctors: own only (403 others); `{ provider, providers[], from, to, currency, billed, collected, by_day[], by_service[] }`; no `provider_id` = the caller when a provider, else `provider: null` with the picker's `providers[]` and zero figures; a `by_service` row of consultation lines carries `visit_category` (the client names it in its language); `providers[]` also feeds the invoice list's doctor filter (the accounts desk has no Appointments Read) |
| `POST /report-events` (021, clinical-exchange module) | read of subject | kinds `invoice`, `receipt`, `credit_note`, `statement` added to `REPORT_KINDS` / `REPORT_KIND_PERMISSION` (`invoices:read`; `receipt` → `payments:read`); `patient_id` stays required |

## Changed (021 surfaces)

- `GET /patients/:id/summary` adds `balance` — a summary source registered by billing (`registerSummarySource`,
  permission `invoices:read`; doctors summary only).
- `GET /appointments/today` cards add `invoice: { id, status, patient_balance } | null` — a card field registered by
  billing (`registerTodayCardField`); the seam has no permission field, so `load` returns nothing without
  `invoices:read` and the card keeps `null`.
- `POST /encounters/:id/complete` response adds `invoice_id` (the automatic draft) when created — the merged result
  of the `onEncounterCompleted` hooks. (*2026-10-08*, rule 27) `invoice_id` only when a live invoice stands for the visit
  (no empty draft when nothing is billable); the response also carries the visit's `no_charge_reason`, `no_charge_note`,
  `no_charge_by`, `no_charge_at` as billing left them and `billing_state: { state, reason, invoice_id?, invoice_status? }`.
  The columns sit at the top level so the completion's own audit entry records a reason set or cleared (one entry).
  A re-completion that leaves a visit-only draft with nothing to bill cancels it (`cancellation_reason`
  `invoice.nothing_to_bill`, one invoice update entry).
- `GET /appointments/today` cards add (*2026-10-08*) `billing_state: { state, reason, plan_invoice_id? } | null` for
  completed visits — `plan_invoice_id` is the live invoice that already bills a `covered_by_plan` visit's work; filled
  only with `invoices:read`, like `invoice`.
- Procedure save responses add `billing.credit_note_suggested` to their existing `warnings` array (a billing
  `beforeProcedureSave` handler) when the save cancels a procedure that is on an issued invoice.
- Login / session restore: `user.organization` adds `currency` (the client's money formatter).
