# UI Contract: 022

Kit components only, token classes, logical properties, `t()` keys in `en` and `ar`, amounts with `money()` and the
organisation currency (digits per interface language). Actions shown only when `can()` allows.

## Pages

| Page | Route | Content |
|---|---|---|
| `Invoices.tsx` | `/billing/invoices` | `FilterBar` (status, dates, patient, provider, insurer, overdue), `Table` (number, date, patient, provider, total, patient balance, insurer balance, status `Badge`), `Pagination` |
| `Invoice.tsx` | `/billing/invoices/:id` | header (number or *Draft*, status, patient link, visit/plan links), coverage banner (file type, company, %s, expired warning, citizen exemption note), lines `Table` (kind, description, tooth, qty, unit, discount, net, patient share, insurer share, VAT), totals card per share, actions *Add line*, *Refresh*, *Issue*, *Cancel*, *Record payment*, *Credit note*, *Print*; payments and credit notes lists |
| `Payments.tsx` | `/billing/payments` | list + filters; refund action |
| `InsurerReceivables.tsx` | `/billing/receivables` | company `Select`, ageing `StatsGrid`, invoices table, *Record insurer payment* |
| `CashSummary.tsx` | `/billing/cash-summary` | date + branch, totals by method and receiver, *Print* |
| `MyIncome.tsx` | `/billing/income` | period presets (this month, last month, custom), billed / collected `StatCard`s, by-day and by-service tables; provider `Select` for Owner/Admin/Accountant |
| `AdminServices.tsx` | `/admin/services` | services table (code, names, category, price, duration, kind, VAT-exempt, status), add/edit `Modal`, categories tab |
| `AdminBillingSettings.tsx` | `/admin/billing` | settings form (VAT rate, citizen exemption `Toggle`, default fees, payment terms) + provider fees table |

## Dialogs

`PaymentDialog` (amount pre-filled with balance, method `SegmentedControl`, reference, receipt print after save),
`RefundDialog`, `CreditNoteDialog` (procedure `Select` or amounts per share), `InsurerPaymentDialog` (allocation table
with per-invoice amounts and remaining), `PlanInvoiceDialog` (scope `SegmentedControl`, phase `Select`, item
`Checkbox` list with already-invoiced items disabled).

## 021 places

- Hub header balance chip (outstanding, insurer pending in a tooltip) → *Billing* tab; pre-visit patient card debt;
  Overview *Billing* card; new hub tab `BillingTab` (invoices, payments, credit notes, *Statement* print).
- Visit *Next steps*: *Open invoice* (draft auto-created) / *Create invoice* for older visits; *Record payment*.
- Dashboard *Done* cards: invoice status chip, *Open invoice*, *Record payment*.
- Doctor card: *My income* → `/billing/income`.
- Booking dialog: `Alert` (warning) when the patient owes money.
- Treatment plan page: billed / paid / remaining `StatCard`s, *Invoice plan…*.
- Procedure dialog: after cancelling a procedure on an issued invoice, *Create credit note* prompt.

## Sidebar

Group *Billing* (Invoices, Payments, Receivables, Cash summary) by permission; Admin: Services, Billing settings.

## Locale namespaces

`billing.*`, `invoice.*`, `payment.*`, `creditNote.*`, `receivables.*`, `cashSummary.*`, `income.*`, `services.*`
(extended), `billingSettings.*` — about 250 client keys and 40 server keys, with `ar` twins.
