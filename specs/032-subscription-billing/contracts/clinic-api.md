# Clinic API — subscription (032, MVP v1.27 §25 part 3)

All routes: JWT, `subscription:read` (GET) or `subscription:manage` (writes) — Owner only. Envelope from
`utils/response.ts`. Writes recorded by the subscription service in the clinic audit log (entity `subscription`).

## `GET /api/v1/subscription`

```json
{
  "subscription": null | {
    "id": "…", "status": "active", "cycle": "monthly", "method": "card",
    "plan": { "id": "…", "code": "clinic", "name": "Clinic", "name_ar": "العيادة" },
    "current_period_start": "…", "current_period_end": "…", "cancel_at_period_end": false,
    "scheduled_change": null | { "plan": { … }, "cycle": "yearly", "effective_at": "…" },
    "next_amount": { "subtotal": "299.00", "vat": "44.85", "total": "343.85" },
    "past_due_since": null, "grace_ends_at": null, "next_retry_at": null, "hard_declined": false
  },
  "organization": { "status": "trialing", "status_cause": "operator", "trial_ends_at": "…", "trial_days_left": 9 },
  "payment_method": null | { "brand": "visa", "last4": "4242", "exp_month": 12, "exp_year": 2028 },
  "plans": [ { "id": "…", "code": "clinic", "name": "…", "name_ar": "…",
               "monthly": { "subtotal": "299.00", "vat": "44.85", "total": "343.85" },
               "yearly": { "subtotal": "2990.00", "vat": "448.50", "total": "3438.50" } } ],
  "open_invoice": null | { "id": "…", "number": "PINV-2026-00012", "total": "343.85", "due_date": "…" },
  "invoices": [ { "id": "…", "number": "…", "issue_date": "…", "total": "…", "status": "paid",
                  "einvoice_status": "cleared", "downloadable": true } ],
  "gateway": "sandbox"
}
```

## `POST /api/v1/subscription/checkout`

`{ "plan_id": "…", "cycle": "monthly" | "yearly" }` → 200 `{ "checkout_url": "…", "payment_id": "…" }`.
409 `errors.subscription_exists` when an active / past-due subscription exists (use change or pay); 409
`errors.organization_suspended_operator` for an operator suspension; 400 retired / non-public plan.

## `POST /api/v1/subscription/pay`

Pays the open invoice of a past-due / unpaid subscription → `{ checkout_url, payment_id }`; 409 when nothing is open.

## `GET /api/v1/subscription/payments/:id`

`{ "status": "pending" | "succeeded" | "failed" | "canceled", "decline_kind": null | "soft" | "hard" }` — the return
page polls this (no state change).

## `POST /api/v1/subscription/preview-change`

`{ plan_id, cycle }` → `{ "kind": "upgrade" | "downgrade" | "cycle" | "none", "effective": "now" | "renewal",
"amount_due": { subtotal, vat, total } | null, "over_limits": [ { "limit": "users", "allowed": 5, "used": 7 } ] }`.

## `POST /api/v1/subscription/change`

`{ plan_id, cycle }`. Upgrade: charges the saved card off-session → 200 the subscription (changed) or 402
`errors.payment_declined` (nothing changed). Downgrade / cycle: 200 with `scheduled_change`.
`DELETE /api/v1/subscription/scheduled-change` removes a scheduled change.

## `POST /api/v1/subscription/cancel` · `POST /api/v1/subscription/resume`

Sets / clears `cancel_at_period_end`. 409 when not active.

## `POST /api/v1/subscription/card`

→ `{ checkout_url }` — a zero-amount card-saving session on the gateway; the new card replaces the old one on the
confirmed callback and clears `hard_declined` (a past-due subscription is retried at once).

## `GET /api/v1/subscription/invoices/:id`

The invoice for the PDF: lines, seller, buyer, totals, `einvoice` `{ type, status, uuid, icv, qr }`. 409
`errors.einvoice_not_cleared` for a standard invoice not yet cleared; 404 for another clinic's invoice.
