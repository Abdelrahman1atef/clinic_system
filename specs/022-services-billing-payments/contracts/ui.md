# UI Contract: 022

Kit components only, token classes, logical properties, `t()` keys in `en` and `ar`, amounts with the new
`formatMoney(amount, currency, language)` (`client/src/utils/money.ts`) and the organisation currency from the login
payload (`user.organization.currency`), digits per interface language. Actions shown only when `can()` allows.

## Pages

| Page | Route | Content |
|---|---|---|
| `Invoices.tsx` | `/billing/invoices` | `FilterBar` (status, dates, patient, provider, insurer, overdue), `Table` (number, date, patient, provider, total, patient balance, insurer balance, status `Badge`), `Pagination`; (*2026-10-08*) a `SegmentedControl` *Invoices* / *Visits to invoice* (`?view=visits`) — the second view is `components/billing/VisitsToInvoicePanel.tsx`: list `SegmentedControl` (*Not invoiced* default, *No charge* + reason `Select`, *Drafts not issued*), the page's doctor filter, `Table` (visit, date, patient, doctor, billing chip, note + who waived), per row *Create invoice* (`invoices:create`, opens the draft), *Mark no charge* on not-invoiced rows (`invoices:update`, `NoChargeDialog`), *Open* on a stale draft |
| `Invoice.tsx` | `/billing/invoices/:id` | header (number or *Draft*, status, patient link, visit/plan links), coverage banner (file type, company, %s, expired warning, citizen exemption note), lines `Table` (kind, description, tooth, qty, unit, discount, net, patient share, insurer share, VAT), totals card per share, actions *Add line*, *Refresh*, *Issue*, *Cancel*, *Record payment*, *Credit note*, *Print*; payments and credit notes lists. Draft actions (*Add line*, line edit / remove, *Edit details*, *Refresh*, *Issue*) need `invoices:create`; *Cancel* and *Credit note* `invoices:update`. A consultation line (no service) is named from the visit category in the interface language (`invoice.consultation_line.*`, the stored text as fallback), here, on the PDF and in *My income* |
| `Payments.tsx` | `/billing/payments` | list + filters; refund action |
| `InsurerReceivables.tsx` | `/billing/receivables` | company `Select`, ageing `StatsGrid`, invoices table, *Record insurer payment*; (*2026-10-08*) a negative insurer balance shows positive with a *Credit due* `Badge` (`components/billing/CreditDueAmount.tsx`), and when any exists the totals add *Credit due to the insurer* and *Net owed* / *Net credit due*; `InsurerPaymentDialog` lists owed rows only |
| `CashSummary.tsx` | `/billing/cash-summary` | date + branch, totals by method and receiver, *Print* (through `renderPdfBlob` directly — no patient, so no `ReportMenu` and no report event) |
| `MyIncome.tsx` | `/billing/income` | period presets (this month, last month, custom), billed / collected `StatCard`s, by-day and by-service tables; provider `Select` for Owner/Admin/Accountant |
| `AdminServices.tsx` | `/admin/services` | services table (code, names, category, price, duration, kind, VAT-exempt, status), add/edit `Modal`, categories tab |
| `AdminBillingSettings.tsx` | `/admin/billing` | settings form (VAT rate, citizen exemption `Toggle`, default fees, payment terms) + provider fees table |

## Dialogs

`PaymentDialog` (amount pre-filled with balance, method `SegmentedControl`, reference, receipt print after save),
`RefundDialog`, `CreditNoteDialog` (procedure `Select` or amounts per share), `InsurerPaymentDialog` (allocation table
with per-invoice amounts and remaining), `PlanInvoiceDialog` (scope `SegmentedControl`, phase `Select`, item
`Checkbox` list with already-invoiced items disabled — `invoiced_item_ids` of `GET /treatment-plans/:id/invoices`; after
*Create* the plan page says in a warning toast which items the server skipped, then opens the draft).

## 021 places (components as implemented, checked 2026-10-06)

- Hub header (`patients/hub/PatientHubHeader.tsx`, slot `:325`): balance chip (outstanding; insurer pending in a
  `Popover` — the kit has no tooltip) → *Billing* tab. Data: `PatientSummary.balance`.
- Hub Overview (`patients/hub/OverviewTab.tsx`): a new *Billing* card (021 reserved no place there).
- Hub tab `billing` (`hub/hubTabs.ts` `HUB_TABS` + `GRANTED` → `invoices:read`; `TabPanel` in `pages/PatientHub.tsx`):
  `components/billing/BillingTab.tsx` — invoices, payments, credit notes (`GET /patients/:id/credit-notes`, each row opens its invoice), *Create invoice* (manual draft for this
  patient, `invoices:create`, opens the new draft), *Record payment* (on each open invoice, `payments:create`),
  *Statement* print. Doctors (Invoices Read `summary`) see the totals and the invoice list without payment rows or
  actions. (*2026-10-08*, rule 20) A negative patient balance shows positive with a *Credit due* `Badge` in the invoice
  list; `balance.credit_due` > 0 adds a *Credit due to the patient* `StatCard`, a *Credit due* chip beside the header's
  balance chip, an Overview row and a statement line — `outstanding` stays the sum of what is owed.
- Pre-visit card (`patients/PatientCard.tsx`, slot `:52`): debt from a new `balance` prop; `PreVisitPanel.tsx` reads
  `GET /patients/:id/balance` when `can('invoices','read')`.
