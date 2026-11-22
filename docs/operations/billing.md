# Subscription billing — operations (032)

How clinics pay for the platform: subscriptions, the payment gateway, the hourly billing run, dunning, bank transfers,
refunds and the operator's own ZATCA e-invoices. Authoritative rules: MVP spec §25 part 3 (rules B1–B20), §18 state
machines. Feature folder: `specs/032-subscription-billing/`.

## Clinic invoice settlements (066)

Use the source invoice, settlement ID and linked credit note, refund or application IDs when investigating a clinic
settlement. A retried confirmation must reuse its original idempotency key. A failed local e-invoice issuance rolls
back the clinical settlement. A document that fails asynchronous reporting is handled through the existing clinic
e-invoice workflow. Owners can review legacy refunds by date and branch in **Reports → Review historical refunds**.
The report keeps the original movements and shows when the amount at the time cannot be established.
A queued discount request is checked when it is made (refund allocations and the target invoice must fit the new
credit), so an approval fails only when the invoice changed in between; the approver then declines it. A credit
application shows on both invoices; a reader outside the other invoice's branch sees the amount without that invoice's
number.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PAYMENT_GATEWAY` | `sandbox` (dev/test), `none` (production) | The gateway driver. `none`: subscribing by card answers 503 *online payment is not available*; bank transfer from the console still works. |
| `PAYMENT_WEBHOOK_SECRET` | dev value | HMAC secret of gateway callbacks (and of the sandbox page's links). Production refuses fewer than 32 characters. |
| `ALLOW_SANDBOX_BILLING` | `false` | Production refuses `PAYMENT_GATEWAY=sandbox` unless this is `true` (a staging that looks like production). |
| `EINVOICE_PROVIDER` / `EINVOICE_SANDBOX_KEY` | `sandbox` | The e-invoicing provider; the sandbox signs with a test key (secp256k1). |
| `ALLOW_SANDBOX_EINVOICING` | `false` | *044 (audit FIN-03)*: production refuses the sandbox provider unless this is `true` — a pilot that acknowledges its documents are **not** tax invoices: every platform invoice and credit note issued through it prints as *Test document — not a tax invoice* with a notice. Without it, `SELLER_*` must be the operator's real details (no placeholder; VAT 15 digits 3…3, CR 10 digits). |
| `SELLER_NAME(_AR)`, `SELLER_VAT_NUMBER`, `SELLER_CR_NUMBER`, `SELLER_ADDRESS`, `SELLER_CITY` | placeholders | The seller block of every platform invoice. **Set the operator's real legal details before go-live.** Production refuses a placeholder (and a VAT number that is not 15 digits starting and ending with 3, or a CR that is not 10 digits) unless `ALLOW_SANDBOX_EINVOICING=true` - and with that flag the check is skipped and every document is marked as a test (`config/env.ts` `assertProductionSecretsAreSafe`). |
| `BILLING_VAT_RATE` | `15` | VAT % added to VAT-exclusive plan prices (half up, integer halalas). |
| `BILLING_RETRY_DAYS` | `1,3,7` | Days after the first failure on which a card charge is retried. |
| `BILLING_GRACE_DAYS` | `14` | Days past due before the subscription is *unpaid* and the clinic suspended (read-only). |
| `BANK_TRANSFER_DUE_DAYS` | `14` | Due date of a bank-transfer invoice. |

## The sandbox gateway (dev, staging)

`PAYMENT_GATEWAY=sandbox` serves its own hosted page at `/api/v1/webhooks/payments/sandbox/pay/<session>?sig=…` — no
card field, one button per test card:

| Card | Behaviour |
|---|---|
| Visa •••• 4242, mada •••• 5000 | Succeed now and on every renewal |
| Visa •••• 4000 | Succeeds now, every renewal declined (insufficient funds — soft, retried) |
| Visa •••• 4100 | Succeeds now, expires before the renewal (hard — no retries) |
| Mastercard •••• 0002 | Declined now (soft) |
| Visa •••• 0069 | Declined now (hard, expired) |

A choice is turned into a signed callback exactly like a real gateway's and handled by the same code path.

## The billing run

`billing:tick` (BullMQ job scheduler, minute 5 of every hour, one Redis lock) — or once by hand:

```bash
node dist/cli/billing-tick.js [--at 2026-11-01T10:05:00Z]     # in the API image
npx tsx scripts/billing-tick.ts --at 2026-11-01T10:05:00Z       # local
```

`--at` replays a past moment (a missed run) anywhere. In production (`APP_ENV` or `NODE_ENV` `production`) every tick command - this one, the trials, lifecycle, communication,
campaign and e-invoice ticks - refuses an `--at` more than a minute in the future: a production run never acts ahead of the clock (`src/cli/tick-time.ts`).

Steps, each safe to repeat: renew subscriptions at their period end (cancel those set to end; bank transfer: issue the
invoice with its due date); retry past-due card charges on their day; warn one day before the grace ends; suspend after
the grace (cause `payment_failed` — never lifts or overrides an operator suspension); mark overdue bank-transfer invoices
past due; card-expiry reminders 30 and 7 days ahead; resubmit pending e-invoices and credit notes. The run logs
`billing.run` with its counts; each charge logs `billing.subscription_paid` / `billing.payment_failed`, each clinic
status move `billing.clinic_status`.

Since the 2026-10-19 audit (AUD-11/16/17, A12-01/02):

- **One money step per clinic at a time** — renewals, retries, overdue marks, upgrades and finance's mark-paid, refund
  and plan change hold `billing:org:<organization id>:lock` (5 minutes). A step that finds it held is skipped and
  counted as `busy` (the next hour retries it); a person gets 409 *A payment for this clinic is being processed*.
- **A renewal is once per period** — it first looks for the period's invoice (an interrupted run's), resumes a charge
  the gateway never answered under the same idempotency key, and moves the period only once the charge is settled (a
  decline goes past due first). A gateway time-out therefore never leaves a free period or a second invoice.
- **A confirmed payment is applied, never charged again** (044, audit FIN-01): the invoice records which payment paid it
  (`platform_invoices.paid_by_payment_id`), and an issued invoice is marked paid in the same transaction as its payment.
  A payment the gateway confirmed but that did not pay its invoice (a stop in between, a callback the gateway gave up
  on) is applied by the gateway's redelivery, the next charge attempt, the Owner's *Pay now* or a new checkout (409
  *A payment for this invoice was already received*), and by the billing run, which looks for them first (`reconciled`,
  a month back, leaving the last 10 minutes to the request still applying them). One whose invoice another payment paid
  is refunded once under `unapplied:<payment id>` (`refunded`). An invoice paid **without** a recorded payer (by an older
  release during a deploy or a rollback) is never refunded automatically: its only payment becomes its payer; with
  several candidates `billing.payment_unattributed` asks finance to decide. A new checkout applies a payment already
  received on the plan *it* paid for. The run also follows through an invoice that was paid but whose subscription or
  upgrade a stop left unchanged (`finished`) — never when a newer invoice or a later plan change exists.
  *Not covered yet* — a checkout payment the gateway took but never confirmed to us stays *pending* (no callback ever
  arrived): the real gateway driver (decision D7) must let the run ask the gateway about old pending payments by our
  payment id; until then finance checks pending checkouts older than a day in the gateway's dashboard.
- **An upgrade charge without an answer is resumed** (044, audit FIN-02): the Owner gets 409 *The bank has not confirmed
  the upgrade payment yet* and the attempt stays pending; the next *Change plan* (whatever plan it asks for) or the
  billing run after 10 minutes (`upgrades_resumed`) charges again under the same payment id — the same amount, card and
  description, so the gateway answers the first charge rather than making a second. A late success callback applies
  the upgrade from the invoice's line (once — the plan change is compare-and-set) while the period it paid for runs and
  only when the plan has not changed since; otherwise `billing.upgrade_not_applied` (with `reason`) asks finance to
  refund or apply it by hand. An attempt is **not** resumed once the card was replaced after it or its period ended
  (`billing.upgrade_unresumable`, error): a gateway answers a key only for the same request — finance looks the payment
  id up in the gateway's dashboard; the Owner's later changes are not blocked by it.
- **The run keeps its own lock alive** item by item; if it ever loses it, it stops and logs `billing.run` at error
  level with `lock_lost: true` (the next hour carries on).
- **A cancelled clinic stays cancelled**: billing never makes it past due or suspended, a cancellation by an operator is
  never undone by a payment, and its Owner cannot start a checkout or pay (409). A clinic whose own subscription ended
  comes back when its Owner subscribes again.
- **Errors to act on**: `billing.unapplied_payment` — a payment that paid nothing (its invoice was paid or voided
  first) could not be refunded: refund it from the console. `billing.refund_unrecorded` — a refund went through at the
  gateway but its credit note was not written: repeat the same refund (same amount) — the gateway replays it and the
  credit note is recorded.

## Callbacks

`POST /api/v1/webhooks/payments/:provider` — raw body, signature first (401 and a `gateway_events` row with
`signature_valid=false` under its own id otherwise), then recorded once by `(provider, event_id)`: a repeat answers
`duplicate`; a callback whose handling failed is handled again when the gateway retries. The payment is read back from
the gateway; the callback body is never trusted. A second successful payment of an invoice already paid (two tabs) is
refunded at once. Each callback logs `billing.callback` (`applied` / `ignored` / `duplicate` / `rejected` / `failed`).

## Console (finance)

*Commerce → Subscriptions / Invoices / Revenue* and the clinic's *Subscription* tab. Every change asks for a reason and
is a platform audit entry (`billing.*`); a refund also asks for the authenticator code.

- **Bank transfer** (yearly / enterprise): clinic → *Subscription* → *Set bank transfer* (plan, cycle). The subscription
  starts now and the first invoice is issued, due in 14 days. When the money arrives: invoice → *Mark paid* with the
  transfer reference — a past-due or unpaid clinic becomes active at once.
- **Retry now**: a past-due card subscription → *Retry charge now* (works after a hard decline too).
- **Change plan**: now (no charge — the next invoice carries the new price) or at the renewal; non-public plans allowed.
- **Void**: only an invoice never shared (a draft, or issued but not yet cleared / reported). A shared one is corrected
  with a credit note — i.e. a refund.
- **Refund**: payment → *Refund* (amount ≤ what is left). A card payment is refunded through the gateway first, then a
  credit note (`PCN-YYYY-NNNNN`) is issued against the invoice and submitted as an e-invoice.
- **Revenue**: MRR, ARR, ARPA, paying clinics, the month's flows, logo and revenue churn, trial conversion, and what was
  invoiced (paid VAT-exclusive subtotals net of credit notes) — CSV export.

## E-invoicing (ZATCA Phase 2)

Every platform invoice and credit note takes the next counter (ICV) and the previous document's hash (PIH) under one
lock (`einvoice_chains`), a UUID, its own hash and the TLV QR code. A buyer with a VAT number gets a **standard**
invoice — cleared before it may be shared (the Owner's download answers 409 until cleared); otherwise **simplified** —
shared at once and reported. A provider outage leaves the document *pending* (the billing run retries it); a rejection
is shown to finance with the provider's message (*Retry e-invoice* after fixing the cause).

**Going live with ZATCA** (owner item): onboard the seller (CSR → compliance CSID → compliance checks → production CSID),
store the certificate and private key as secrets, implement the provider in `server/src/shared/einvoicing/` against the
`EInvoicingProvider` interface (UBL 2.1 XML, XAdES signature, clearance / reporting APIs), switch `EINVOICE_PROVIDER`.
The chain, counters and QR fields are already in place. **A code change comes first**: `EINVOICE_PROVIDER` accepts only `sandbox`
today (`config/env.ts`, `oneOf('EINVOICE_PROVIDER', ['sandbox'])`), so until a real provider is added the only production
setting that starts is `ALLOW_SANDBOX_EINVOICING=true` (platform invoices then print as *Test document*).

## A real gateway driver (decision D7)

Implement `PaymentGateway` (`server/src/shared/payments/gateway.ts`) in a new driver file and select it in
`shared/payments/index.ts`:

1. `createCheckout` / `createCardSetup` — the gateway's hosted page (or its embedded fields served from the gateway's
   origin), saving the card as a token; pass our payment id as metadata so `retrievePayment` returns it.
2. `chargeToken` — off-session charge with a stored token (renewals, retries, upgrades); map decline codes to
   `soft` (retry) / `hard` (stop, ask for a new card). Send `idempotencyKey` as the gateway's own idempotency key: the
   same key must answer the first result again, never charge twice (a resumed attempt after a time-out uses it). If the
   gateway refuses a reused key with different parameters, look the original charge up by our payment id instead.
   `refund` takes an `idempotencyKey` too. Give every call a timeout well under a minute (the clinic's billing lock lasts
   five).
3. `retrievePayment` — the authoritative read used after every callback.
4. `refund`, `verifySignature` (the gateway's own scheme over the raw body), `parseEvent`.
5. Add the provider name to the callback URL in the gateway dashboard: `https://<app host>/api/v1/webhooks/payments/<name>`.
6. Run `tests/billing-webhook/*` and `tests/subscriptions/*` with the driver's test keys; walk a checkout, a decline and
   a refund on the gateway's test environment.

