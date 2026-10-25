# C5 — Finance audit (clinic billing + SaaS subscription billing)

Repository `D:\Programing\Projects\clinic_system`, HEAD `75bdd10`, branch `042-production-readiness-audit`, 2026-10-25.
Method: read-only code and test reading (no test, build or network run). Every claim below cites file:line at this commit.
Paths are relative to the repository root unless stated. "Spec" = `docs/mvp-specification-v1.md`.

Severity: P0 blocker, P1 high, P2 medium, P3 low. Class: CONFIRMED BUG (code path traced), MISSING VERIFICATION,
DOC MISMATCH, TAX/LEGAL QUESTION, ENHANCEMENT.

---

## (a) Money-flow walkthroughs

### A1. Clinic invoice lifecycle (patient billing)

| # | Step | Code |
|---|---|---|
| 1 | Check-in of an appointment asks billing whether the consultation is due; if so the status becomes `awaiting_payment` | `server/src/modules/appointment/appointment.service.ts:690-692` → seam `server/src/shared/checkin-payment.ts:156-160` → `server/src/modules/invoice/invoice.service.ts:480-495` (registered `invoice.hooks.ts:119`) |
| 2 | *Check in and pay*: `POST /appointments/:appointmentId/invoice` (Invoices Create) builds the check-in draft: one consultation line at the rule-14 fee, coverage + VAT snapshot of the day | route `invoice.routes.ts:59-61`; `invoice.service.ts:423-462` (fee `405-415`, snapshot `88-102`, `persistDraft` `286-290` under `pg_advisory_xact_lock` `invoice.repository.ts:163`, `writeDraft` `293-311`); one live check-in invoice per appointment: partial unique index `prisma/migrations/20261023100000_front_desk/migration.sql:23` |
| 3 | Optional discount (PaymentDialog → `PUT /invoices/:id`) — grant + cap enforced server-side | `client/src/components/billing/PaymentDialog.tsx:133-147` → `invoice.service.ts:1004-1030` (`discountRights` `985-989`, cap `1021-1026`) |
| 4 | Issue: row lock, transition check, yearly gap-free number in the same transaction, due date; zero total → `paid` | `invoice.service.ts:1168-1194` (lock `1171`, `nextSequenceTx` `1180` = `shared/sequence.ts:89-98`, number `1183`, `@@unique([organization_id, invoice_number])` `prisma/schema.prisma:2345`) |
| 5 | Payment: invoice row `FOR UPDATE`, amount ≤ patient balance, `PAY-NNNNN`, `settle()` recomputes paid/balances/status in the same tx, then admit if the check-in rule is satisfied | `server/src/modules/payment/payment.service.ts:51-84`; `invoice.service.ts:1220-1254` (settings read on `tx`, AUD-14 fix `1222-1223`); `admitIfPaid` `527-537` → `appointment.service.ts:751-770` (compare-and-set on `awaiting_payment`); rule `shared/billing-math.ts:207-211` |
| 6 | Visit can only open from `checked_in`/`in_progress`; a walk-in visit is refused while the fee is due | `server/src/modules/encounter/encounter.constants.ts:28`, `encounter.service.ts:191-193`, `214-216` |
| 7 | Completion: draft of the visit's own lines — consultation skipped when a live check-in invoice exists; procedures already billed (directly or via plan chain) skipped; nothing billable → no draft, no-charge reason | `invoice.hooks.ts:34` → `invoice.service.ts:683-692`, `607-638`, `encounterLines` `128-163` (check-in skip `137-144`), rule 27 `170-180`, `571-587` |
| 8 | Refund: under the invoice lock, ≤ payment − earlier refunds; `settle()` | `payment.service.ts:139-168` |
| 9 | Credit note: under the lock, ≤ remaining of each share, `CN-YYYY-NNNNN`, negative balance = credit due | `server/src/modules/invoice/invoice.credit.ts:47-113` |
| 10 | Insurer payment: allocations sorted by id, each invoice locked, ≤ insurer balance, sum ≤ payment | `server/src/modules/insurer-payment/insurer-payment.service.ts:103-142` |
| 11 | Overdue sweep on every read and daily job | `server/src/modules/billing/billing.repository.ts:22-28`; called `invoice.service.ts:921`, `950`, `1282` |
| 12 | Cancel: only before money moved (payments, allocations, credit notes) | `invoice.service.ts:1200-1212`, `invoice.repository.ts:145-152`, transitions `invoice.constants.ts:215-222` |

Price snapshots: procedure lines copy the procedure's stored `unit_price`/`discount` (`invoice.service.ts:157-160`); plan
lines take the accepted `final_price` (`1416-1419`); manual lines take the service's `default_price` once, at line creation
(`747-768`); a refresh rebuilds only visit-own lines from the procedure snapshots (`1100-1109`). No path re-reads a service
price into an existing line, and every line/header write is inside `onDraft` (row lock + `status === 'draft'`,
`971-979`). Writes to issued invoices are limited to `settle()` (paid/balance/status), `markOverdueIn` (status) and credit
columns (`invoice.credit.ts:100-103`) — verified by searching every `invoice*.update*` call (only `invoice.repository.ts:142,183,185`, `billing.repository.ts:24`, and the dev-only `cli/demo-clinic.ts`).

### A2. Subscription renewal lifecycle (SaaS billing)

