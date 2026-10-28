# Feature Specification: Three-Decimal Currencies (FIN-04)

**Feature Branch**: `045-three-decimal-currencies`

**Created**: 2026-10-27

**Status**: Implemented on its branch, merge on the owner's go (AGENTS.md Lane 3 — H1 spec amendment, H4 money). Worked in its own worktree while 044's gate runs
(owner, 2026-10-27: "make new worktree to finish other waves if not depend on each other"); the money paths it touches
(clinic billing) are not the ones 044 changed (platform subscription billing, which stays SAR).

**Input**: `docs/audits/2026-10-25-production-readiness/08-findings-register.md` **FIN-04** (P1, launch for KW / BH / OM /
JO): KWD, BHD, OMR and JOD have three minor digits (fils / baisa) but are stored, validated, computed and printed at two,
while sign-up assigns them to Kuwait, Bahrain, Oman and Jordan clinics. Owner decision 2026-10-26: **full 3-decimal
support** (not a sign-up restriction).

## Background

Every clinic money amount — service prices, provider fees, the default consultation fees, procedure and treatment-plan
prices, invoice lines, shares and taxes, payments, refunds, credit notes, insurer payments and allocations — is a
`Decimal(12,2)` or `Decimal(10,2)` column, validated as "at most two decimals", computed in integer **cents** (×100) and
printed with two decimals. For a Kuwaiti clinic a 12.345 KWD price cannot be entered, VAT and co-payment splits round to
0.01 instead of 0.001, and every document shows two decimals. Nothing is silently truncated (the validator refuses), so
the defect is precision and presentation, not corruption.

## User Stories

### US1 — A three-decimal clinic prices, bills and collects in fils (P1)
A clinic whose currency is KWD, BHD, OMR or JOD enters a service at 12.345, bills it, splits it with an insurer, charges
tax, takes a part payment of 5.125, refunds 0.005 and issues a credit note — every amount keeps three decimals, shares and
taxes round half-up to 0.001, and the totals add up exactly.

**Acceptance**: the invoice's lines, shares, taxes, totals, paid amounts and balances are exact to 0.001 and identical on
the server and in the clinic app's preview (the shared billing rules, parity-tested); an amount with a fourth decimal is
refused with the route's validation error (422 on the billing routes — 022's contract — 400 elsewhere), the
field named, never truncated.

### US2 — Two-decimal clinics are unchanged (P1)
A SAR, AED, QAR or EGP clinic behaves exactly as today: amounts are entered and shown with two decimals, a third decimal
is refused as before, and every existing rounding result is identical (the existing parity fixture passes unchanged).

### US3 — Every view, print, export and message shows the currency's own decimals (P1)
Screens, the invoice / receipt / credit-note / statement / cash-summary PDFs, the reports and their CSV exports, the
dashboard, the segment builder, patient balances and the `{{invoice_amount}}`-style message placeholders show three
decimals for a three-decimal currency and two otherwise; money inputs step by 0.001 or 0.01 accordingly.

## Requirements

- **FR-001** One table of minor digits per currency (`shared/currency-units.ts`, mirrored on the client): SAR / AED / QAR /
  EGP 2, KWD / BHD / OMR / JOD 3; any other ISO currency takes its CLDR default clamped to 2–3 (a currency with fewer, e.g. JPY, keeps two — no clinic
  loses decimals it stored before). A percentage (invoice discount in percent, rates) keeps two decimals. The organisation's currency
  (locked once it has billed — MVP v1.37 rule 34) fixes the digits of all its money.
- **FR-002** Clinic money columns widen to `Decimal(13,3)` (an additive change: every stored value keeps its value; the
  integer part keeps at least its current range). Platform (SaaS) billing columns are untouched (SAR, two decimals).
- **FR-003** Billing math works in the currency's own minor units (×10^digits) instead of cents; for a two-decimal
  currency the results are bit-for-bit those of today (the existing fixture), and a three-decimal fixture section proves
  the new cases; the client mirror follows line by line.
- **FR-004** Every clinic money input accepts at most the currency's digits — a fourth decimal (or a third for a
  two-decimal currency) is refused with the route's validation error (422 on the billing routes, 400 elsewhere), the
  field named; platform money inputs keep two decimals.
- **FR-005** Every clinic money amount in an API answer is a string with the currency's digits ("12.345", "12.50").
- **FR-006** The clinic app formats money with the currency's digits (Intl currency style, Arabic and English digits as
  today), money inputs step by the currency's smallest unit, and the PDFs, CSV exports, reports, dashboard, segment
  filters and message placeholders follow the same digits.
- **FR-007** The demo clinic stays SAR; platform subscription billing, plans and the operator console stay SAR / two
  decimals.

## Success criteria
- A KWD clinic completes US1 end to end in the server suite and the clinic app's tests; a SAR clinic's existing billing
  suites and the parity fixture pass unchanged.
- No `toFixed(2)`, `* 100` cents conversion or two-decimal money regex remains on a clinic money path (an architecture
  test lists the allowed platform ones).

## Out of scope
- Cash rounding (e.g. 5-fils coins) — not a legal requirement found; prices are exact to 0.001.
- Converting an existing organisation's currency (still locked once billed).
- Platform subscription prices in currencies other than SAR.
