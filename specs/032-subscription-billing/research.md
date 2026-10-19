# Research: Subscription Billing for Clinics (032)

Decisions taken with the owner's 2026-10-19 instruction (build every feature; open decisions become flagged placeholders).

## R1 — Module layout

**Decision**: server modules `subscription` (clinic routes, the subscription state machine, checkout / change / cancel,
the billing run), `platform-billing` (console routes: subscriptions, platform invoices, payments, credit notes,
revenue), `billing-webhook` (gateway callbacks and the sandbox payment page, mounted under `/api/v1/webhooks/payments`
before `express.json` like the WhatsApp webhook). Seams in `shared/payments/` (`PaymentGateway` port, `sandbox` and
`none` drivers chosen by `PAYMENT_GATEWAY`) and `shared/einvoicing/` (`EInvoicingProvider` port, `sandbox` provider
chosen by `EINVOICE_PROVIDER`, TLV QR and hash helpers). Pure money rules in `shared/subscription-math.ts`.
**Rationale**: matches the module layering (routes / controller / service / repository / validator) and the 027
"ports" pattern of the channel drivers. **Alternatives**: one big `billing` module — rejected, the clinic's own patient
billing already owns `billing`, `invoice`, `payment`.

## R2 — Subscription state machine and the clinic status

**Decision**: `incomplete → active → past_due → active | unpaid`, `active → canceled` (period end after a
cancellation), `unpaid → active` (paid), `canceled` is final for that row (a new subscription is created to come back).
Clinic status follows through `platform-tenant.moveStatus` with a new `StatusCause` value `payment_failed`:

| Subscription | Clinic status (cause) |
|---|---|
| active | active |
| past_due | past_due (payment_failed) |
| unpaid | suspended (payment_failed) |
| canceled | cancelled (operator → recorded reason "Subscription ended") |

A payment never lifts `suspended` with cause `operator` (027 P10). The 028 trial job keeps only clinics whose cause is
`trial_ended`, so it never touches a payment-past-due clinic. **Alternatives**: deriving clinic status at read time —
rejected; 027's enforcement, caches and jobs read the stored status.

## R3 — Checkout and confirmation

**Decision**: `POST /subscription/checkout { plan_id, cycle }` creates a draft invoice, a pending payment and a gateway
checkout session; answers `{ checkout_url, payment_id }`. The Owner pays on the gateway page; the gateway posts a
signed callback; the server **re-reads the payment from the gateway** (server-to-server) before applying it; the
return URL (`/admin/subscription?payment=<id>`) only polls `GET /subscription/payments/:id`. Activation, invoice issue
and e-invoicing happen on the confirmed callback, idempotently. **Rationale**: industry pattern (return redirect is
never proof of payment); keeps card data off our pages (FR-005, FR-007).

## R4 — Sandbox gateway (D7 placeholder)

**Decision**: `PAYMENT_GATEWAY=sandbox`. Sessions live in Redis (30 minutes). The "hosted page" is served by the API at
`GET /api/v1/webhooks/payments/sandbox/pay/:session?sig=` (an HMAC-signed session id) and offers **test cards as
buttons** — no card fields at all: *Visa •••• 4242 (succeeds)*, *mada •••• 5000 (succeeds)*, *Mastercard •••• 0002
(insufficient funds — soft decline)*, *Visa •••• 0069 (expired — hard decline)*, *3-D Secure step then succeed*, and
*Cancel*. Choosing one records the outcome, sends a signed callback through the same handler a real gateway would hit,
and redirects to the return URL. Renewal charges with a token use the token's test behaviour. Refunds succeed.
Production refuses `sandbox` unless `ALLOW_SANDBOX_BILLING=true` (pilot). **Alternatives**: mocking only in tests —
rejected, the owner must be able to walk the full flow before D7.

## R5 — Gateway callbacks