| # | Step | Code |
|---|---|---|
| 1 | Hourly `billing:tick` run, one at a time (Redis lock 50 min, extended per item; stops if lost) | `server/src/modules/platform-billing/platform-billing.run.ts:42-113` (lock `44`, `extendLock` `50-53`), `shared/lock.ts:48-63` |
| 2 | Due renewals → `renew()` under the clinic billing lock (5 min) | `platform-billing.repository.ts:138-139` → `subscription.service.ts:552-580` (`underBillingLock` `83-86`) |
| 3 | Period invoice found again or created (partial unique index per subscription period) | `subscription.service.ts:525-544`, `subscription.repository.ts:129-130`, `prisma/migrations/20261020130000_platform_invoice_period_key/migration.sql:7-9` |
| 4 | Issue: invoice row lock (guard), yearly `PINV-YYYY-NNNNN` counter, single e-invoice chain row `FOR UPDATE`, ICV/PIH/hash/QR, then submit to the provider (sandbox) | `subscription.invoices.ts:136-168`, `subscription.repository.ts:180-200`, `shared/einvoicing/chain.ts:164-197`, `shared/einvoicing/sandbox.ts:98-104` |
| 5 | Card charge: resume a pending attempt (same idempotency key) or a new payment; settle once (CAS); mark invoice paid once (CAS); a loser is refunded | `subscription.service.ts:478-522`, `subscription.repository.ts:135-136`, `215-216`, `222-223`; `refundUnapplied` `subscription.service.ts:100-111` |
| 6 | Period moves only after the charge is settled, CAS on `current_period_end` (declined renewals go past due first and still advance) | `subscription.state.ts:117-132`; `subscription.service.ts:572-578` |
| 7 | Decline → past due with retry schedule 1/3/7 days, clinic past due unless operator-suspended / cancelled | `subscription.state.ts:140-157`, `52-63`; `config/env.ts:308-315` |
| 8 | Retries → `retryCharge`; grace end (14 d) → unpaid + suspended | `subscription.service.ts:583-605`; `subscription.state.ts:160-166` |
| 9 | Gateway callback: raw body, signature first, `(provider,event_id)` unique, payment re-read from the gateway, applied by `applyGatewayResult` | `billing-webhook.routes.ts:156`, `billing-webhook.service.ts:47-99`, `subscription_billing/migration.sql:303`, `subscription.service.ts:316-353` |
| 10 | Operator: bank transfer start (no gateway needed), mark paid (atomic), refund (gateway first, then credit note in the CAS tx), void (only unshared) | `subscription.operator.ts:38-74`, `114-131`, `170-200`; `subscription.invoices.ts:177-192`, `212-268` |

---

## (b) Findings

### C5-01 — A succeeded platform payment that failed to apply is never applied; the next retry (or the runbook's "Retry charge now") charges the card again
- **Severity** P1 · **Class** CONFIRMED BUG (code path traced) · **Confidence** high
- **Impact**: double charge of a clinic's card; first payment stays `succeeded` against an invoice paid by a second payment, never refunded.
- **Failure scenario**: callback for a successful payment → `settlePayment` commits `succeeded` (`subscription.service.ts:335-341`) → an error before `markInvoicePaid` (`settleInvoice` `297-308`: `findInvoice`, `saveCardFrom` `349` with `sealSecret`/`saveCard` tx, `invoices.issue`, a DB time-out, a deploy SIGTERM) → event marked `failed` (`billing-webhook.service.ts:94-97`) → gateway redelivers → `reclaimFailed` re-handles it (`billing-webhook.repository.ts:198-202`) → `applyGatewayResult` returns `ignored` because the payment is no longer `pending` (`subscription.service.ts:333`). The invoice stays `issued`, the subscription past due. On the next retry day (`dueRetries` `platform-billing.repository.ts:141-142`) or the operator's *Retry charge now* (`subscription.operator.ts:98-108`) `chargeOpenInvoice` finds no **pending** attempt (`subscription.repository.ts:222-223`), creates a new payment with a **new** idempotency key (`subscription.service.ts:483-490`) and charges again; `markInvoicePaid` succeeds for the second one. The same gap exists inside `chargeOpenInvoice` itself: `settlePayment` (`493`) and `markInvoicePaid` (`497`) are two statements; a crash between them leaves `succeeded` + `issued`, and the next run's `renew` → `chargeOpenInvoice` charges anew. `repo.succeededPaymentsOf` exists but is never called (`subscription.repository.ts:229`; grep shows no caller).
- **Doc**: `docs/operations/billing.md:129-130` ("A clinic paid but is still past due … the gateway's retry handles it, or *Retry charge now*") — following it triggers the second charge (DOC MISMATCH folded in).
- **Endpoint/job**: `POST /api/v1/webhooks/payments/:provider`, `billing:tick`, `POST /platform/subscriptions/:id/retry`.
- **Requirement**: §25 B5 ("applied once … a second successful payment of the same invoice is refunded"), B10.
- **Existing test**: none (`tests/subscriptions/races.test.ts:168-213` cover a lost *answer* (pending) and a lost CAS race, not a succeeded-but-unapplied payment).
- **Minimal fix**: (1) in `applyGatewayResult`, treat `payment.status === 'succeeded'` with its invoice still `issued`/`draft` as "apply again" (`settleInvoice` is idempotent); (2) in `chargeOpenInvoice`, before creating a payment, apply an existing `succeeded` payment of the invoice (`succeededPaymentsOf`) instead of charging; (3) correct the runbook.
- **Regression test**: spy `repo.markInvoicePaid` (or `invoices.issue`) to reject once during a `pay` callback; redeliver the event → invoice `paid`, one `chargeToken`; then `retryCharge` → no new `chargeToken`, no second payment.
- **Owner**: engineering · **Blocks production**: yes for card billing with a real gateway (sandbox moves no money → pilot-only today).

### C5-02 — An upgrade charge that times out is never resumed; a retry charges again and a late callback pays the proration invoice without applying the upgrade
- **Severity** P1 · **Class** CONFIRMED BUG · **Confidence** high
- **Failure scenario**: `POST /subscription/change` creates a proration draft and a pending payment (`subscription.service.ts:411-419`) and calls `chargeToken` (`420`). If the call throws after the gateway charged (time-out), the exception escapes (no catch), the draft and pending payment remain, and the lock is released. A second *Upgrade* click creates a **new** draft + payment + idempotency key (`411-420`) → second charge → upgrade applied (`436`). A later webhook for the first charge → `applyGatewayResult` → `settleInvoice` issues and pays the stale proration draft (`300-301`) but only calls `applyPaid` for `incomplete/past_due/unpaid` (`307`); `applyUpgrade` is only reachable from `change` (`subscription.state.ts:178-185`). Result: paid twice, or (without a retry) paid once with no upgrade. With the sandbox, off-session charges send no callback at all (`shared/payments/sandbox.ts:142-157`), so the first charge is never reconciled.
- **Requirement**: §25 B6, B13; AUD-11 / A12-02 intent ("a gateway time-out never charges twice").
- **Existing test**: `tests/subscriptions/races.test.ts:235-248` (double submit under the lock only), `tests/subscriptions/checkout.test.ts:171` (decline only). No time-out test for `change`.
- **Minimal fix**: resume an existing pending proration attempt for the subscription with the same key (as `findPendingAttempt` does for renewals); in `settleInvoice`, when `invoice.kind === 'proration'` and the subscription is active on the old plan, apply the upgrade from the line's `plan_id` once.
- **Regression test**: `loseNextAnswer = true` on `change` (the races test harness, `races.test.ts:37-60`) → second `change` → one distinct idempotency key, one proration invoice; and a callback-path test → plan upgraded.
- **Owner**: engineering · **Blocks production**: yes for card upgrades with a real gateway.

