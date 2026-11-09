# Feature Specification: Subscription Billing for Clinics

**Feature Branch**: `032-subscription-billing`

**Created**: 2026-10-19

**Status**: Draft

**Input**: User description: "Subscription billing for clinics — implements MVP Spec §25 part 3 (amendment v1.27: subscriptions, platform invoices and payments, plan changes with proration, trial conversion, renewals, grace periods and dunning; a PaymentGateway port with a sandbox driver now and one KSA-capable driver later chosen by the owner (decision D7 pending — placeholder, flagged) for mada, Visa, Mastercard and Apple Pay with tokenised renewals; bank-transfer invoices for yearly and enterprise plans recorded in the console; the operator's own B2B tax invoices issued as ZATCA Phase 2 e-invoices through an EInvoicingProvider port with a sandbox/stub provider until ZATCA onboarding is done (flagged pending); VAT 15 %; SAR) and §18 (Subscription and platform-invoice state machines); covers phases.md Phase 9 "Subscription billing", "Payment gateway", "Dunning", "Operator e-invoices" and "Revenue metrics". A failed renewal retries on a schedule and notifies the tenant Owner; after the grace period the tenant becomes suspended (read-only, records readable and exportable, nothing deleted — 027's lifecycle); the Owner sees plan, usage against limits, invoices and payment method on a Subscription page in the clinic app and can choose a plan and pay to convert a trial (028 trials, 031 self-service sign-up); every gateway callback is signature-checked, idempotent and recorded; the console's Subscriptions & invoices and Revenue screens show MRR, ARR, net new MRR, churn, ARPA and trial conversion reconciled to invoices. Card data never touches our servers (hosted payment page / tokens only). Patient e-invoicing stays out of scope (decision D15). Prices remain placeholders until decision D4. Every route guarded (tenant Owner or platform finance), audited, and every string in English and Arabic."

## Placeholders pending the owner

The owner asked (2026-10-19) that open decisions do not stop the build: each is built behind a switchable seam and
listed for review.

| Decision | Built now | Pending |
|---|---|---|
| D7 — payment gateway | A **sandbox gateway** that behaves like a hosted payment page with tokenised renewals (success, decline, 3-D Secure-style redirect, refund), behind one gateway seam | Choosing Moyasar / Tap / HyperPay / PayTabs / Checkout.com and its contract; the real driver is a later, small change |
| ZATCA Phase 2 onboarding | A **sandbox e-invoicing provider**: every platform invoice and credit note gets its e-invoice data (unique id, counter, previous-invoice hash chain, QR code) and a *cleared* / *reported* status from the sandbox | Registering the operator's solution unit with ZATCA (CSID), the real provider |
| D4 — prices | Plan prices stay the placeholders of 028 | Real prices |
| Seller details (D12) | The operator's legal name, VAT number, commercial registration and address come from configuration with placeholder values | Real company details |
| VAT outside Saudi Arabia | 15 % VAT on every platform invoice, in SAR, whatever the clinic's country *(amended 2026-11-06, DOC-02: still the built behaviour, `BILLING_VAT_RATE` default 15 at `server/src/config/env.ts:366`, applied to every clinic by `server/src/shared/subscription-math.ts:39-45`; the tax-advice decision is still open, `docs/todo-later.md:711`)* | Tax advice on clinics in the other operating countries (zero-rating of exported services) |

## Clarifications

### Session 2026-10-19

Answered by the agent after checking current practice online (owner preference: auto-pick the recommendation once
verified), each listed for the owner's review.

- Q: How often is a failed renewal retried, and how long before the clinic becomes read-only? → A: Retries on days 1, 3
  and 7 after the first failure; grace period 14 days (suspended on day 14 if still unpaid). A *hard* decline (expired,
  lost or stolen card, closed account) stops the retries and asks the Owner for a new card at once. Owners are reminded
  30 days and 7 days before the saved card expires. (Common SaaS practice: spaced retries over about two weeks, a 7–14
  day grace with reduced access, a card-update flow for expired cards; read-only, never deletion.)
