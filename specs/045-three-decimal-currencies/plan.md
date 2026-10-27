# Implementation Plan: Three-Decimal Currencies (FIN-04)

**Branch**: `045-three-decimal-currencies` | **Spec**: [spec.md](./spec.md) | **MVP**: v1.43 (§12 *Money precision*, §19)

## Summary

Make every clinic money path carry the organisation currency's minor digits (2 or 3) instead of a hard-wired two:
widen the columns, generalise the billing math from cents to *minor units*, validate and format by the currency, and
follow through prints, exports, reports, segments and message placeholders. Two-decimal clinics stay bit-for-bit the
same. Platform (SaaS) billing is out of scope (SAR).

## Technical approach

- **Minor digits** — `server/src/shared/currency-units.ts`: `minorDigits(currency)` (explicit table for the eight
  operating currencies, CLDR default via `Intl.NumberFormat(...).resolvedOptions().maximumFractionDigits` otherwise,
  clamped 0–3), `toMinor(value, digits)`, `fromMinor(minor, digits)`, `formatAmount(value, digits)`, `hasAtMostDigits`.
  Client mirror `client/src/utils/currencyUnits.ts`; a parity fixture (`tests/fixtures/currency-units.json`, copied to
  the client) like 022's billing fixture.
- **Organisation digits** — as built: `shared/currency-context.ts` registers a loader on the request context
  (`setOrganizationLoader`); `authenticate`, the console's tenant scope and `runAsOrganization` (jobs, workers, CLIs) load
  the digits once per request / unit of work from the organisation's currency, cached in Redis for five minutes under
  `currencyKey(organization)`; `currencyChanged()` (Billing settings, organisation update) drops the cache and switches the
  digits for the rest of that request. `clinicDigits()` / `toUnits` / `fromUnits` / `amount` / `zero` read them; in tests a
  clinic context without loaded digits throws instead of rounding to two.
- **Billing math** — `shared/billing-math.ts`'s arithmetic is unit-agnostic already (integers + `mulDivRound`); only
  `toCents` / `fromCents` assume 100. They become `toMinor` / `fromMinor` with `digits`; `toCents` / `fromCents` stay as
  `digits = 2` wrappers only where the platform needs them (none on clinic paths — an architecture test refuses them
  under the clinic billing modules). Callers: `invoice.calc.ts`, `invoice.service.ts`, `invoice.credit.ts`,
  `payment.service.ts`, `insurer-payment.service.ts`, `billing.service.ts`, `encounter.visit-category.ts`,
  `report.revenue.ts` / `report.outstanding.ts` / `report.dashboard.ts` / `report.service.ts` / `report.csv.ts`,
  `communication.triggers.ts`. `shared/money.ts` `money(x)` / `roundMoney(x)` take `digits` (default 2 kept only for the
  platform callers; clinic callers pass the organisation's).
- **Schema** — migration `…_money_three_decimals`: every clinic money column (42 — Organization fees, User fees,
  Service.default_price, Procedure, TreatmentPlan, PlannedProcedure, Invoice, InvoiceItem, Payment, CreditNote,
  InsurerPayment, InsurerPaymentAllocation) `ALTER COLUMN … TYPE numeric(13,3)` — widening only (`-- rollback-safe:`
  note: an older release reads the same values; it formats with two decimals). Segment SQL casts `numeric(12,2)` →
  `numeric(13,3)`.
- **Validation** — `clinicMoneyBody(field)` in `shared/validation.ts`: an async custom validator that reads the actor's
  organisation digits (`req.user.organization_id`) and refuses more decimals than the currency has
  (`validation.invalid_value`, the field named); every clinic money validator moves to it; `moneyBody` stays two-decimal
  for the platform validators. `billing-settings.validator` fee regex, `report.validator` `min_balance`, segment-filter
  money values (`shared/segment-filters.ts` + client mirror) follow the digits (segment filters receive the digits from
  the service).
- **Answers** — services format money with `fromMinor(..., digits)` / `money(x, digits)`; `'0.00'` literals become
  `zero(digits)`.
- **Messages** — `shared/message-placeholders.ts` `formatAmount(amount, currency)` uses the digits (client mirror and
  the placeholder fixture follow).
- **Client** — `formatMoney` drops the forced two digits (uses `minorDigits(currency)` for min = max fraction digits);
  `useCurrency()` hook (`currency`, `digits`, `step`) from the session's organisation; every `step="0.01"` money input →
  `step={step}`; `toFixed(2)` on money → `fixedMoney(x, digits)`; `'0.00'` defaults → `zero(digits)`; mirrors
  `components/billing/math.ts`, `components/messages/placeholders.ts`, `components/segments/filters.ts` /
  `describe.ts`; `api/payments.ts refundableOf`; `InsurerPaymentDialog` local cents helpers; prints
  `InvoiceReport` / `CreditNoteReport` `toFixed(2)`.
- **Out of scope** — platform: `subscription-math.ts`, subscription / platform-billing modules, plans, admin console,
  `PlatformInvoiceReport`; demo clinic (SAR).

## Tests first (each seen failing on `master`)
- Server: `tests/billing/currency-units.test.ts` (fixture); `tests/billing/math.test.ts` + fixture `toMinor` cases with
  digits 2 and 3 and lineShares / invoiceTotals cases in fils; `tests/billing/three-decimals.test.ts` — a KWD clinic:
  service 12.345, provider fee, invoice with a 50 % insurer split and 5 % tax, partial payment 5.125, refund 0.005,
  credit note, balances, a 12.3456 price refused, CSV / report totals in three decimals, a SAR clinic refusing 12.345;
  segment filter value 0.005 for KWD; message placeholder `{{invoice_amount}}` "12.345 KWD"; the migration keeps values
  (`tests/migrations/money-three-decimals.test.ts`); an architecture test: no `toCents` / `fromCents` / `toFixed(2)` /
  two-decimal regex under clinic billing paths.
- Client: `currencyUnits` parity; `formatMoney` KWD three digits in en / ar; `PaymentDialog` / `InvoiceLineDialog` step
  0.001 for a KWD session; billing math mirror fixture; placeholders mirror; segment filters mirror.

## Constitution Check
| Principle | Status |
|---|---|
| I. Spec first — MVP v1.43 §12 *Money precision* + §19 column precision before code | ✅ |
| II. Roadmap — phases.md *audit Wave 1 (045)* | ✅ |
| III. Bilingual — no new user text beyond the validation message (exists) | ✅ |
| IV. Design system — kit inputs only | ✅ |
| V. Layering — math stays pure in `shared/`, mirrored on the client with fixture parity | ✅ |
| VI. Migrations — additive widening, `migrate dev`, migration-safety note | ✅ |
| VII. Tenancy — digits per organisation, read under its context | ✅ |
| VIII. Audit — unchanged (amounts are audited as values) | ✅ |
| IX. Tests first | ✅ |