### C5-03 — Production issues "Tax invoice" PDFs with sandbox e-invoicing and placeholder seller data (dummy VAT number)
- **Severity** P1 · **Class** CONFIRMED (missing production refusal) + TAX/LEGAL QUESTION · **Confidence** high
- **Evidence**: `EINVOICE_PROVIDER` accepts only `sandbox` (`server/src/config/env.ts:295`); signing key generated per process when empty (`env.ts:297`, `shared/einvoicing/chain.ts:167-176`); seller defaults `Clinic System Co.`, VAT `300000000000003`, CR `1010000000`, `King Fahd Road` (`env.ts:299-304`); `optional()` turns an empty value into the placeholder (`env.ts:18-21`), and `deploy/env.production.example:184-189` ships `SELLER_VAT_NUMBER=`/`SELLER_CR_NUMBER=` empty → placeholders. `assertProductionSecretsAreSafe` (`env.ts:366-412`) checks the gateway only (`402-407`), not e-invoicing or seller data. The sandbox clears/reports everything (`shared/einvoicing/sandbox.ts:98-104`) so invoices become downloadable (`subscription.invoices.ts:171-172`) and print as "Tax invoice"/"Simplified tax invoice" (`client/public/locales/en/translation.json:3535-3537`). Bank-transfer subscriptions run with `PAYMENT_GATEWAY=none` (`subscription.operator.ts:38-74`; `docs/operations/billing.md:11`), so this path is live in a default production deployment.
- **Also**: hashes are SHA-256 of a custom canonical JSON (`chain.ts:150-165`), not ZATCA's XML hash; a real provider will need a chain restart — see C5-15.
- **Requirement**: §25 B15 (seller snapshot from `SELLER_*`), B16; `docs/operations/billing.md:15` says "Set before go-live" (not enforced).
- **Existing test**: `server/tests/config/env-production.test.ts:86-90` (gateway only); none for e-invoicing/seller.
- **Minimal fix**: in production refuse `EINVOICE_PROVIDER=sandbox` unless an explicit pilot flag, and refuse empty/placeholder `SELLER_*`; mark sandbox documents "not a tax invoice" on the PDF.
- **Owner**: engineering + owner + legal/accountant · **Blocks production**: yes (SaaS invoicing).

### C5-04 — The printed clinic invoice omits discounts; its totals do not add up and per-line VAT does not sum to the VAT total
- **Severity** P2 · **Class** CONFIRMED BUG (document) · **Confidence** high
- **Evidence**: `client/src/reports/InvoiceReport.tsx:20-33` totals = subtotal, VAT, total, patient total, paid, balance — no discount line; lines show qty, unit price, net, VAT (`61-69`) — no line-discount column. Server math: `subtotal` = Σ line nets before the invoice discount, the patient tax is re-scaled after the discount, `total` = after the discount (`server/src/shared/billing-math.ts:116-143`, `129`); stored line `patient_tax` stays pre-discount (`invoice.calc.ts:176-182`). Example: one line 100.00 at 15 %, invoice discount 10 % → PDF shows Subtotal 100.00, VAT 13.50, Total 103.50, line VAT 15.00. The screen (`client/src/pages/Invoice.tsx:349-352`, `401`) does show the discounts.
- **Requirement**: §12 rule 26 (invoices print as bilingual PDFs), rule 15.
- **Existing test**: `client/src/test/reports/billing-reports.test.tsx` has no discount case.
- **Minimal fix**: print the invoice discount (amount applied) and line discounts; print per-line VAT after allocation or label the column; add a discounted-invoice report test.
- **Owner**: engineering + accountant (format) · **Blocks production**: yes where invoice discounts are used.

### C5-05 — Front-desk line edits bypass the discount grant/cap and the payment-before-waiting-room rule
- **Severity** P2 · **Class** ENHANCEMENT (control gap vs rule 30/33 intent) · **Confidence** high
- **Evidence**: a draft's lines, header and deletion need only Invoices Create (`invoice.routes.ts:28-31`, `39-40`; Receptionist has it, `server/src/config/permissions.ts:107`; not `invoices:discount`, `110`). The grant check compares only the `discount` field (`invoice.service.ts:992-997`); `unit_price`, `vat_exempt`, `line_kind` are free (`747-768`, `1051-1063`), deletion too (`1066-1070`). A receptionist can set the check-in consultation price to 0 or delete the line, issue (`1182` zero total → `paid`) and the patient is admitted through `admitIfPaid` (`527-537`) with an `appointment.admitted_paid` audit — without payment and without the `admit-unpaid` reason (`appointment.routes.ts:38`). Marking any line `vat_exempt` removes its VAT. The cap is checked only when the discount itself changes (`1019-1026`); deleting lines after a fixed discount raises its percentage unchecked.
- **Requirement**: §12 rule 30 (discount grant and maximum), rule 33, §8 rule 22.
- **Existing test**: `server/tests/billing/discount-grant.test.ts:44-73` (discount fields only).
- **Minimal fix**: treat lowering a system line's price (consultation/procedure snapshot or service price), toggling `vat_exempt`, and deleting a check-in invoice's consultation line as discount-grant actions (403 without `invoices:discount`); re-check the cap on reprice. Owner decision on scope.
- **Owner**: owner + engineering · **Blocks production**: no (audited) — pilot-only control risk.