- Q: Which ZATCA Phase 2 track applies to each platform invoice? → A: A clinic with a VAT number receives a *standard*
  tax invoice, cleared in real time before it is shared; a clinic without one receives a *simplified* tax invoice,
  shared at once and reported within 24 hours. Both carry UUID, invoice counter (ICV), previous-invoice hash (PIH) and
  the Phase 2 QR code (TLV, base64); credit notes follow their invoice's track.
- Q: What happens when a cancellation reaches the period end? → A: No charge; the clinic becomes *cancelled* (027: the
  Owner keeps read-only access and export, nothing deleted); choosing a plan and paying reactivates it.
- Q: How are mid-period plan changes priced? → A: Upgrades apply at once with a prorated charge for the days left (VAT
  included); downgrades and cycle changes apply at the next renewal, with no refund for the current period.
- Q: Who manages the subscription in the clinic? → A: The Owner only; Admins keep 028's read of plan and usage.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Convert my trial by card (Priority: P1)

The Owner of a trialing clinic opens *Subscription*, picks a plan and monthly or yearly billing, pays on the gateway's
own page and comes back to an active clinic with a paid tax invoice.

**Why this priority**: Converting trials to paying clinics is milestone M4's revenue outcome.

**Independent Test**: In a trialing clinic, choose a plan, pay with a sandbox test card, return to *Subscription* and see
status active, the next renewal date, the saved card (brand and last four digits) and a paid invoice with its QR code.

**Acceptance Scenarios**:

1. **Given** a trialing clinic, **When** the Owner opens *Subscription*, **Then** the current plan, trial days left and the public plans with monthly and yearly prices (VAT shown) appear.
2. **Given** a chosen plan and cycle, **When** the Owner continues, **Then** the gateway's payment page opens (no card field on our pages).
3. **Given** a successful payment, **When** the Owner returns, **Then** the clinic is active on that plan, the period runs from today and a paid invoice is listed.
4. **Given** a declined payment, **When** the Owner returns, **Then** the clinic is still trialing and a clear message offers to try again.
5. **Given** a past-due or trial-ended suspended clinic, **When** the Owner pays, **Then** the clinic becomes active again at once.

---

### User Story 2 - Renew automatically, with dunning when a renewal fails (Priority: P1)

At the end of each period the saved card is charged. When a charge fails it is retried on a schedule, the Owner is
told each time, and after the grace period the clinic becomes read-only until someone pays.

**Why this priority**: Without renewals and dunning, paid clinics silently stop paying or are cut off without warning.

**Independent Test**: Move an active subscription to its period end with a card that succeeds (new period, new paid
invoice), then with a card that fails (past due, Owner notified, retries on the schedule, suspended after grace, active
again after paying).

**Acceptance Scenarios**:

1. **Given** an active subscription at its period end, **When** the renewal charge succeeds, **Then** a new period starts and a paid invoice is issued.
2. **Given** a failing card, **When** the renewal charge fails, **Then** the clinic becomes past due and the Owner is notified in the bell and by e-mail with a *Pay now* link (an expired or blocked card asks for a new card instead of retrying).
3. **Given** a past-due subscription, **When** each retry day comes, **Then** the charge is tried again and the Owner is told the result.
4. **Given** the grace period has ended unpaid, **When** the daily run passes, **Then** the clinic becomes suspended (read-only, records readable and exportable, nothing deleted).
5. **Given** a past-due or suspended clinic, **When** the Owner pays the open invoice, **Then** the clinic becomes active and the period continues.

---

### User Story 3 - See my plan, usage, invoices and card (Priority: P2)

The Owner sees the plan, billing cycle, next renewal date and amount, usage against limits, every platform invoice
(download the tax invoice), and the saved card with a way to replace it.

**Why this priority**: Owners must trust what they pay for and fix a failing card themselves.

**Independent Test**: An active clinic's *Subscription* page lists invoices newest first with status and total, downloads
an invoice as a bilingual PDF with its QR code, and replaces the card through the gateway's page.

**Acceptance Scenarios**:

