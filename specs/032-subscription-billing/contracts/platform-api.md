# Platform API — billing (032)

Under `/api/v1/platform` (platform realm). Permissions (`config/platform-permissions.ts`): `billing:read` — owner,
finance, support, viewer; `billing:write` — owner, finance; `billing:refund` — owner, finance (step-up);
`revenue:read` — owner, finance. Every request recorded in the platform audit log (`billing.*`); changes need a
`reason` (3–300 characters). Routes listed in `tests/platform/routes.fixture.ts`.

| Route | Permission | Answer |
|---|---|---|
| `GET /subscriptions?status=&plan=&cycle=&method=&renewal_before=&dunning=&q=&page=` | billing:read | `{ items: [{ id, organization: { id, name }, plan, cycle, method, status, current_period_end, past_due_since, retry_count, next_retry_at, mrr }], total }` |
| `GET /subscriptions/:id` | billing:read | subscription + `events`, `invoices`, `payments`, `payment_method` (brand / last4 / expiry) |
| `PUT /tenants/:id/subscription` | billing:write | `{ plan_id, cycle, method: 'bank_transfer', reason }` → creates (or switches to) a bank-transfer subscription; the first period's invoice is issued with a due date |
| `POST /subscriptions/:id/change-plan` | billing:write | `{ plan_id, cycle, reason, effective: 'now' \| 'renewal' }` (operator change: no charge for `now` on bank transfer — the next invoice carries it) |
| `POST /subscriptions/:id/retry` | billing:write | `{ reason }` → charges the open invoice now; `{ payment }` |
| `GET /platform-invoices?status=&einvoice_status=&organization_id=&from=&to=&page=` | billing:read | `{ items, total }` |
| `GET /platform-invoices/:id` | billing:read | invoice with lines, payments, credit notes, e-invoice data |
| `POST /platform-invoices/:id/mark-paid` | billing:write | `{ reference, received_at?, reason }` → bank-transfer payment, invoice paid, clinic reactivated if past due / unpaid |
| `POST /platform-invoices/:id/void` | billing:write | `{ reason }`; 409 when shared (cleared / reported) — use a credit note |
| `POST /platform-invoices/:id/resend` | billing:write | e-mails the Owner(s) again |
| `POST /platform-invoices/:id/einvoice-retry` | billing:write | resubmits a pending / rejected e-invoice |
| `POST /platform-payments/:id/refund` | billing:refund + step-up | `{ amount, reason }` → gateway refund + credit note |
| `GET /revenue?from=YYYY-MM&to=YYYY-MM&plan=` | revenue:read | `{ months: [{ month, mrr, arr, arpa, paying, new, expansion, contraction, churn, reactivation, net_new, logo_churn, revenue_churn, trials_ended, trials_converted, trial_conversion, invoiced }], by_plan: [...] }` |
| `GET /revenue/export?…` | revenue:read | CSV (formula-guarded) |
