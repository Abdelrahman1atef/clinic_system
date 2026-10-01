# Research: Billing and Payments (022)

Decisions R1–R14. MVP v1.17 (`917406f`) holds the rules; this file records how they are built. Code facts from the
021 survey: `services` is a read-only module (`server/src/modules/service/*`, "write routes belong to billing"),
`Service` has `price`, free-text `status`, no category/code/name_ar (`schema.prisma` model Service); procedures snapshot
`unit_price`, `quantity`, `discount`, `total_price` with status completed/cancelled; plans hold `final_price` per
planned procedure; `nextSequence(org, name)` (`shared/sequence.ts`) increments outside any transaction; the patient
balance is a placeholder (`patient.service.ts:209`); §20 billing rows already exist in `config/permissions.ts:79-86`.

### R1 — One migration, money in cents

- **Decision**: one migration `<ts>_billing` (schema in data-model.md). All money math happens in integer **cents** in
  a pure module `server/src/shared/billing-math.ts` (`lineShares`, `taxOf`, `invoiceTotals`, `statusOf`), stored as
  `Decimal(12,2)`; client mirror `client/src/components/billing/math.ts` for live draft totals, both checked by
  `tests/fixtures/billing-reference.json` (cash, discount, insurance, medication, expired card, citizen exemption,
  VAT-exempt line, rounding cent, credit notes, refunds).
- **Rationale**: SC-002 to the cent; floats (`roundMoney`) are unsafe for shares that must sum exactly.

### R2 — Service catalogue

- **Decision**: extend the existing `service` module with write routes (create, update, deactivate) and a new
  `service-category` module. `Service.price` is renamed to `default_price` in the migration (`@map` kept for zero-risk
  reads is rejected — constitution I wants spec names); `status` becomes enum `ServiceStatus` (active/inactive) with a
  data step mapping existing text (`'active'` → active, anything else → inactive) — retiring the constitution's Known
  drift item. Categories are organisation-scoped; services stay branch-scoped (MVP), code unique per organisation via
  a partial unique index on `(organization_id, code)` maintained through a denormalised `organization_id` column.

### R3 — Billing settings and provider fees