1. **Given** an active clinic, **When** the Owner opens *Subscription*, **Then** plan, cycle, next renewal date and amount, usage against limits and the masked card appear.
2. **Given** an issued invoice, **When** the Owner downloads it, **Then** a bilingual tax invoice with the seller and buyer details, VAT and the QR code opens.
3. **Given** a card about to expire or failing, **When** the Owner chooses *Replace card*, **Then** the gateway's page saves a new card and the next charge uses it.
4. **Given** an Admin or any other role, **When** they open *Subscription*, **Then** it is not offered (Owner only).

---

### User Story 4 - Change plan or cancel (Priority: P2)

The Owner upgrades now (paying the prorated difference), downgrades or switches billing cycle from the next renewal, or
cancels at the period end and can undo it before then.

**Why this priority**: Clinics grow and shrink; plan changes without calling the operator reduce churn and support load.

**Independent Test**: Upgrade mid-period (prorated charge, new plan at once), schedule a downgrade (takes effect at
renewal), cancel at period end then resume, and let a cancellation reach its end.

**Acceptance Scenarios**:

1. **Given** an active subscription, **When** the Owner upgrades, **Then** the prorated difference is charged and the new plan applies at once.
2. **Given** an active subscription, **When** the Owner downgrades or switches cycle, **Then** the change is shown as scheduled and applies at the next renewal.
3. **Given** a downgrade whose plan limits are below current usage, **When** the Owner confirms, **Then** a warning lists what is over the limit (nothing is removed; new records beyond the limit are refused after the change).
4. **Given** an active subscription, **When** the Owner cancels, **Then** it stays active until the period end and *Resume* undoes the cancellation.
5. **Given** a cancellation reaching the period end, **When** the daily run passes, **Then** no charge is made and the clinic becomes cancelled (Owner read-only and export, nothing deleted).

---

### User Story 5 - Manage subscriptions and invoices in the console (Priority: P2)

Platform finance sees subscriptions by status, renewals due and dunning stage, and platform invoices with their
e-invoice status; issues bank-transfer invoices for yearly and enterprise clinics; marks an invoice paid with a
reference; voids, retries, refunds and resends.

**Why this priority**: Yearly and enterprise clinics pay by bank transfer, and failed payments need an operator.

**Independent Test**: In the console, put a clinic on a yearly bank-transfer subscription (invoice issued with a due
date), mark it paid with a reference (clinic active), retry a failed card charge, refund a payment (credit note issued)
and void an unpaid invoice.

**Acceptance Scenarios**:

1. **Given** platform finance, **When** they open *Subscriptions & invoices*, **Then** subscriptions by status with renewals due and dunning stage, and invoices with e-invoice status, are listed with filters.
2. **Given** a clinic, **When** finance sets a bank-transfer subscription (plan, cycle), **Then** an invoice is issued with a due date and sent to the Owner.
3. **Given** an open bank-transfer invoice, **When** finance marks it paid with the transfer reference, **Then** the invoice is paid and a past-due clinic becomes active.
4. **Given** a paid card invoice, **When** finance refunds all or part of it with a reason, **Then** the gateway refunds and a credit note is issued.
5. **Given** an unpaid invoice, **When** finance voids it with a reason, **Then** it is void (a cleared invoice is cancelled by a credit note instead).
6. **Given** a support or viewer operator, **When** they open the screens, **Then** they can read but not change anything.

---

### User Story 6 - Issue the operator's tax invoices as e-invoices (Priority: P2)

Every platform invoice and credit note is an e-invoice: numbered in sequence, chained to the previous one by hash,
carrying a QR code, cleared (business buyer with a VAT number) or reported (other buyers) with the e-invoicing provider
before it is shared.

**Why this priority**: Saudi law requires the operator's own invoices to follow ZATCA Phase 2.

**Independent Test**: Issue invoices for a clinic with a VAT number and one without, and see each with its counter,
hash chain, QR code, invoice type (standard / simplified) and a cleared or reported status from the sandbox provider;
a provider failure leaves the invoice pending and it is retried.

**Acceptance Scenarios**:

1. **Given** a clinic with a VAT number, **When** an invoice is issued, **Then** it is a standard tax invoice cleared with the provider before the Owner can download it.
2. **Given** a clinic without a VAT number, **When** an invoice is issued, **Then** it is a simplified tax invoice reported to the provider.
3. **Given** the provider is unavailable, **When** an invoice is issued, **Then** it stays pending, is retried, and finance sees it in the e-invoice status filter.
4. **Given** a sequence of invoices, **When** each is issued, **Then** its counter is the next number and its hash chain points at the previous invoice.