### C5-06 — Every clinic starts with 15 % VAT and the citizen exemption, whatever its country
- **Severity** P2 · **Class** CONFIRMED (default) + TAX/LEGAL QUESTION · **Confidence** high
- **Evidence**: `prisma/schema.prisma:501-502` (`vat_rate` default 15, `vat_exempt_citizens` default true); `server/src/shared/operating-countries.ts:15-24` carries currency/timezone/locale only; sign-up provisions only those (`server/src/modules/signup/signup.service.ts:145-157`); no other writer of `vat_rate` (grep). Citizen exemption = patient nationality equals branch country (`invoice.service.ts:91`), applied to the insurer share too (`billing-math.ts:78-84`).
- **Impact**: a self-service clinic in EG/AE/KW/QA/BH/OM/JO bills 15 % VAT until the Owner edits Billing settings; whether the KSA-style citizen rule applies elsewhere is unknown.
- **Minimal fix**: per-country tax defaults owned by the accountant, or require a Billing-settings review before the first issue.
- **Owner**: accountant/legal + owner · **Blocks production**: yes outside KSA until decided.

### C5-07 — Three-decimal currencies (KWD, BHD, OMR, JOD) are stored, validated, computed and printed at two decimals
- **Severity** P2 · **Class** CONFIRMED (known limitation, decision open) · **Confidence** high
- **Evidence (exact code that breaks)**: 48 `Decimal(12, 2)` columns (`prisma/schema.prisma`, e.g. `Invoice` `2304-2319`, `InvoiceItem` `2366-2374`, `Payment.amount` `2400`, `CreditNote` `2433-2436`, `InsurerPayment.amount` `2459`, allocations `2484`, `Organization` fees `503-504`, `User` fees `724-725`, `Service.default_price` `947`), `Procedure.unit_price` `Decimal(10,2)` `1370`, `PlannedProcedure.final_price` `Decimal(10,2)` `1668`; input validator `^\d{1,10}(\.\d{1,2})?$` (`server/src/shared/validation.ts:204-210`) refuses `1.255`; cents math ×100 (`shared/billing-math.ts:15-18`, `21`, `60`); `shared/money.ts:4-6`; client `formatMoney` forces 2 fraction digits (`client/src/utils/money.ts:8`); message placeholders 2 dp (`shared/message-placeholders.ts:176-183`). Sign-up hands KWD/BHD/OMR/JOD to four of the eight operating countries (`shared/operating-countries.ts:18,20,21,23`); Billing settings accept any ISO code (`shared/currencies.ts:11-20`).
- **Impact**: fils prices impossible; VAT and copay splits rounded to 0.01 instead of 0.001; documents print 2 decimals for 3-decimal currencies. Nothing entered is silently truncated (the validator refuses), so the error is precision/format, not corruption.
- **History**: `docs/todo-later.md:50-51`, `docs/audits/2026-10-19-project-audit.md:296`, `docs/status-report.md:804` — still open.
- **Minimal fix (if not supporting)**: remove KW/BH/OM/JO from sign-up and refuse those codes in Billing settings; else minor-unit-aware money (scale per currency, `Decimal(14,3)`).
- **Owner**: owner · **Blocks production**: yes for KW/BH/OM/JO clinics; no for SA/EG/AE/QA.

### C5-08 — A callback interrupted mid-handling (process stop) is never handled again; no reconciliation sweep exists
- **Severity** P2 · **Class** CONFIRMED BUG · **Confidence** high
- **Evidence**: the event row is written `received` first (`billing-webhook.service.ts:74-76`); only `failed` rows are reclaimed (`billing-webhook.repository.ts:198-202`); a crash before `finishEvent` (`91`/`95`) leaves `received` forever and every redelivery answers `duplicate` (`77-80`). The billing run has no step for stale `received` events or stale `pending` payments (`platform-billing.run.ts:64-103`); checkout and off-session results depend entirely on callbacks.
- **Impact**: a paid checkout stays `incomplete`/past due; manual console work; combined with C5-01 can lead to a second charge.
- **Fix**: reclaim `received` rows older than N minutes; an hourly sweep of `pending` card payments older than N minutes via `retrievePayment` (needs a lookup by our payment id — C5-10).
- **Existing test**: none · **Owner**: engineering · **Blocks production**: yes with a real gateway.

### C5-09 — Callback results are applied without checking amount or currency
- **Severity** P2 · **Class** MISSING VERIFICATION · **Confidence** high
- **Evidence**: `applyGatewayResult` settles and pays on `result.status` alone (`subscription.service.ts:331-351`); `RetrievedPayment.amount` is never compared and has no currency (`shared/payments/gateway.ts:58-68`); `markInvoicePaid` writes the payment's own stored amount (`subscription.service.ts:301`).
- **Fix**: refuse (alert, leave pending) when the gateway's amount/currency differ from the payment.
- **Existing test**: none · **Owner**: engineering · **Blocks production**: yes with a real gateway.

### C5-10 — The `PaymentGateway` port is not complete enough for a real gateway (decision D7)
- **Severity** P2 · **Class** ENHANCEMENT (contract gaps) · **Confidence** high
- **Evidence**: `shared/payments/gateway.ts:16-85`: `currency: 'SAR'` literal (`20`, `35`); `chargeToken` returns only `succeeded|failed` — no `requires_action`/3-D Secure path for off-session charges (`51-56`); no lookup by our payment id / idempotency key although the runbook relies on it (`docs/operations/billing.md:117-118`) and `retrievePayment` needs a provider id (`81`) which a timed-out charge never gets; refund result has no `pending` state (`82`); events lack `refund.failed`, disputes/chargebacks (`70-74`); `verifySignature` has no timestamp/replay tolerance (`83`); the only drivers are `sandbox` and `none` (`shared/payments/index.ts:100-129`); `timedCall` measures but does not time out (`shared/log/outbound.ts:23-31`) while the clinic billing lock is 5 minutes and never extended (`subscription.service.ts:79-93`).
- **Fix**: extend the port before writing the driver (status `requires_action`, `findByReference`, currency, async refunds, dispute events, enforced timeouts).
- **Owner**: engineering + provider · **Blocks production**: yes for card billing.

