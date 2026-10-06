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
| `POST /encounters/:id/invoice` | invoices:create | completed encounter; returns the existing non-cancelled invoice (200) or a new draft (201); 409 `invoice.encounter_not_completed` |
| `POST /treatment-plans/:id/invoices` | invoices:create | `{ scope: 'plan'\|'phase'\|'items', phase_id?, planned_procedure_ids? }`; plan accepted / in_progress / completed (409 otherwise); already-invoiced items skipped and listed in `skipped[]` |
| `GET /treatment-plans/:id/invoices` | invoices:read | `{ invoices[], billed, paid, remaining, currency }` for the plan page (doctors: summary figures only); billing router mounted before the treatment-plan router |
| `POST /invoices` | invoices:create | manual draft `{ patient_id, items[] }` |

Every new invoice (manual, visit or plan) for a patient whose status is not `active` is refused with 409
`errors.patient_inactive` (the existing key encounters use); the automatic draft is skipped and logged. Payments,
refunds and credit notes on existing invoices stay allowed.

| Route | Permission | Notes |
|---|---|---|
| `GET /invoices?status&from&to&patient_id&provider_id&insurance_company_id&overdue&page` | invoices:read | doctors: own encounters, summary fields only |
| `GET /invoices/:id` | invoices:read | lines, shares, coverage snapshot, warnings (`billing.card_expired`, `billing.no_nationality`), payments, credit notes |
| `PUT /invoices/:id` | invoices:update (draft) | `due_date`, `notes`, invoice discount |
| `POST /invoices/:id/items`, `PUT /invoice-items/:id`, `DELETE /invoice-items/:id` | invoices:update (draft) | recompute totals; discount ≤ line (422 `invoice.discount_too_high`) |
| `POST /invoices/:id/refresh` | invoices:update (draft) | re-read coverage, fees and encounter lines |
| `POST /invoices/:id/issue` | invoices:update | number `INV-YYYY-00001` (year in the organisation time zone, restarting at 00001), due date, freeze; total 0 → paid; no confirmation step in the UI (the draft review is the check) |
| `POST /invoices/:id/cancel` | invoices:update | `{ reason }`; 409 `invoice.has_payments` |
| `POST /invoices/:id/credit-notes`, `GET` | invoices:update / read | `{ reason, procedure_id? \| patient_amount?, insurer_amount? }`; ≤ remaining per share |

## Payments

| Route | Permission | Notes |
|---|---|---|
| `POST /invoices/:id/payments` | payments:create | `{ amount, payment_method, payment_date?, reference_number?, notes? }`; `payment_method` one of `cash`, `card`, `bank_transfer`, `other` (`insurance` refused — insurer payments); ≤ `patient_balance` (422 `payment.exceeds_balance`); invoice issued/partially_paid/overdue (409 otherwise) |
| `GET /payments?from&to&method&received_by&patient_id` | payments:read | |
| `POST /payments/:id/refund` | payments:refund | `{ amount, reason }`; ≤ remaining refundable (422 `payment.refund_too_high`) |

## Insurer receivables

| Route | Permission | Notes |
|---|---|---|
| `GET /insurance-companies/:id/receivables` | invoices:read | invoices with `insurer_balance > 0`, ageing buckets, total |
| `POST /insurer-payments` | invoices:update | `{ insurance_company_id, amount, payment_date, method, reference_number?, allocations: [{ invoice_id, amount }] }`; Σ ≤ amount; each ≤ `insurer_balance` |
| `GET /insurer-payments?insurance_company_id&from&to` | invoices:read | |

## Balance and summaries

| Route | Permission | Notes |
|---|---|---|
| `GET /patients/:id/balance` | invoices:read | `{ billed, paid, credits, outstanding, insurer_pending, currency }`; **replaces** 021's placeholder route (`patients:read`, `{ total_billed, total_paid, outstanding, currency, pending_module }`) — the grant change is in the §20 replay and auth matrix |
| `GET /patients/:id/outstanding` | invoices:read | issued/partially_paid/overdue invoices with balance (new — no route existed) |
| `GET /billing/cash-summary?date&branch_id` | payments:read | totals by method and receiver; refunds listed separately |
| `GET /billing/provider-income?provider_id&from&to` | invoices:read | doctors: own only (403 others); `{ billed, collected, by_day[], by_service[] }` |
| `POST /report-events` (021, clinical-exchange module) | read of subject | kinds `invoice`, `receipt`, `credit_note`, `statement` added to `REPORT_KINDS` / `REPORT_KIND_PERMISSION` (`invoices:read`; `receipt` → `payments:read`); `patient_id` stays required |

## Changed (021 surfaces)

- `GET /patients/:id/summary` adds `balance` — a summary source registered by billing (`registerSummarySource`,
  permission `invoices:read`; doctors summary only).
- `GET /appointments/today` cards add `invoice: { id, status, patient_balance } | null` — a card field registered by
  billing (`registerTodayCardField`); the seam has no permission field, so `load` returns nothing without
  `invoices:read` and the card keeps `null`.
- `POST /encounters/:id/complete` response adds `invoice_id` (the automatic draft) when created — the merged result
  of the `onEncounterCompleted` hooks.
- Procedure save responses add `billing.credit_note_suggested` to their existing `warnings` array (a billing
  `beforeProcedureSave` handler) when the save cancels a procedure that is on an issued invoice.
- Login / session restore: `user.organization` adds `currency` (the client's money formatter).