---

### User Story 7 - Read revenue reconciled to invoices (Priority: P3)

Platform owners and finance see MRR, ARR, net new MRR (new, expansion, contraction, churn), logo and revenue churn,
ARPA and trial conversion by month and plan, and export them.

**Why this priority**: The operator manages the business by these numbers once clinics pay.

**Independent Test**: With a set of subscriptions and invoices over several months, the Revenue screen's figures match
hand calculations, and each month's MRR movement can be traced to the invoices behind it.

**Acceptance Scenarios**:

1. **Given** active subscriptions, **When** finance opens *Revenue*, **Then** MRR (yearly plans counted monthly), ARR and ARPA for the current month appear.
2. **Given** a month with new, upgraded, downgraded and cancelled subscriptions, **When** the month is shown, **Then** net new MRR splits into new, expansion, contraction and churn that add up.
3. **Given** trials that ended in the month, **When** the month is shown, **Then** trial conversion = trials converted ÷ trials ended.
4. **Given** the screen, **When** finance exports, **Then** a CSV with the same figures by month and plan downloads.

---

### Edge Cases

- A gateway callback arrives twice, out of order or after the Owner already returned: the result is applied once; a repeat changes nothing.
- A callback with a wrong signature: refused, recorded, nothing changed.
- The Owner closes the payment page: the pending payment expires; the clinic is unchanged.
- The Owner pays twice for the same invoice (two tabs): the second payment is refunded automatically and recorded.
- An upgrade charge fails: the plan does not change.
- A renewal falls on a day the gateway is down: the charge is retried as a failed attempt on the dunning schedule.
- A suspended clinic (operator reason) cannot pay its way out: only reactivation by the operator lifts an operator suspension (027 rule P10).
- A plan is retired while subscribed: existing subscriptions keep renewing on it until changed.
- A plan's price changes: existing subscriptions pay the new price from their next renewal (028: price changes apply at next renewal).
- A trialing clinic that never pays: unchanged from 028 — past due at trial end, suspended after the grace period, nothing deleted.
- An invoice total rounding: amounts in SAR with two decimals; VAT computed on the invoice subtotal and rounded half up.
- Proration when the period has 0 days left: no charge, the upgrade applies.
- The e-invoicing provider rejects an invoice: the invoice stays issued-but-rejected, finance sees the error, and a corrected invoice is issued after a credit note.
- A clinic changes its VAT number: future invoices use the new one; issued invoices never change.

## Requirements *(mandatory)*

### Functional Requirements

**Subscriptions**

- **FR-001**: Each clinic MUST have at most one live subscription with a plan, a billing cycle (monthly / yearly), a
  billing method (card / bank transfer), the current period, a status and, for card billing, a saved payment method
  reference.
- **FR-002**: Subscription status MUST follow its own state machine — *incomplete* (first payment pending) → *active*
  → *past_due* (a charge or a bank-transfer invoice is overdue) → *active* (paid) or *unpaid* (grace ended); *active* →
  *canceled* (at period end after a cancellation) — and drive the clinic's 027 status: active ↔ *active*,
  past_due ↔ *past_due*, unpaid ↔ *suspended* (cause *payment_failed*), canceled ↔ *cancelled*.
- **FR-003**: Converting a trial (or a past-due / trial-ended suspended clinic) by card MUST start a period of the
  chosen cycle from the payment date and make the clinic active only once the payment is confirmed by the gateway.
- **FR-004**: An operator suspension (cause *operator*) MUST NOT be lifted by a payment.

**Payments and gateway**

- **FR-005**: Card details MUST be entered only on the gateway's page; our system stores a token reference and the
  card's brand, last four digits and expiry for display, never the card number or security code.
- **FR-006**: Every gateway callback MUST be checked for its signature (refused and recorded otherwise), recorded with
  its event id, and applied once (a repeat or an out-of-order event changes nothing it should not).
- **FR-007**: The payment result MUST be confirmed with the gateway server-to-server; the Owner's return to our page is
  never proof of payment.