### C5-11 — Recovering an `unpaid` (suspended) subscription bills the months spent suspended, one per hourly run
- **Severity** P2 · **Class** ENHANCEMENT / spec question · **Confidence** high (trace), intent unknown
- **Evidence**: a declined renewal still advances the period (`subscription.service.ts:576-578`, `subscription.state.ts:117-127`); `renew` runs only for `active` (`subscription.service.ts:556`); recovery keeps the dates (`subscription.state.ts:82-85`; spec B10 "the period dates do not move"); after recovery `dueRenewals` (`platform-billing.repository.ts:138-139`) finds a period end months in the past and each run invoices and charges the next missed period until it catches up.
- **Existing test**: `server/tests/subscriptions/run.test.ts:99-108` checks restoration only.
- **Fix/decision**: on recovery from `unpaid`, start a fresh period at the payment date (or explicitly decide to bill arrears and tell the Owner before charging).
- **Owner**: owner/finance · **Blocks production**: pilot-only.

### C5-12 — (A8-2, still open) Work added to a reopened visit after its invoice was issued is never billed or flagged
- **Severity** P2 · **Class** CONFIRMED (missing rule) · **Confidence** high
- **Evidence**: with an issued invoice, completion only re-applies the no-charge reason (`invoice.service.ts:688-691`); `POST /encounters/:id/invoice` returns that issued invoice (`349-350`); *Visits to invoice* states are `not_invoiced`/`no_charge`/`stale_draft` only (`invoice.constants.ts:262`); no §12 rule after 2026-10-20 covers it (spec §12 rules 27–35, lines 3058-3122). Proposal still open: `docs/todo-later.md:47-49`, `docs/audits/2026-10-19-project-audit.md:294-295`.
- **Fix**: owner chooses the *unbilled work* state and/or a supplementary draft (spec rule + index change).
- **Owner**: owner + engineering · **Blocks production**: no (revenue leakage).

### C5-13 — A patient payment can be recorded twice (no idempotency key)
- **Severity** P2 · **Class** ENHANCEMENT / MISSING VERIFICATION · **Confidence** high
- **Evidence**: `POST /invoices/:id/payments` has no idempotency key or dedup (`payment.service.ts:51-84`, `payment.validator.ts:10-18`, `Payment` model `prisma/schema.prisma:2392-2424`); only overpaying is impossible (`payment.service.ts:60`). The client never retries writes (`client/src/api/client.ts:244-246`) and guards a single dialog (`PaymentDialog.tsx:102-104`), but after a lost response the form is kept and the user re-submits; two tabs/devices likewise. A partial payment (amount < balance) is accepted twice; undoing it needs Payments Refund (not the Receptionist, `permissions.ts:113`).
- **Existing test**: `server/tests/billing/payments.test.ts:120` (overpay race only).
- **Fix**: `Idempotency-Key` header stored with a unique `(organization_id, key)`.
- **Owner**: engineering · **Blocks production**: no.

### C5-14 — Issued clinic invoices can be cancelled and carry no e-invoice data, while the spec's own rationale says an issued e-invoice cannot be cancelled
- **Severity** P2 · **Class** DOC MISMATCH + TAX/LEGAL QUESTION · **Confidence** high
- **Evidence**: cancel allowed from `issued` (`invoice.constants.ts:219`, `invoice.service.ts:1200-1212`; spec rule 19, line ~3039) vs rule 27 preamble "an issued e-invoice cannot be cancelled" (spec ~3058-3060). Clinic invoices have no UUID/hash/QR/clearance (`Invoice` model `schema.prisma:2282-2354`; `client/src/reports/InvoiceReport.tsx`).
- **Owner**: legal/accountant → owner · **Blocks production**: depends on the clinic's e-invoicing obligations.

### C5-15 — Platform e-invoice chain: voiding an issued-but-unreported document leaves a hole; pre-onboarding hashes are not ZATCA hashes
- **Severity** P2 · **Class** TAX/LEGAL QUESTION + ENHANCEMENT · **Confidence** high
- **Evidence**: an `issued` invoice with e-invoice `pending`/`rejected` may be voided (`subscription.invoices.ts:175-192`, `subscription.repository.ts:142-148`) after it took an ICV and became the next document's PIH (`subscription.repository.ts:194-198`); void documents are never resubmitted (`platform-billing.repository.ts:177-178`). Hash = SHA-256 of canonical JSON (`chain.ts:150-165`), QR built locally for both types (`chain.ts:179-197`).
- **Owner**: provider/legal + engineering · **Blocks production**: with a real ZATCA provider, yes until decided.

### C5-16 — Narrow race: check-in invoice and completion draft can both bill the consultation
- **Severity** P3 · **Class** CONFIRMED BUG (race) · **Confidence** medium
- **Evidence**: `invoiceForAppointment` checks `visitHasConsultation` outside the patient billing lock and on the pooled client (`invoice.service.ts:436`, `invoice.repository.ts:103-104`); its build returns the line without re-checking (`448-452`), while the completion draft reads the check-in invoice under the lock (`137-139`).
- **Fix**: re-check `visitHasConsultation` with `tx` inside `build`. **Test**: none. **Blocks**: no.

### C5-17 — Insurer payments cannot be reversed, and an unallocated remainder can never be allocated later
- **Severity** P3 · **Class** ENHANCEMENT · `insurer-payment.routes.ts` (GET and POST only), `insurer-payment.service.ts:103-142`. **Owner**: accountant/owner.

### C5-18 — Operator *Set bank transfer* is not under the clinic billing lock
- **Severity** P3 · **Class** ENHANCEMENT · `subscription.operator.ts:38-74` (no `withBillingLock`, unlike `changePlan`/`markPaid`/`refund` `77-78`, `114-115`, `170-171`); a double submit can issue two first-period invoices because `period_start = now` differs per request (period key `20261020130000…/migration.sql:7-9`).

