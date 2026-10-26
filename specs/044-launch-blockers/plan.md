# Implementation Plan: Launch Blockers (Wave 1)

**Branch**: `044-launch-blockers` | **Date**: 2026-10-26 | **Spec**: [spec.md](./spec.md)

## Summary

Seven Wave 1 items of the 2026-10-25 audit (1.5 → feature 045). Designs come from the audit papers (`evidence/C1`, `C2`,
`C4`, `C5`, `C6`) re-traced in the code on 2026-10-26.

## Designs

- **TEN-01**: table `waiting_displays` (id, organization_id, branch_id, name, key_hash char(64) unique, created_by,
  created_at, last_seen_at, revoked_at, revoked_by), at most 5 live per branch. The key carries the organisation id so
  the lookup runs under row-level security (`runAsOrganization`) — no bypass change. It is opaque (not a JWT), so
  `authenticate` refuses it on every other route by construction. `appointment.routes.ts` registers
  `GET /calls` with `authenticateDisplay` *before* `router.use(authenticate)`; any other `Authorization` falls through
  (`next('route')`) to the staff route. The display feed forces the key's branch and the clinic's today, drops
  `called_by_id`, and answers no calls unless `call_mode = display`. Client: `/waiting-display` outside `ProtectedRoute`,
  `AuthContext` skips the cookie restore there, the key from `#key=` kept in localStorage, its own `fetch` with
  `credentials: 'omit'`.
- **MSG-01/02/06**: `parseCredentials` requires `app_secret`; `verify` refuses a manual row without it; `webhookOf(row)`
  `{ url: CLIENT_URL/api/v1/webhooks/whatsapp/<token>, verify_token }` in the PUT answer and a step-up GET; signature
  failures recorded through `shared/platform-errors.ts`; the shared route on with `META_APP_SECRET`; handshake with
  `META_WEBHOOK_VERIFY_TOKEN`; tenant route processes only its own organisation.
- **FIN-01/02**: `settleAndMarkPaid` transaction (model: `payInvoiceByTransfer`) with `paid_by_payment_id`; a succeeded
  unapplied payment re-applied on redelivery and in `chargeOpenInvoice` / `pay`; a reconciliation step first in the billing
  run; `change` resumes a pending upgrade attempt with its own payment id as key, 504 on an unknown outcome, the billing
  run resumes stale ones; `applyUpgradeFromInvoice` from the proration line; `applyUpgrade` compare-and-set.
- **FIN-03**: production with `EINVOICE_PROVIDER=sandbox` needs `ALLOW_SANDBOX_EINVOICING=true`; a non-sandbox provider
  refuses placeholder / empty `SELLER_*`; `einvoice_provider` on invoices and credit notes; the PDF title and a banner
  for sandbox documents.

## Constitution Check

| Principle | Status |
|---|---|
| I. Spec first — MVP v1.42 amends §8 r26, §13 r22, §25 P20/P23 and B-rules, App. B, §19, §20 | ✅ |
| II. Roadmap — phases.md item *audit Wave 1 (044)* | ✅ |
| III. Bilingual — every new string in en/ar | ✅ |
| IV. Design system — kit components only | ✅ |
| V. Envelope — new routes through `utils/response.ts` | ✅ |
| VI. Layering — Prisma in repositories; recorded, additive migrations | ✅ |
| VII. Security — the display key never opens another route; webhook secrets required; production refusals | ✅ |
| VIII. Tenancy — new table under forced RLS, classified; display lookup under `runAsOrganization` | ✅ |
| IX. Tests — written first, forced interleavings for the money races | ✅ |