- **FR-008**: A second successful payment of the same invoice MUST be refunded automatically and recorded.
- **FR-009**: A sandbox gateway MUST be available (test cards for success, decline and a 3-D-Secure-style step,
  refunds) and selected by configuration; the real driver (D7) plugs into the same seam.

**Renewals and dunning**

- **FR-010**: At the period end an active card subscription MUST be charged with the saved token for the next period's
  invoice; success starts the next period.
- **FR-011**: A failed charge MUST make the subscription and clinic past due, notify the Owner (bell and e-mail with a
  *Pay now* link) and retry on days 1, 3 and 7 after the first failure (configurable); each retry result is notified.
  A hard decline (expired, lost or stolen card, closed account) MUST stop the retries and ask for a new card.
- **FR-012**: When the grace period (14 days after the first failure, configurable) ends unpaid, the subscription MUST
  become unpaid and the clinic suspended (read-only, records readable and exportable, nothing deleted).
- **FR-012a**: The Owner MUST be reminded (bell and e-mail) 30 days and 7 days before the saved card expires, with a
  *Replace card* link.
- **FR-013**: Paying the open invoice (Owner by card, or finance marking a bank transfer paid) MUST make a past-due or
  payment-suspended clinic active again; the period dates do not move.
- **FR-014**: A bank-transfer subscription MUST issue each period's invoice at the period start with a due date (14 days,
  configurable); an unpaid invoice past its due date makes the clinic past due and follows FR-012.

**Plan changes and cancellation**

- **FR-015**: An upgrade (higher monthly-equivalent price) MUST charge the prorated difference for the days left in the
  period (VAT included) and apply the new plan at once; if the charge fails nothing changes.
- **FR-016**: A downgrade or a cycle change MUST be scheduled for the next renewal, shown on *Subscription* and cancellable
  until then; a downgrade below current usage warns with the limits exceeded and removes nothing.
- **FR-017**: The Owner MUST be able to cancel at the period end and resume before then; at the period end a cancelled
  subscription is not charged and the clinic becomes cancelled (Owner read-only and export, nothing deleted).

**Invoices and e-invoicing**

- **FR-018**: Every charge MUST be backed by a platform invoice with lines (plan, cycle, period or proration), subtotal,
  VAT at 15 %, total in SAR, a yearly sequence number, seller and buyer details (the clinic's legal name, VAT number and
  address when known), status *draft → issued → paid* or *void*, and a bilingual PDF.
- **FR-019**: Every platform invoice and credit note MUST be submitted to the e-invoicing provider as a ZATCA Phase 2
  e-invoice: standard (cleared in real time before it is shared) when the buyer has a VAT number, simplified (shared
  at once, reported within 24 hours) otherwise, with a unique id, an invoice counter, the previous invoice's hash, the
  Phase 2 QR code and the provider's status; a provider failure leaves it pending and retried (a simplified invoice is
  still reported within the 24 hours).
- **FR-020**: A refund or a correction of a cleared or reported invoice MUST be issued as a credit note linked to it;
  only an invoice never shared (draft, or pending clearance) may be voided.
- **FR-021**: A sandbox e-invoicing provider MUST be available and selected by configuration; the real provider plugs
  into the same seam once ZATCA onboarding is done.

**Clinic app**

- **FR-022**: Owners MUST have a *Subscription* page (one click from the account menu and from the trial / past-due
  banners) with plan, cycle, status, next renewal date and amount, scheduled changes, usage against limits, the masked
  card with *Replace card*, invoices with download, and the plan / cycle choice with prices including VAT.
- **FR-023**: The trial, past-due and suspended banners MUST link Owners to *Subscription* with the action they need
  (*Choose a plan*, *Pay now*).

**Console**

- **FR-024**: Platform owners and finance MUST be able to list and filter subscriptions (status, plan, cycle, method,
  renewal due, dunning stage) and invoices (status, e-invoice status, clinic, period), see one subscription with its
  history, and: set a bank-transfer subscription, mark an invoice paid with a reference, retry a charge, refund a
  payment (full or part, with a reason), void an invoice (with a reason), resend an invoice, change a plan; support and
  viewers read only.
