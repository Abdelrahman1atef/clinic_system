# API contract (037)

All under `/api/v1`, JWT, envelope of `utils/response.ts`; errors `{ success: false, error: { key, message, fields? } }`.

## `POST /appointments/:appointmentId/invoice` — the check-in invoice (new)

- **Grant**: Invoices Create. **Audit**: self-audited sub-path — `create` of the invoice (status draft, patient,
  `appointment_id`) or `read` when an existing one is returned.
- **Body**: none.
- **201** `{ invoice: InvoiceDetail, created: true }` — a draft with `appointment_id`, `encounter_id: null`, one line
  `line_kind: 'consultation'`; **200** `{ invoice, created: false }` — the live one.
- **404** `errors.appointment_not_found` (not the organisation's); **409** `invoice.appointment_not_billable` (status
  cancelled / no-show / completed, or not today); **409** `invoice.visit_already_invoiced` (its visit has a live invoice
  with a consultation line); **409** `errors.patient_inactive`; **422** `invoice.no_consultation_fee` (fee 0).

## Changed reads

- `InvoiceSummary` / `InvoiceDetail` + `appointment_id`, `appointment: { id, start_time, provider } | null`;
  `provider` = attribution (encounter → plan → appointment).
- `GET /invoices` (summary scope) and `GET /invoices/:id`, `GET /patients/:id/outstanding`: a doctor's rows are those
  attributed to them; `provider_id` filter follows attribution.
- `GET /treatment-plans/:id/invoices`: a doctor (summary) gets the plan's invoices when the plan is theirs (summary
  rows, no payments).
- `GET /appointments/visit-category` + `consultation_fee` (string, `"0.00"` when nothing to collect).
- `GET /appointments/today` card fields: `checkin_invoice: { id, status, patient_balance? } | null` (Invoices Read;
  no `patient_balance` for summary), `consultation_fee: string | null` (Invoices Create holders), `invoice` /
  `billing_state` fall back to the check-in invoice for a completed visit without its own.
- `POST /encounters/:id/complete` billing part: with a live check-in invoice and nothing else billable →
  `invoice_id` = the check-in invoice, `billing_state.state = 'invoiced'`, no reason.
- `GET /billing/visits-to-invoice`: `not_invoiced` excludes visits whose appointment has a live check-in invoice.

## Changed writes

- `PUT /invoices/:id`, `POST /invoices/:id/items`, `PUT /invoice-items/:id`: a changed invoice discount
  (`discount_type` / `discount_amount`) or a line `discount` different from the stored one (or > 0 on a new line) needs
  Invoices Discount → **403** `errors.forbidden`; over `max_discount_pct` without Services Write → **422**
  `invoice.discount_over_max` (field `discount_amount`, `params.max`).
- `GET` / `PUT /billing-settings` + `max_discount_pct` (number 0–100 or null).
- `POST` / `PUT /patients` + `national_id_type` (`national_id` / `iqama` / `passport` / `border_number` / null).
- `PUT /patients/:id/coverage` + optional `national_id`, `national_id_type`; `file_type: 'insurance'` without both on
  the patient or in the body → **422** `coverage.id_required` (fields `national_id`, `national_id_type`).

## Permission catalogue

- New row `invoices:discount` (§20 (d)); `GET /permissions` lists it; Roles shows it under Invoices.