- Visit: `encounters/NextStepsPanel.tsx` (slot `:56`, shown only right after completion) → *Open invoice* from the
  completion response's `invoice_id`; visit `PageHeader` actions (`pages/Encounter.tsx`) → *Open invoice* / *Create
  invoice* on any completed visit (older visits included). (*2026-10-08*, rule 27) No `invoice_id` → no *Open invoice*:
  a no-charge visit gets the neutral header chip "No charge — free follow-up / covered by plan / waived" and, in *Next
  steps*, the hint "Did a procedure? Add it before leaving." with no invoice button (the header keeps a secondary *Create
  invoice*); a visit left not invoiced gets a warning chip *Not invoiced*, *Create invoice* in *Next steps* and, with
  `invoices:update`, *Mark no charge* in the header (`components/billing/NoChargeDialog.tsx`: a required reason, one
  dialog). The state is the completion's `billing_state`, else derived from the visit's live invoice and stored reason
  (`components/billing/visitBilling.ts`).
- Today board: `appointments/TodayCard.tsx`, completed cards (the *Done* group of `TodayBoard.tsx`): invoice status
  chip, *Open invoice* / *Create invoice*, *Record payment*. (*2026-10-08*) Without an invoice, `billing_state` decides:
  *No charge* / *Covered by plan* (neutral; *Covered by plan* links to `plan_invoice_id`) and no *Create invoice*; *Not
  invoiced* (warning) with *Create invoice*.
- Doctor card: `dashboard/MyCard.tsx` (not `patients/DoctorCard.tsx`): *My income* → `/billing/income`.
- Booking dialog (`appointments/BookAppointmentDialog.tsx`): `Alert` (warning) beside the existing warnings when the
  picked patient owes money.
- Treatment plan page (`pages/TreatmentPlan.tsx`): billed / paid / remaining `StatCard`s from
  `GET /treatment-plans/:id/invoices` and an *Invoice plan…* header action (`invoices:create`) opening
  `PlanInvoiceDialog`.
- Procedure dialog (`encounters/ProcedureDialog.tsx`): when the save response's `warnings` include
  `billing.credit_note_suggested` and `can('invoices','update')`, a *Create credit note* prompt opening
  `CreditNoteDialog` with the procedure and invoice already chosen; without the grant, an `Alert` says the invoice
  needs a credit note from the accounts desk.

## Other entry points

- `RefundDialog`: the *Refund* row action on `pages/Payments.tsx` and on each payment in `Invoice.tsx`
  (`payments:refund`), pre-filled with the payment's refundable amount — `amount − refunded`, both from the server (the
  refund rows may be on another page of the list).
- `CreditNoteDialog`: *Credit note* on `Invoice.tsx` (`invoices:update`) and the procedure prompt above;
  `CreditNoteReport`: `ReportMenu` on each row of the invoice's credit-note list.
- `InsurerPaymentDialog`: *Record insurer payment* on `InsurerReceivables.tsx`, with the selected company and its open
  invoices pre-listed.
- `MyIncome.tsx`: the *My income* button on `MyCard` (providers) and the `nav.billing` item *Provider income*
  (`invoices:read`; doctors land on their own figures, others choose the provider).

## Step counts (rules §6a — written before building)

| Flow | Steps | Path |
|---|---|---|
| Invoice a completed visit and take full payment (SC-001) | 4 clicks + the amount | Today card *Open invoice* → *Issue* (no confirmation) → *Record payment* (amount pre-filled with the patient balance, method `cash` selected) → *Save*; the receipt print is offered in the same dialog |
| Take a payment on an issued invoice from the hub | 3 clicks | header balance chip (opens the *Billing* tab) → row *Record payment* → *Save* (amount pre-filled) |
| Take a payment on an issued invoice from the Today board | 2 clicks | card *Record payment* → *Save* |
| Invoice right after completing a visit | 1 click | *Next steps* *Open invoice* (the draft already exists) |
| Credit note for a cancelled procedure | 2 clicks | prompt *Create credit note* → *Save* (procedure and amounts pre-filled) |
| Invoice one plan phase | 3 clicks | plan page *Invoice plan…* → scope *Phase* + phase `Select` → *Create* |
| My income | 1 click | `MyCard` *My income* (or the sidebar item) |
| (*2026-10-08*) Find the visits not invoiced | 1 click | Invoices page *Visits to invoice* (the list opens on *Not invoiced*) |
| (*2026-10-08*) Invoice a visit from that list | 1 click | row *Create invoice* (the draft opens) |
| (*2026-10-08*) Waive a visit | 3 clicks + the reason | row (or visit header) *Mark no charge* → type the reason → *Mark no charge* |

## PDFs

`client/src/reports/{InvoiceReport,ReceiptReport,CreditNoteReport,StatementReport}.tsx` on `ReportDocument`, extended
with an optional organisation header (name / name_ar, logo data URL from `organizationsApi.fetchLogo`, `tax_id`);
opened through `components/reports/ReportMenu.tsx` with the new report kinds (client union `api/report-events.ts`).
*Save to documents* is offered only with `documents:upload` (an accountant prints and saves the PDF). *Print* loads the PDF
in a zero-size, hidden, off-screen frame (never `display: none`, which some browsers do not print).

## Sidebar

New section `nav.billing` in `layout/navigation.ts` `NAV_SECTIONS` (Invoices, Payments, Receivables, Cash summary,
Provider income), items gated by `permissions`; `nav.administration` gains Services and Billing settings.

## Locale namespaces

`billing.*`, `invoice.*`, `payment.*`, `creditNote.*`, `receivables.*`, `cashSummary.*`, `income.*`, `services.*`
(extended), `billingSettings.*` — about 250 client keys and 40 server keys, with `ar` twins.