- **FR-025**: The console's *Revenue* screen MUST show, by month and plan: MRR (yearly ÷ 12), ARR (MRR × 12), net new MRR
  split into new, expansion, contraction and churn, logo churn, revenue churn, ARPA and trial conversion, each
  reconcilable to the invoices and subscription changes behind it, with CSV export.

**Cross-cutting**

- **FR-026**: Every clinic-side change MUST be recorded in the clinic audit log and every console action in the platform
  audit log (reason where required); every route is restricted to the clinic Owner or the platform roles above.
- **FR-027**: Amounts MUST be SAR with two decimals; VAT computed on the subtotal and rounded half up; plan prices are
  VAT-exclusive.
- **FR-028**: Every new screen, e-mail and PDF MUST exist in English and Arabic, right-to-left in Arabic.

### Key Entities *(include if feature involves data)*

- **Subscription**: one live per clinic — plan, cycle, billing method, status, current period, scheduled change,
  cancel-at-period-end flag, grace end, payment method reference, status history.
- **Payment method**: the gateway's token reference with brand, last four digits and expiry (display only).
- **Platform invoice**: number, clinic, subscription, lines, subtotal, VAT, total, currency, status, due date, seller
  and buyer snapshot, e-invoice data (type, unique id, counter, previous hash, own hash, QR, provider status and
  message), PDF.
- **Platform credit note**: number, linked invoice, amount, reason, e-invoice data like an invoice.
- **Platform payment**: invoice, amount, method (card / bank transfer), gateway reference or transfer reference,
  status (pending / succeeded / failed / refunded), attempt number, received at.
- **Gateway event**: provider, event id (unique), type, signature valid, payload digest, processed at, outcome.
- **Revenue movement**: per subscription change — month, plan, MRR before and after, kind (new / expansion /
  contraction / churn / reactivation) — the trail behind the Revenue figures.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An Owner converts a trial to a paid plan in under 3 minutes from opening *Subscription* (sandbox card).
- **SC-002**: Replaying any gateway callback 10 times changes nothing after the first application (no double charge, no
  double invoice, no double status change) — verified for every callback type.
- **SC-003**: The Owner is notified of a failed renewal within 1 hour of the failure, and a past-due clinic becomes
  suspended no earlier and no later than the day its grace period ends.
- **SC-004**: For any month, MRR on the Revenue screen equals the sum of the monthly-equivalent amounts of the
  subscriptions active at month end, and net new MRR equals new + expansion − contraction − churn, to the halala.
- **SC-005**: 100 % of issued platform invoices and credit notes carry e-invoice data and a provider status; none is
  downloadable by the Owner before it is cleared (standard) or reported (simplified).
- **SC-006**: No card number or security code is ever stored or logged by our system (verified by a scan of the
  database, logs and requests in tests).
- **SC-007**: Every new string exists in English and Arabic, and the *Subscription* page and the PDFs read correctly
  right-to-left.

## Assumptions

- Plan prices are VAT-exclusive; invoices add 15 % VAT. Billing is in SAR for every clinic (see placeholders).
  > **Amended 2026-11-06 (DOC-02):** still true in code (`server/src/config/env.ts:366`); whether clinics outside Saudi Arabia are zero-rated or excluded is an owner decision awaiting tax advice (`docs/todo-later.md:711`).
- The clinic's legal name, VAT number and address on invoices come from the organisation profile (name, tax id) and the
  main branch address; a missing VAT number makes the invoice simplified.
- 028's trial rules stay: a trial that is not converted becomes past due, then suspended (cause *trial_ended*);
  conversion is US1. A new cause *payment_failed* joins *operator* and *trial_ended*.
- The dunning schedule (retries on days 1, 3, 7; grace 14 days) and the bank-transfer due date (14 days) are
  configurable defaults.
- Coupons, discounts, metered billing, multiple currencies, and patient e-invoicing (D15) are out of scope.
- Only the clinic Owner manages the subscription; Admins keep 028's read of plan and usage (`GET /plan`).
- Platform roles follow the 027 console matrix: platform owner and finance change billing; support and viewer read.
- The real gateway and e-invoicing provider are later, small changes behind the seams built here; this feature is
  complete with the sandbox drivers.
