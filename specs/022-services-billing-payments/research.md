# Research: Billing and Payments (022)

Decisions R1–R14. MVP v1.17 (`917406f`) holds the rules; this file records how they are built.

**Revision 2026-10-06** — re-checked against 021 *as implemented* (merged into `master` and into this branch on
2026-10-06; the first version of this file was written against 021's plan). Code facts now:

- `services` is still a read-only module (`service.routes.ts:12`, one `GET /`); `Service` (`schema.prisma:638`) has
  `branch_id`, `name`, `duration`, `price Decimal(10,2)`, free-text `status`, `dental_kind`, `created_at` — no
  `updated_at`, no `organization_id`; `service.seed.ts` (`DEFAULT_SERVICES`) seeds rows the data step must cover.
- `nextSequence(organization_id, name)` (`shared/sequence.ts:8`) runs on the global client, no transaction variant.
- `completeEncounter` (`encounter.service.ts:354`) runs **no transaction**: `repo.update` → `setPatientLastVisit` →
  appointment transition → `invalidatePatient`. Clinical hooks (`clinical-hooks.ts:85-91`): `onEncounterOpened`,
  `beforeProcedureSave` (returns `ProcedureDerivations`, whose `warnings` reach the response through `withWarnings`,
  `encounter.service.ts:89`), `onProcedureSaved` (returns `void`), `onEncounterCancelled`. Procedures on a completed
  visit are refused by `assertEditable` (`:110`) until the visit is reopened.
- The balance placeholder is `patient.service.ts:263-266` behind **`patients:read`** (`patient.routes.ts:37`); there is
  no `/outstanding` route; the client keeps a matching `Balance` type with `pending_module` (`api/patients.ts:335,392`).
- 021 seams: hub summary `registerSummarySource({ key, permission, load })` (`patient/patient.summary.ts:30`, scope
  via `scopeOf`); Today board `registerTodayCardField({ key, fallback, load })` (`appointment/appointment.today.ts:50`,
  **no permission field**); alerts `registerAlertSource` (`user/user.alerts.ts`). The treatment-plan detail
  (`serializeDetail`, `treatment-plan.service.ts:78`) has **no** registry; `getPlan(id, actor)` (`:248`) reads a plan.
- Coverage (021): `FileType` `cash | discount | insurance`; `insurance_companies` (`is_active`);
  `patient_coverages` (`discount_pct`, `insurance_company_id`, `card_expiry`, `copay_pct`, `medication_copay_pct`,
  `is_current`, `valid_from`, `valid_to`); only `currentCoverage(patientId, org)` and `coverageHistory` exist
  (`patient.coverage.service.ts:111`) plus `coverageStatus(cardExpiry, day)` in `shared/coverage.ts` — **no
  coverage-on-a-date read**. Coverage routes use `patients:read/update`.
- `Encounter.visit_category` (`new_consultation | follow_up`) is fixed at creation (`shared/visit-category.ts`);
  `Organization.follow_up_window_days` (default 14); *Treatment finished* = `Encounter.case_closed`.
- Organisation: `currency` (default `SAR`), `tax_id` (the tax number), `logo` (storage key, `GET
  /organizations/:id/logo`); **no country** — `Branch.country` (default `SA`); `Patient.nationality` `Char(2)` nullable.
- Report events live in the **clinical-exchange** module (`POST /report-events`, `app.ts:104`): `REPORT_KINDS` and
  `REPORT_KIND_PERMISSION` are TypeScript constants (`clinical-exchange.constants.ts:6,30`, no DB enum),
  `patient_id` required.
- Audit registry (`audit.registry.ts:35-105`): `model` is a closed union (`:12-15`); `services` has **no** entry.
- BullMQ 6: the audit queue/worker (`audit.queue.ts`, started in `server.ts:39`) is the only one; **no repeatable job
  exists yet**.
- Users: no fee columns; providers are `User.is_provider` (`assertProvider`, `encounter.service.ts:105`).
- §20 billing rows (`config/permissions.ts:93-100`) unchanged; 021 added `insurance_companies:read/write`.
- Plans hold `final_price` per planned procedure; procedures snapshot `unit_price`, `quantity`, `discount`,
  `total_price`, status completed/cancelled.
- Client: no `money()` formatter (ad-hoc `toFixed(2)`); the login payload's `user.organization` (`api/auth.ts:29`)
  has no `currency`; no `Tooltip` in the kit (`Popover` exists); `api/services.ts` is read-only (`price`, `status`).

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
  `service.seed.ts` (`DEFAULT_SERVICES`) and every reader of `price` (`api/services.ts`, `ProcedureDialog`,
  `PlannedProcedureDialog`, plan and procedure services) move to `default_price` in the same task.

### R3 — Billing settings and provider fees

- **Decision**: organisation columns (data-model) behind `GET/PUT /billing-settings` (Services Read / Write, so Owner
  and Admin — the owner's "owner and manager" decision) and `PUT /users/:id/fees` (Services Write, providers only —
  `User.is_provider`, 422 `user.not_provider` otherwise).
  Fee resolution `consultationFee(provider, category, settings)` lives in `billing-math.ts`. `GET /billing-settings`
  also returns the organisation's `currency` and `tax_id` and the caller's branch `country` (the organisation has no
  country; the citizen exemption compares the patient's `nationality` with `Branch.country`, MVP rule 15).

### R4 — Automatic draft on completion

- **Decision**: a new clinical hook `onEncounterCompleted` in `shared/clinical-hooks.ts`, run by
  `runEncounterCompleted(ctx)` from `completeEncounter` (`encounter.service.ts:354`) after the status update and the
  appointment transition (before `invalidatePatient`, ≈ `:369`). `completeEncounter` has no transaction, so "after
  commit" means after `repo.update` returned. The runner awaits each handler, logs and swallows any error (as
  `runEncounterOpened` does) and returns the merged result object of the handlers (`{ invoice_id }` from billing),
  which `completeEncounter` spreads into its response — the encounter module never imports billing. Billing prepares
  the draft in its own transaction, so a billing failure never undoes the completion (spec FR-005a). Idempotent: a
  unique partial index `invoices(encounter_id) WHERE status <> 'cancelled'` makes concurrent creation return the
  existing invoice (catch the unique violation, re-read). Re-completion after a reopen refreshes a draft's lines.
- **Alternatives**: one transaction around completion and the draft (rejected: there is no completion transaction to
  join, and billing errors would block clinical work).

### R5 — Building lines and the coverage snapshot

- **Decision**: `billing.service.prepareFromEncounter(encounterId)` reads the encounter (provider, category, completed
  procedures with service `line_kind`/`vat_exempt`), excludes procedures on another non-cancelled invoice line
  (`invoice_items.procedure_id`) or whose `planned_procedure_id` is on a plan invoice, reads the coverage on the
  encounter day through a **new** read `coverageOn(patientId, organizationId, day)` added to 021's
  `patient.coverage.service.ts` (repository `findOn`: `valid_from ≤ day AND (valid_to IS NULL OR valid_to > day)`,
  newest `created_at` first — a same-day replacement leaves a row with `valid_from = valid_to = day`, which the
  half-open range skips), expiry through `coverageStatus(card_expiry, day)` (`shared/coverage.ts`), the patient's
  `nationality` and `Branch.country`, and writes lines with shares and tax computed by `billing-math.ts`. Drafts recompute on every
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
  (`markOverdue` before returning) and by a daily BullMQ job `billing:overdue`. It is the **first repeatable job** in
  the codebase: `modules/billing/billing.queue.ts` creates the queue (`queueName('billing')`, `queueConnection` from
  `shared/queue.ts`), registers the schedule with `upsertJobScheduler('billing:overdue', { pattern: '5 * * * *' })`
  — hourly, because organisations may sit in different time zones — and starts a worker calling `markOverdue()`,
  which compares `due_date` with each organisation's local date (`Organization.timezone`, default `Asia/Riyadh`);
  `server.ts` starts it next to the audit worker and closes both on shutdown. Jest never starts it (`app.ts` only);
  tests call `markOverdue` directly. Exhaustive transition tests (constitution IX).

### R8 — Payments, refunds, credit notes

- **Decision**: `payment` module: `POST /invoices/:id/payments` (lock the invoice row `FOR UPDATE`, check
  `patient_balance`), `POST /payments/:id/refund` (refund row, reason, check remaining refundable). `credit-note`
  inside the invoice module: `POST /invoices/:id/credit-notes` with `procedure_id` (line amounts) or explicit amounts.
  Billing registers a `beforeProcedureSave` handler: when the save moves a procedure to `cancelled` and the procedure
  is on a line of an issued (not cancelled) invoice, it returns `{ warnings: ['billing.credit_note_suggested'] }`;
  the warning reaches the procedure response through the existing `withWarnings` (`encounter.service.ts:89`) and the
  client offers *Create credit note*. (`onProcedureSaved` returns `void` and cannot add to the response.) Procedures
  of a completed visit can only change after a reopen (`assertEditable`), so this happens on a reopened visit whose
  invoice was already issued.

### R9 — Plan invoices

- **Decision**: `POST /treatment-plans/:id/invoices { scope: 'plan'|'phase'|'items', phase_id?, planned_procedure_ids? }`
  in the billing module reading plan data through `treatmentPlanService.getPlan(id, actor)`
  (`treatment-plan.service.ts:248`); lines carry `planned_procedure_id`. The plan's billed / paid / remaining come
  from `GET /treatment-plans/:id/invoices` (Invoices Read) in the billing module — `{ invoices[], billed, paid,
  remaining, currency }` — mounted before the treatment-plan router (as 020 mounted its intake routes), which the plan
  page calls when `can('invoices','read')`. 021 left no registry in the plan detail; a GET in billing needs no new
  seam and carries its own permission (the plan's readers include assistants, who must not see money).

### R10 — Insurer receivables

- **Decision**: `insurer-payment` module: receivables per company (`GET /insurance-companies/:id/receivables` — issued
  invoices with `insurer_balance > 0`, ageing buckets 0–30/31–60/61–90/90+), `POST /insurer-payments` with
  `allocations[]` in one transaction (lock each invoice, check each `insurer_balance`, sum ≤ amount).

### R11 — Balance, summaries and 021's places

- **Decision**:
  - **Balance routes**: `GET /patients/:id/balance` and `GET /patients/:id/outstanding` live in billing
    (`patientBillingRoutes`, mounted before the patient router); the placeholder route (`patient.routes.ts:37`,
    `patients:read`) and service (`patient.service.ts:263-266`) are removed. The permission becomes **Invoices Read**
    (MVP rule 24) — a §20 replay and auth-matrix change; the placeholder assertion in
    `tests/patients/timeline-duplicates.test.ts:116` and the client `Balance` type (`api/patients.ts:335,392`,
    `pending_module`) are replaced.
  - **Hub summary**: billing registers `registerSummarySource({ key: 'balance', permission: 'invoices:read', load })`;
    the doctor's `summary` scope sees the same totals (no payment rows). Client `PatientSummary.balance` feeds the hub
    header chip (`PatientHubHeader.tsx:325` slot) and a **new** Overview card (`hub/OverviewTab.tsx` reserved no
    place); a new hub tab `billing` (`hub/hubTabs.ts` `HUB_TABS` + `GRANTED` → `invoices:read`, a `TabPanel` in
    `PatientHub.tsx`) lists invoices, payments and credit notes.
  - **Pre-visit card**: `PreVisitPanel.tsx` reads its own data (not the summary), so it calls
    `GET /patients/:id/balance` when `can('invoices','read')` and passes `balance` to `PatientCard.tsx` (`:52` slot).
  - **Booking**: `BookAppointmentDialog.tsx` reads the balance once a patient is picked (when allowed) and shows an
    `Alert` beside its existing warnings (`:300-312`); it never blocks.
  - **Today board**: billing registers `registerTodayCardField({ key: 'invoice', fallback: null, load })`; the seam
    has no permission field, so `load` checks `invoices:read` through `permissionService.effectivePermissions` and
    returns an empty map without it. `TodayCard.tsx` (completed cards, actions `:170-209` — the *Done* group of
    `TodayBoard.tsx:84`, not a separate component) shows the invoice status chip, *Open invoice* / *Create invoice*
    and *Record payment*.
  - **Visit page**: `NextStepsPanel.tsx` (`:56` slot) is shown only right after *Complete visit*
    (`justCompleted.ts`), so it offers *Open invoice* from the completion response's `invoice_id`; the visit
    `PageHeader` actions (`pages/Encounter.tsx:516-520`) offer *Open invoice* / *Create invoice* on any completed visit.
  - **Doctor card**: `components/dashboard/MyCard.tsx` (comment `:11-12`; not `patients/DoctorCard.tsx`) gets *My
    income* → `/billing/income` for providers with `invoices:read`.
  - `GET /billing/cash-summary` and `GET /billing/provider-income` (doctor own scope via the Invoices Read `summary`
    qualifier: doctors forced to `provider_id = self`).

### R12 — PDFs

- **Decision**: reuse 021's lazy `@react-pdf/renderer` pipeline (`client/src/reports/`: `ReportDocument.tsx`,
  `pdf.ts` `renderPdfBlob`, `fonts.ts`, `builders.ts`/`sections.ts`; entry `components/reports/ReportMenu.tsx` —
  Print / Save PDF / Save to documents, posting `POST /report-events` first): `InvoiceReport`, `ReceiptReport`,
  `CreditNoteReport`, `StatementReport`. Two pipeline changes: (1) `ReportDocument` gets an optional organisation
  header (`name` / `name_ar`, logo as a data URL converted from `organizationsApi.fetchLogo`'s blob, `tax_id`) —
  today it takes a patient header only; (2) the kinds `invoice`, `receipt`, `credit_note`, `statement` are added to
  `REPORT_KINDS` / `REPORT_KIND_PERMISSION` in `server/src/modules/clinical-exchange/clinical-exchange.constants.ts`
  (`invoices:read`; `receipt` → `payments:read`) and to the client union (`api/report-events.ts:4`). The daily cash
  summary has no patient (`ReportMenu` requires `patientId`) and holds totals only: it prints through `renderPdfBlob`
  directly, with no report event. Bilingual labels, Arabic RTL layout, amounts with the organisation currency.
  E-invoicing QR (ZATCA) is out of scope.

### R13 — Permissions and audit

- **Decision**: no new resources — existing `services`, `invoices`, `payments` rows (§20) cover every route; doctor
  `invoices:read` is `summary`, enforced in the service (only their own encounters' totals, no payment detail). Audit
  registry entries (`audit.registry.ts`, whose closed `model` union `:12-15` is widened with the new delegates) for
  `services` (none exists today), `service-categories`, `invoices` (+ nested items, credit notes), `invoice-items`,
  `payments`, `insurer-payments`, `billing-settings`, `users/:id/fees`; the automatic draft is a service-recorded
  `create` attributed to the completing provider (listed with the self-audited entity types, `:113`). The balance
  route moving from `patients:read` to `invoices:read` (R11) is the only change to an existing route's grant.

### R14 — UI

- **Decision**: pages `Invoices.tsx` (list + filters: status, date, patient, provider, insurer, overdue),
  `Invoice.tsx` (detail/draft editor: lines table with shares, coverage banner, warnings, *Issue*, *Cancel*,
  *Payments*, *Credit notes*, *Print*), `Payments.tsx`, `AdminServices.tsx` (services + categories),
  `AdminBillingSettings.tsx` (settings + provider fees), `InsurerReceivables.tsx`, `CashSummary.tsx`, `MyIncome.tsx`;
  dialogs `PaymentDialog`, `RefundDialog`, `CreditNoteDialog`, `InsurerPaymentDialog`, `PlanInvoiceDialog`; hub tab
  `BillingTab`. Sidebar section `nav.billing` in `layout/navigation.ts` `NAV_SECTIONS` (Invoices, Payments,
  Receivables, Cash summary), items gated by `permissions`. Routes lazy behind `RequirePermission` in `App.tsx`. All
  kit components; insurer pending in the header chip opens a `Popover` (the kit has no tooltip).
- **Money on the client**: there is no formatter today, so a new `client/src/utils/money.ts`
  `formatMoney(amount, currency, language)` (`Intl.NumberFormat`, 2 decimals, interface-language digits) is used by
  every billing view; the existing ad-hoc `toFixed(2)` places are left alone. The currency comes from the login /
  restore payload: the server adds `currency` to `user.organization` (client type `api/auth.ts:29`), so no page needs
  an extra request.
