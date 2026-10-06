# UI Contract: 022

Kit components only, token classes, logical properties, `t()` keys in `en` and `ar`, amounts with the new
`formatMoney(amount, currency, language)` (`client/src/utils/money.ts`) and the organisation currency from the login
payload (`user.organization.currency`), digits per interface language. Actions shown only when `can()` allows.

## Pages

| Page | Route | Content |
|---|---|---|
| `Invoices.tsx` | `/billing/invoices` | `FilterBar` (status, dates, patient, provider, insurer, overdue), `Table` (number, date, patient, provider, total, patient balance, insurer balance, status `Badge`), `Pagination` |
| `Invoice.tsx` | `/billing/invoices/:id` | header (number or *Draft*, status, patient link, visit/plan links), coverage banner (file type, company, %s, expired warning, citizen exemption note), lines `Table` (kind, description, tooth, qty, unit, discount, net, patient share, insurer share, VAT), totals card per share, actions *Add line*, *Refresh*, *Issue*, *Cancel*, *Record payment*, *Credit note*, *Print*; payments and credit notes lists |
| `Payments.tsx` | `/billing/payments` | list + filters; refund action |
| `InsurerReceivables.tsx` | `/billing/receivables` | company `Select`, ageing `StatsGrid`, invoices table, *Record insurer payment* |
| `CashSummary.tsx` | `/billing/cash-summary` | date + branch, totals by method and receiver, *Print* (through `renderPdfBlob` directly — no patient, so no `ReportMenu` and no report event) |
| `MyIncome.tsx` | `/billing/income` | period presets (this month, last month, custom), billed / collected `StatCard`s, by-day and by-service tables; provider `Select` for Owner/Admin/Accountant |
| `AdminServices.tsx` | `/admin/services` | services table (code, names, category, price, duration, kind, VAT-exempt, status), add/edit `Modal`, categories tab |
| `AdminBillingSettings.tsx` | `/admin/billing` | settings form (VAT rate, citizen exemption `Toggle`, default fees, payment terms) + provider fees table |

## Dialogs

`PaymentDialog` (amount pre-filled with balance, method `SegmentedControl`, reference, receipt print after save),
`RefundDialog`, `CreditNoteDialog` (procedure `Select` or amounts per share), `InsurerPaymentDialog` (allocation table
with per-invoice amounts and remaining), `PlanInvoiceDialog` (scope `SegmentedControl`, phase `Select`, item
`Checkbox` list with already-invoiced items disabled).

## 021 places (components as implemented, checked 2026-10-06)

- Hub header (`patients/hub/PatientHubHeader.tsx`, slot `:325`): balance chip (outstanding; insurer pending in a
  `Popover` — the kit has no tooltip) → *Billing* tab. Data: `PatientSummary.balance`.
- Hub Overview (`patients/hub/OverviewTab.tsx`): a new *Billing* card (021 reserved no place there).
- Hub tab `billing` (`hub/hubTabs.ts` `HUB_TABS` + `GRANTED` → `invoices:read`; `TabPanel` in `pages/PatientHub.tsx`):
  `components/billing/BillingTab.tsx` — invoices, payments, credit notes, *Record payment*, *Statement* print.
- Pre-visit card (`patients/PatientCard.tsx`, slot `:52`): debt from a new `balance` prop; `PreVisitPanel.tsx` reads
  `GET /patients/:id/balance` when `can('invoices','read')`.
- Visit: `encounters/NextStepsPanel.tsx` (slot `:56`, shown only right after completion) → *Open invoice* from the
  completion response's `invoice_id`; visit `PageHeader` actions (`pages/Encounter.tsx`) → *Open invoice* / *Create
  invoice* on any completed visit (older visits included).
- Today board: `appointments/TodayCard.tsx`, completed cards (the *Done* group of `TodayBoard.tsx`): invoice status
  chip, *Open invoice* / *Create invoice*, *Record payment*.
- Doctor card: `dashboard/MyCard.tsx` (not `patients/DoctorCard.tsx`): *My income* → `/billing/income`.
- Booking dialog (`appointments/BookAppointmentDialog.tsx`): `Alert` (warning) beside the existing warnings when the
  picked patient owes money.
- Treatment plan page: billed / paid / remaining `StatCard`s from `GET /treatment-plans/:id/invoices`, *Invoice plan…*.
- Procedure dialog: when the save response's `warnings` include `billing.credit_note_suggested`, a *Create credit
  note* prompt.

## PDFs

`client/src/reports/{InvoiceReport,ReceiptReport,CreditNoteReport,StatementReport}.tsx` on `ReportDocument`, extended
with an optional organisation header (name / name_ar, logo data URL from `organizationsApi.fetchLogo`, `tax_id`);
opened through `components/reports/ReportMenu.tsx` with the new report kinds (client union `api/report-events.ts`).

## Sidebar

New section `nav.billing` in `layout/navigation.ts` `NAV_SECTIONS` (Invoices, Payments, Receivables, Cash summary),
items gated by `permissions`; `nav.administration` gains Services and Billing settings.

## Locale namespaces

`billing.*`, `invoice.*`, `payment.*`, `creditNote.*`, `receivables.*`, `cashSummary.*`, `income.*`, `services.*`
(extended), `billingSettings.*` — about 250 client keys and 40 server keys, with `ar` twins.