- **Decision**: organisation columns (data-model) behind `GET/PUT /billing-settings` (Services Read / Write, so Owner
  and Admin — the owner's "owner and manager" decision) and `PUT /users/:id/fees` (Services Write, providers only).
  Fee resolution `consultationFee(provider, category, settings)` lives in `billing-math.ts`.

### R4 — Automatic draft on completion

- **Decision**: a new clinical hook `onEncounterCompleted` in `shared/clinical-hooks.ts`, called by
  `completeEncounter` (`encounter.service.ts:259`) after the encounter transaction commits; the billing module
  registers it and prepares the draft in its own transaction (so a billing failure never rolls back the clinical
  completion — spec FR-005a). Idempotent: a unique partial index `invoices(encounter_id) WHERE status <> 'cancelled'`
  makes concurrent creation return the existing invoice (catch the unique violation, re-read). Re-completion after a
  reopen refreshes a draft's lines.
- **Alternatives**: same transaction as completion (rejected: billing errors would block clinical work).

### R5 — Building lines and the coverage snapshot

- **Decision**: `billing.service.prepareFromEncounter(encounterId)` reads the encounter (provider, category, completed
  procedures with service `line_kind`/`vat_exempt`), excludes procedures on another non-cancelled invoice line
  (`invoice_items.procedure_id`) or whose `planned_procedure_id` is on a plan invoice, reads the coverage current on
  the encounter day through a coverage read helper (021 `patient.coverage.service`), the patient's nationality and
  the branch country, and writes lines with shares and tax computed by `billing-math.ts`. Drafts recompute on every
  line change (`PUT /invoice-items/:id`, `POST /invoices/:id/items`, `DELETE /invoice-items/:id`) and on
  `POST /invoices/:id/refresh` (coverage/fees re-read while draft).

### R6 — Numbering without gaps

- **Decision**: add `nextSequenceTx(tx, org, name)` to `shared/sequence.ts` (same UPSERT through the transaction
  client) and use it inside the issue / payment / credit-note / insurer-payment transactions with names
  `invoice:YYYY`, `payment`, `credit_note:YYYY`, `insurer_payment`; a rolled-back transaction rolls back the
  increment, so numbers have no gaps (SC-003). Year from the organisation time zone.

### R7 — State machine

- **Decision**: `invoice.constants.ts` `INVOICE_TRANSITIONS` for user actions (issue, cancel) and `statusOf()` in
  `billing-math.ts` for money-driven status (payment, refund, credit, overdue). Overdue applied lazily on read/list
  (`markOverdue` before returning) and by a daily BullMQ repeatable job `billing:overdue` (the queue infrastructure of
  004). Exhaustive transition tests (constitution IX).

### R8 — Payments, refunds, credit notes

- **Decision**: `payment` module: `POST /invoices/:id/payments` (lock the invoice row `FOR UPDATE`, check
  `patient_balance`), `POST /payments/:id/refund` (refund row, reason, check remaining refundable). `credit-note`
  inside the invoice module: `POST /invoices/:id/credit-notes` with `procedure_id` (line amounts) or explicit amounts;
  `procedure` cancellation on an issued invoice returns `billing.credit_note_suggested` in the procedure response
  (via the existing `onProcedureSaved` hook), and the client offers *Create credit note*.

### R9 — Plan invoices

- **Decision**: `POST /treatment-plans/:id/invoices { scope: 'plan'|'phase'|'items', phase_id?, planned_procedure_ids? }`
  in the billing module reading plan data through the treatment-plan service (read helper); lines carry
  `planned_procedure_id`; the plan summary (`treatment-plan` module) adds `billed`, `paid`, `remaining` through a
  registered summary function (billing registers, plan reads — no reverse import).

### R10 — Insurer receivables

- **Decision**: `insurer-payment` module: receivables per company (`GET /insurance-companies/:id/receivables` — issued
  invoices with `insurer_balance > 0`, ageing buckets 0–30/31–60/61–90/90+), `POST /insurer-payments` with
  `allocations[]` in one transaction (lock each invoice, check each `insurer_balance`, sum ≤ amount).

### R11 — Balance, summaries and 021's places

- **Decision**: `GET /patients/:id/balance` and `/outstanding` implemented in billing and exposed through the patient
  routes (replacing the placeholder at `patient.service.ts:209`); 021's summary registry gets a `balance` source
  (Invoices Read; doctors summary only), shown in the hub header, pre-visit card and Overview; a new hub tab *Billing*
  (Invoices Read) lists invoices, payments, credit notes; booking dialog warns from the summary. `GET
  /billing/cash-summary` and `GET /billing/provider-income` (doctor own scope via Invoices Read `(b)`/summary
  qualifier: doctors forced to `provider_id = self`). 021's *Next steps* *Create invoice* becomes *Open invoice*
  (automatic draft); dashboard *Done* cards get *Open invoice* / *Record payment*; doctor card *My income* opens
  `pages/MyIncome.tsx`.

### R12 — PDFs

- **Decision**: reuse 021's lazy `@react-pdf/renderer` pipeline (`client/src/reports/`): `InvoiceReport`,
  `ReceiptReport`, `CreditNoteReport`, `StatementReport`, with the organisation logo (021 image endpoint), tax number,
  bilingual labels, Arabic RTL layout, amounts with the organisation currency; each print posts a `report-event`
  (021) with kinds `invoice`, `receipt`, `credit_note`, `statement`. E-invoicing QR (ZATCA) is out of scope.

### R13 — Permissions and audit

- **Decision**: no new resources — existing `services`, `invoices`, `payments` rows (§20) cover every route; doctor
  `invoices:read` is `summary`, enforced in the service (only their own encounters' totals, no payment detail). Audit
  registry entries for `services`, `service-categories`, `invoices` (+ nested items, credit notes), `payments`,
  `insurer-payments`, `billing-settings`; the automatic draft is a service-recorded `create` attributed to the
  completing provider.

### R14 — UI

- **Decision**: pages `Invoices.tsx` (list + filters: status, date, patient, provider, insurer, overdue),
  `Invoice.tsx` (detail/draft editor: lines table with shares, coverage banner, warnings, *Issue*, *Cancel*,
  *Payments*, *Credit notes*, *Print*), `Payments.tsx`, `AdminServices.tsx` (services + categories),
  `AdminBillingSettings.tsx` (settings + provider fees), `InsurerReceivables.tsx`, `CashSummary.tsx`, `MyIncome.tsx`;
  dialogs `PaymentDialog`, `RefundDialog`, `CreditNoteDialog`, `InsurerPaymentDialog`, `PlanInvoiceDialog`; hub tab
  `BillingTab`. Sidebar group *Billing* (Invoices, Payments, Receivables, Cash summary) by permission. All kit
  components; amounts formatted with the organisation currency and `money()`.