**Decision**: `POST /api/v1/webhooks/payments/:provider` reads the raw body, checks `X-Signature` = HMAC-SHA256
(`PAYMENT_WEBHOOK_SECRET`) in constant time (refused 401 and recorded otherwise), inserts `gateway_events
(provider, event_id)` first (unique — a repeat answers 200 and does nothing), then confirms the payment with the gateway
and applies it in one transaction. Out-of-order events: a payment already `succeeded` ignores a later `failed`.
**Rationale**: constitution VII webhook exception; SC-002.

## R6 — Proration and amounts

**Decision**: plan prices are VAT-exclusive (FR-027). Monthly-equivalent price = monthly, or yearly ÷ 12. Upgrade
charge = (new period price − old period price) × days left ÷ days in period, rounded half up to the halala, plus 15 %
VAT on that subtotal. Upgrade only when the new monthly-equivalent is higher; otherwise scheduled. Cycle changes are
scheduled. Periods: monthly = same day next month (end-of-month clamped), yearly = same date next year. **Rationale**:
the common SaaS default (immediate upgrade, end-of-period downgrade). Pure functions, unit-tested with hand cases.

## R7 — Platform invoices

**Decision**: numbers `PINV-YYYY-NNNNN` and credit notes `PCN-YYYY-NNNNN`, year in Asia/Riyadh, from a platform-level
counter table. VAT on the subtotal, half up. Seller snapshot from configuration (`SELLER_NAME`, `SELLER_NAME_AR`,
`SELLER_VAT_NUMBER`, `SELLER_CR_NUMBER`, `SELLER_ADDRESS`, `SELLER_CITY` — placeholders, D12); buyer snapshot from the
organisation (name, Arabic name, tax id) and its main branch (address, city, country). States `draft → issued → paid`,
`draft | issued (never shared) → void`; a shared invoice is corrected by a credit note. Bank-transfer invoices issue at
the period start with a due date (`BANK_TRANSFER_DUE_DAYS`, 14). The PDF is rendered in the clinic app (React-PDF,
the 022 report kit) and in the console from the invoice JSON, with the QR drawn from the stored payload.

## R8 — ZATCA Phase 2 through a sandbox provider (onboarding pending)

**Decision**: `EINVOICE_PROVIDER=sandbox`. On issue, in one transaction holding the chain row (`SELECT … FOR UPDATE`):
counter (ICV) = previous + 1, PIH = previous hash (the first uses the ZATCA initial value — the base64 SHA-256 of "0"),
UUID v4, invoice hash = base64 SHA-256 of the canonical invoice document, a sandbox ECDSA (secp256k1) signature over the
hash with a key from `EINVOICE_SANDBOX_KEY` (generated at first use in development), and the Phase 2 QR as TLV base64
with tags 1–9 (seller name, VAT number, timestamp, total with VAT, VAT total, hash, signature, public key, stamp).
Type: *standard* when the buyer has a VAT number (cleared synchronously — the sandbox answers *cleared*), else
*simplified* (status *reported*; a failed report is retried by the billing run within 24 hours). A provider failure
leaves `pending` (FR-019); the Owner cannot download a standard invoice before it is cleared. Real UBL 2.1 XML,
XAdES signing and CSID onboarding belong to the real provider. **Rationale**: verified against public Phase 2
descriptions (clearance before sharing for B2B, reporting within 24 hours for B2C, UUID / ICV / PIH, 9-field QR).

## R9 — The billing run