### C5-19 — Payment date is free (back- or forward-dated) for any Payments Create holder
- **Severity** P3 · **Class** ENHANCEMENT (cash control) · `payment.validator.ts:15`, `payment.service.ts:72`; the cash summary reads by `payment_date` (`billing.repository.ts:31-41`).

### C5-20 — Missing concurrency/race tests on correct-by-inspection paths
- **Severity** P3 · **Class** MISSING VERIFICATION · no test of two parallel clinic invoice issues (`invoice.service.ts:1171-1173` is correct by inspection; `tests/billing/invoice-state-machine.test.ts` sequential only); currency lock is check-then-write (`billing-settings.service.ts:81-97`, `repository.ts:145-149`).

### C5-21 — Zero-value documents consume numbers
- **Severity** P3 · **Class** ENHANCEMENT · an empty manual draft can be issued as `paid` with an INV number (`invoice.service.ts:771-784`, `1182`); a procedure credit note for a 0.00 line is created with a CN number (`invoice.credit.ts:63-75` — the zero check exists only for the amount path, `78`).

### C5-22 — Console clinic creation accepts any three letters as currency
- **Severity** P3 · **Class** ENHANCEMENT · `platform-tenant.validator.ts:55` (regex) vs ISO list in Billing settings (`billing-settings.validator.ts:7-11`, `shared/currencies.ts`).

### C5-23 — Subscription currency hard-coded SAR and VAT 15 % for every buyer country
- **Severity** P3 (engineering) / TAX question · `subscription.service.ts:214`, `420`, `490`; `subscription.invoices.ts:66-77`, `109`, `249`, `282`; `Plan.currency` exists but is not honoured (`schema.prisma:3191`). See G-list.

---

## (c) Sandbox-vs-real integration matrix

| Integration | Drivers present | Production default | Env refusal in production | Live-provider test | Prerequisites | Status |
|---|---|---|---|---|---|---|
| Payment gateway (SaaS) | `sandbox`, `none` only (`shared/payments/index.ts:100-129`) | `none` (`env.ts:289`) | sandbox refused unless `ALLOW_SANDBOX_BILLING` (`env.ts:402-404`); webhook secret ≥ 32 (`405-407`); tested `tests/config/env-production.test.ts:86-90` | none | D7 gateway choice, merchant account, hosted page/tokenisation, webhook URL, driver per runbook `billing.md:108-124` | **No real driver** — card billing not production-ready; bank transfer works |
| E-invoicing (ZATCA) | `sandbox` only (`shared/einvoicing/index.ts:12-15`, `env.ts:295`) | `sandbox` | **none** | none | ZATCA onboarding (CSR, compliance CSID, compliance checks, production CSID), EGS unit, UBL 2.1 + XAdES, clearance/reporting APIs (`billing.md:103-106`) | **Placeholder in production** (C5-03, C5-15) |
| Seller details | env placeholders (`env.ts:299-304`) | placeholders incl. VAT `300000000000003` | **none** | — | legal entity, VAT and CR numbers, address (D12) | **Not enforced** |
| Clinic e-invoicing (patient invoices) | none | — | — | — | legal answer (G-list) | **Absent** |
| WhatsApp (server-level) | `none`, `log`, `meta` (`env.ts:63-67`, `shared/channels/index.ts:47-60`) | `none` | settings required for `meta` (`env.ts:338-340`); `log` **allowed** in production (marks sent, `shared/channels/log.ts:7-19`) | none | Meta WABA, approved templates | real driver present, unverified live |
| WhatsApp per clinic (Embedded Signup) | Meta Graph (`modules/channel`) | per clinic | — | none | Meta app, `META_*` | not verified here |
| SMS | `none`, `log`, `http` | `none` | settings for `http` (`env.ts:341`); `log` allowed | none | SMS gateway account, sender IDs | real driver present |
| Patient e-mail | `none`, `log`, `smtp` | `none` | `SMTP_HOST` for `smtp` (`env.ts:342`) | none | SMTP relay | real driver present |
| System mail (reset, invitations, billing notices) | memory (test), SMTP, log fallback (`shared/mailer.ts:65-89`) | log fallback when `SMTP_HOST` empty (`deploy/env.production.example:70`) | **none** — silently dropped (`mail.not_configured`) | none | SMTP relay | **risk**: billing notices/invitations lost |
| Storage | `local`, `s3` (`env.ts:150`, `329-345`) | `local` (`deploy/env.production.example:47`) | s3 settings required when chosen | s3 via MinIO only when `S3_TEST_ENDPOINT` (`tests/storage/s3-storage.test.ts:8-12`) | bucket, keys, SSE | real |
| Error tracking | Sentry when DSN (`env.ts:199`) | off | none | none | DSN | optional |
| DNS TXT (custom domains) | system `dns.resolveTxt` + test seam (`modules/tenant-domain/tenant-domain.dns.ts:10-13`) | real | — | none | DNS | real |
| Channels memory driver | test only (`shared/channels/index.ts:50`) | — | — | — | — | test-only |
| Demo / seed data | refused in production (`shared/deployment.ts`, `cli/demo-clinic.ts`, `scripts/seed.ts`) | — | yes | — | — | OK |

---

## (d) Historical adjudication