## Troubleshooting

- **A clinic paid but is still past due** — open its subscription in the console: the payment list shows the callback
  outcome; check `gateway_events` for a `failed` row (the gateway's retry handles it, the next billing run applies a
  confirmed payment, or *Retry charge now* applies it without charging).
- **An upgrade shows "not confirmed yet"** — the payment stays *pending* until the gateway answers; the next run
  resumes it. `billing.payment_outcome_unknown` warnings that keep coming for the same payment mean the gateway (or the
  saved card) cannot answer — check the gateway dashboard by the payment id (the idempotency key).
- **Owner cannot download an invoice** — a standard invoice not yet cleared: see its e-invoice status in the console.
- **Run did nothing** — another run holds the lock (`billing:tick:lock`, 50 minutes); the CLI prints `skipped_locked`.

## Clinic insurer payments: correcting one (audit C5-17, owner decision D15)

This is the clinic's own billing, not the platform subscription above. An insurer payment is **never edited or deleted** and a
remainder it left unallocated is **not allocated later** (no new money path). A wrong amount, a wrong company or a wrong split between
invoices is fixed in two steps by the Owner, Admin or Accountant:

1. **Reverse** the payment (`POST /api/v1/insurer-payments/:id/reverse`, *Billing > Receivables > Reverse*) with a reason of 3–300
   characters. Its allocations go back to their invoices, the insurer balances rise again and every status is recalculated. A
   payment is reversed once; reversed money no longer counts in the reports; the reversal is audited with the reason.
2. **Record** the payment again with the right amount and invoices. Whatever is not allocated stays on account.

Tests: `server/tests/billing/insurer-reversal.test.ts` (including a re-record with a different split). Help topic: `insurer_payments`.