**Decision**: a BullMQ repeatable job `billing:tick` every hour (plus `src/cli/billing-tick.ts --at <ISO>` and a tsx
wrapper), each organisation processed as itself (`runAsOrganization`) with the bypass client for the cross-clinic
search: (1) renew card subscriptions whose period ended (charge the token for the next period's invoice); (2) retry
past-due charges on days 1, 3, 7 after the first failure (`BILLING_RETRY_DAYS`), skip retries after a hard decline;
(3) past-due beyond `BILLING_GRACE_DAYS` (14) → unpaid → clinic suspended; (4) apply scheduled downgrades / cycle
changes at renewal; (5) end cancelled subscriptions at period end; (6) issue bank-transfer period invoices and mark
overdue ones past due; (7) card-expiry reminders at 30 and 7 days; (8) retry pending e-invoice submissions. Every step
is idempotent (state in the rows, notices claimed with Redis `SET NX` like the trial run). Jobs skip non-billable
statuses (027 `JOB_STATUSES`).

## R10 — Who may do what

**Decision**: clinic permission resource `subscription` with actions `read` and `manage`, granted to the Owner system
role only (§20 row), in an essential module (`core.subscription` — never switched off by a plan). Platform keys
`billing:read` (owner, finance, support, viewer), `billing:write` (owner, finance — bank-transfer setup, mark paid,
void, retry, resend, change plan), `billing:refund` (owner, finance; step-up), `revenue:read` (owner, finance).
Clinic writes are recorded by the subscription service (entity types `subscription`, `platform_invoice`); every console
action goes to the platform audit log (`billing.*`) with a reason where it changes money.

## R11 — Revenue

**Decision**: a `revenue_movements` row on every change of a subscription's monthly-recurring amount — `new` (first
activation), `expansion` (upgrade or a scheduled cycle change that raises it), `contraction` (downgrade applied),
`churn` (canceled or unpaid), `reactivation` (unpaid → active) — with MRR before / after, plan and the invoice that
caused it. MRR at a month end = sum of each subscription's latest `mrr_after` at that moment; ARR = MRR × 12; ARPA =
MRR ÷ paying clinics; net new MRR = new + expansion + reactivation − contraction − churn; logo churn = churned clinics
÷ paying clinics at month start; revenue churn = churned MRR ÷ MRR at month start; trial conversion = clinics whose
trial ended in the month and that have a first paid subscription ÷ clinics whose trial ended in the month.
Reconciliation: the screen lists, per month, invoiced subscription revenue (paid invoices net of credit notes) next to
the movements, each movement linking its invoice. **Rationale**: a movement ledger makes every figure traceable (SC-004).

## R12 — Notifications

**Decision**: bell (stored notifications, rendered in the reader's language) and e-mail to active Owners for:
payment succeeded (receipt), payment failed (with *Pay now*), retry result, hard decline (*Replace card*), card expiring
(30 / 7 days), grace ending (one day before), suspended for non-payment, bank-transfer invoice issued, subscription ended.
Links go to `/admin/subscription`.

## R13 — Security and card data

**Decision**: no card field anywhere in our apps; the token reference is sealed with `shared/secret-box.ts` (027) like
channel credentials; brand / last four / expiry kept for display; the redaction list already masks Luhn-valid numbers
(029). A test scans every new table and the captured logs after the checkout and renewal flows for Luhn-valid 12–19
digit sequences (SC-006).

## R14 — Clinic app and console screens

**Decision**: clinic `pages/Subscription.tsx` at `/admin/subscription` (Owner, lazy): status card (plan, cycle, next
renewal and amount, scheduled change, cancel / resume), plan picker (public plans, monthly / yearly, prices with VAT),
usage against limits (reuses 028 `GET /plan`), payment method card (*Replace card*), invoices table (download PDF with QR),
the return-from-gateway state. Account menu entry for Owners; the 027/028 banners link *Choose a plan* / *Pay now*.
Console: *Subscriptions* (list, filters, detail with history, invoices, payments and actions), *Invoices* (list,
e-invoice status, mark paid / void / resend / retry e-invoice, refund on payments), *Revenue* (figures, monthly table by
plan, reconciliation, CSV), in the *Commerce* navigation group.

## R15 — Configuration

`PAYMENT_GATEWAY` (sandbox | none; default sandbox outside production), `PAYMENT_WEBHOOK_SECRET`, `ALLOW_SANDBOX_BILLING`,
`EINVOICE_PROVIDER` (sandbox), `EINVOICE_SANDBOX_KEY`, `SELLER_*`, `BILLING_VAT_RATE` (15), `BILLING_RETRY_DAYS`
(`1,3,7`), `BILLING_GRACE_DAYS` (14), `BANK_TRANSFER_DUE_DAYS` (14). Production refuses a missing or short webhook
secret.