| Item | Verdict | Fix (file:line) | Test (file:line) | Residual |
|---|---|---|---|---|
| AUD-11 double charge | FIXED for the listed races | clinic billing lock `subscription.service.ts:79-93`; `change` under lock `392-393`; resume pending attempt `478-491`; `refundUnapplied` `100-111`, `302`, `346`, `433`, `498`; sandbox idempotency `shared/payments/sandbox.ts:37-47` | `tests/subscriptions/races.test.ts:190`, `215`, `235`; `tests/billing-webhook/sandbox-gateway.test.ts:64`; `tests/billing-webhook/webhook.test.ts:87` | **C5-01, C5-02** (new double-charge paths) |
| AUD-12 double numbering / over-credit | FIXED | guard + lock `subscription.repository.ts:180-200`; `subscription.invoices.ts:136-168`, `223-230` | `races.test.ts:110`, `124` | — |
| AUD-16 phantom transfer / double refund / void race | FIXED | `subscription.repository.ts:142-159`, `226-227`; `subscription.operator.ts:114-131`, `170-200`; `subscription.state.ts:140-157` | `races.test.ts:137`, `144`, `250`, `265` | — |
| AUD-17 renewal idempotency / run lock | FIXED | period key migration `20261020130000_platform_invoice_period_key/migration.sql:7-9`; `subscription.service.ts:525-544`; `subscription.state.ts:123-127`; `platform-billing.run.ts:46-53` | `races.test.ts:155`, `168`, `275` | per-clinic lock not extended (C5-10) |
| A12-01 operator-cancelled clinic revived | FIXED | `subscription.state.ts:52-63`; `subscription.service.ts:224-226`, `233`, `261` | `races.test.ts:287` | — |
| A12-02 gateway exception mid-renewal | FIXED for renewals | `subscription.service.ts:552-580` (period moves after settle), `478-491` | `races.test.ts:168` | **OPEN for upgrades — C5-02** |
| A8-2 reopened visit unbilled work | **OPEN** | — (`invoice.service.ts:688-691`) | none | C5-12 |
| AUD-14 tx consistency (money paths) | FIXED by inspection | `invoice.service.ts:1222-1223`; `invoice.repository.ts:295`; all money writes use `tx` (payment, refund, credit, insurer, refresh, issue) | detector only `server/src/config/db.ts:25-35` (log mode) | C5-16 uses the pooled client before the lock |
| Currency lock (v1.37 r34) | PASS | `billing-settings.service.ts:81-86`, `92`; `billing-settings.repository.ts:145-149`; `organization.service.ts:68-69` | `tests/billing/currency.test.ts:47` | check-then-write race (C5-20); 3-decimal currencies C5-07 |
| Gateway contract | INCOMPLETE | `shared/payments/gateway.ts:16-85` | sandbox only | C5-09, C5-10 |
| "Paying Math.round(balance)" lesson | FIXED | `server/src/cli/demo-clinic.ts:326` (rounds to cents) | — | — |

---

## (e) Checks

| Check | Result | Evidence |
|---|---|---|
| Later service price change cannot alter issued (or draft) invoice lines | PASS | `invoice.service.ts:157-160`, `747-768`, `1100-1109`, `971-979` |
| Issued invoice lines/amounts immutable via API | PASS (service-level; no DB trigger) | `onDraft` `971-979`; refresh `1079`; only `settle`/overdue/credit columns write issued rows |
| Discount grant + cap enforced server-side on every discount path (PaymentDialog, invoice page, lines, manual draft) | PASS for discount fields; FAIL for price/VAT-flag/line-deletion bypass (C5-05) | `invoice.service.ts:772`, `995-997`, `1004-1030`, `1034`, `1053` |
| One live check-in invoice per appointment | PASS | `20261023100000_front_desk/migration.sql:23`; race handled `invoice.service.ts:455-460` |
| Completion skips consultation after a live check-in invoice | PASS (race C5-16) | `invoice.service.ts:137-144`; `tests/billing/checkin-completion.test.ts` |
| Payment before waiting room (`full_share`/`any_amount`, admit-unpaid with reason) | PASS | `billing-math.ts:207-211`; `invoice.service.ts:480-537`; `appointment.service.ts:737-770`; `tests/billing/checkin-payment.test.ts:77-228` |
| Insurer/patient split, rounding cent to the patient | PASS | `billing-math.ts:68-76`; parity fixture `tests/fixtures/billing-reference.json`; server/client mirrors identical (diff of `shared/billing-math.ts` vs `client/src/components/billing/math.ts`: no difference) |
| VAT half-up per share per line; citizen exemption | PASS (as specified) / TAX question | `billing-math.ts:21`, `60`, `78-84`; spec rule 15 |
| Gap-free yearly numbering under lock (INV, CN), concurrency | PASS | `shared/sequence.ts:89-98`; `tests/billing/sequence.test.ts:16-38` |
| Payments ≤ balance under lock; parallel overpay impossible | PASS | `payment.service.ts:54-62`; `tests/billing/payments.test.ts:120` |
| Duplicate partial payment prevented | FAIL | C5-13 |
| Refund ≤ payment − refunds, parallel refunds | PASS | `payment.service.ts:145-148`; `tests/billing/refunds-credits.test.ts:71`, `82` |
| Credit note ≤ remaining per share, credit due | PASS | `invoice.credit.ts:54-84`; `refunds-credits.test.ts:139-184` |
| Insurer allocations ≤ insurer balance, parallel | PASS | `insurer-payment.service.ts:106-136`; `tests/billing/insurer.test.ts:170` |
| Cancel only before money moved | PASS | `invoice.service.ts:1200-1212`; `tests/billing/review-fixes.test.ts:124`, `136` |
| No-charge visits (rule 27) | PASS | `invoice.service.ts:570-638`; `tests/billing/no-charge.test.ts` |
| Attribution encounter → plan → appointment, SQL twin parity | PASS | `shared/attribution.ts:17-26`; `tests/reports/attribution-parity.test.ts` |
| Printed invoice reconciles | FAIL | C5-04 |
| Clinic currency lock | PASS | see (d) |
| 3-decimal currencies | FAIL (by design, open) | C5-07 |
| Subscription money in integer halalas, VAT half-up, proration | PASS | `shared/subscription-math.ts:22-44`, `92-97`; `tests/shared/subscription-math.test.ts` |
| Trials → past_due → suspended | PASS (code read; tests in `tests/trials/`) | `modules/trial/trial.service.ts:79-107` |
| Dunning 1/3/7 + 14-day grace | PASS | `env.ts:308-317`; `tests/subscriptions/run.test.ts:70` |
| Webhook signature over raw bytes | PASS | `billing-webhook.routes.ts:156` (`express.raw`), `billing-webhook.service.ts:57`; `tests/billing-webhook/webhook.test.ts:47` |
| Duplicate gateway events | PASS | unique `subscription_billing/migration.sql:303`; `webhook.test.ts:59` |
| Interrupted callback re-handled | FAIL | C5-08 |
| Succeeded-but-unapplied payment re-applied | FAIL | C5-01 |
| Upgrade time-out resumed | FAIL | C5-02 |
| Amount verification on callback | FAIL | C5-09 |
| E-invoice chain under `FOR UPDATE` | PASS | `subscription.repository.ts:188-198`; `races.test.ts:110` |
| PCN credit notes never exceed invoice | PASS | `subscription.invoices.ts:218-230`; `races.test.ts:124` |
| Production refuses sandbox e-invoicing / placeholder seller | FAIL | C5-03 |
| Production refuses sandbox gateway | PASS | `env.ts:402-404`; `env-production.test.ts:86-90` |
| Real gateway driver exists | FAIL (decision D7) | `shared/payments/index.ts:129` |
| Entitlement/limit enforcement on downgrade | NOT VERIFIED (read only `subscription.service.ts:357-363`, spec B13) | — |
| Revenue figures (MRR, churn) | NOT VERIFIED | `platform-billing.revenue.ts` not read in depth |

---

## (f) Tax / legal / finance questions (for owner, accountant, counsel — not answered here)

1. **Clinic patient invoices and ZATCA**: are the clinics (as sellers) subject to ZATCA e-invoicing (Phase 1 QR / Phase 2 integration wave)? If yes, clinic invoices need UUID, hash chain, QR and clearance/reporting, and issued invoices must not be cancellable (C5-14).
2. **Healthcare VAT for Saudi citizens**: is the citizen treatment *exempt* or *zero-rated*, and must the invoice show a tax category/reason code? Does it also apply to the insurer's share? (`billing-math.ts:78-84`).
3. **Other operating countries** (EG, AE, KW, QA, BH, OM, JO): which VAT/GST rates, exemptions for medical services, and invoice requirements apply? Should defaults differ from 15 % + citizen exemption (C5-06)?
4. **Rounding**: VAT per share per line, half up, then re-scaled after an invoice discount — acceptable to the tax authorities, or must VAT be computed per invoice / per line after discount allocation (C5-04)?
5. **Discount presentation**: must the tax invoice show line and invoice discounts and VAT after discount?
6. **Invoice language and content**: bilingual (Arabic required?) mandatory fields for a clinic invoice (seller VAT/CR, buyer details, "Tax invoice" title, QR).
7. **Receipts**: is a payment receipt a fiscal document anywhere (numbering, retention)?
8. **Three-decimal currencies**: rounding and display rules for KWD/BHD/OMR/JOD invoices; whether to offer those countries at all (C5-07).
9. **Platform (SaaS) VAT on non-Saudi clinics**: is 15 % KSA VAT right for clinics in other countries (place of supply / export of services), and in SAR (C5-23)?
10. **Operator e-invoicing**: are pre-onboarding (sandbox-chained) platform invoices valid; does the chain restart at onboarding; may an issued-but-unreported or rejected invoice be voided (C5-15)?
11. **Seller identity**: the operator's legal entity, VAT and CR numbers for the seller block (C5-03, D12).
12. **Retention**: clinic invoices, payments and credit notes are deleted with the tenant after the retention period (`shared/tenant-tables.ts:43-44` DELETE list) while platform invoices are kept (`26-29`). Statutory retention period for the clinic's own tax records?
13. **Billing suspended months**: may the operator charge arrears for periods a clinic was suspended (C5-11)?
14. **Card data / PCI scope** of the chosen gateway (hosted page assumed).

---

## (g) Tests the main agent should execute

Server (Jest, one process per folder/file per the memory note):
- `server/tests/billing/` — all 26 files, especially `math.test.ts`, `payments.test.ts`, `refunds-credits.test.ts`, `insurer.test.ts`, `sequence.test.ts`, `discount-grant.test.ts`, `checkin-invoice.test.ts`, `checkin-payment.test.ts`, `checkin-completion.test.ts`, `currency.test.ts`, `no-charge.test.ts`, `review-fixes.test.ts`, `invoice-state-machine.test.ts`, `coverage-split.test.ts`, `plan-invoices.test.ts`, `visit-consultation.test.ts`.
- `server/tests/subscriptions/` — `races.test.ts`, `run.test.ts`, `checkout.test.ts`, `state.test.ts`, `invoices.test.ts`.
- `server/tests/billing-webhook/` — `webhook.test.ts`, `sandbox-gateway.test.ts`, `limits.test.ts`.
- `server/tests/einvoicing/` — `lifecycle.test.ts`, `sandbox.test.ts`.
- `server/tests/platform-billing/` — `console.test.ts`, `revenue.test.ts`.
- `server/tests/shared/subscription-math.test.ts`, `server/tests/shared/operating-countries.test.ts`.
- `server/tests/config/env-production.test.ts`.
- `server/tests/migrations/discount-permission.test.ts`, `server/tests/migrations/subscription-permissions.test.ts`.
- `server/tests/waiting-room/fee-payments.test.ts`, `server/tests/appointments/walk-in-checkin.test.ts`.
- `server/tests/reports/attribution-parity.test.ts`; `server/tests/trials/`.

Client (Vitest):
- `client/src/test/components/billing/math.test.ts`, `PaymentDialog.test.tsx`, `PaymentDialog.discount.test.tsx`, `BillingTab.test.tsx`, `visitBilling.test.ts`.
- `client/src/test/utils/money.test.ts`, `client/src/test/reports/billing-reports.test.tsx`.
- `client/src/test/pages/Invoice.test.tsx`, `Invoice.refund-credit.test.tsx`, `Invoices.test.tsx`, `Payments.test.tsx`, `Today.invoice.test.tsx`, `Today.payment.test.tsx`, `Encounter.invoice.test.tsx`, `AdminBillingSettings.test.tsx`, `Subscription.test.tsx`, `TreatmentPlan.billing.test.tsx`.

Gaps to add as regression tests (none exist): C5-01, C5-02, C5-04, C5-05, C5-08, C5-09, C5-13, C5-16, parallel clinic invoice issue (C5-20), production refusal of sandbox e-invoicing/placeholder seller (C5-03).
