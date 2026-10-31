# Quickstart — 057 Pricing agreement

**Walk it (clinic billing — H4, before the merge):**

1. **Accept as a fixed price** — a presented plan with two phases → *Accept plan* → *Pricing: Fixed price* → agreed total 3,000 → *By phase* → the phase
   amounts default to 1,000 / 2,000 (in proportion to the items) and a running sum shows → *Accept plan*.
2. **Bill phase 1** — the plan page's *Agreement* card → *Bill 1. …* → a draft cash invoice with one *Plan agreement* line of 1,000; pressing it again is refused
   (*This would bill more than the plan's agreed price…*).
3. **Credit and re-bill** — issue it, credit 400 → *Bill 1. …* now bills 400; *Bill 2. …* bills 2,000; a third try is refused.
4. **A visit of that plan** — open a visit linked to a planned crown and add an unplanned filling → the visit invoice holds the filling only.
5. **Per session** — accept another plan with no pricing choice: it bills item by item exactly as before.

## Gate (2026-10-31, worktree `clinic_system_wt_claude`, disposable Postgres/Redis)

- Server: `tsc` (src + tests) clean; Jest, one file per process — new: `billing/plan-agreement` 9 (acceptance choices and refusals, SC-001 by phase with a credit
  note, full schedule and cancelled-invoice release, SC-003 two simultaneous bills → one, cash only with VAT, SC-002 visits, SC-004 per-session plans and a plan with no
  agreement row), `migrations/pricing-agreement` 3; existing `treatment-plans`, `billing`, `workspace`, `appointments`, `encounters`, `cycle`, `reports`, `migrations`,
  `architecture`, `cli`, `rbac`, `tenant-export`, `tenant-deletion`, `rls`, `isolation`, `tenancy` (188 files) all pass. Changed: `migrations/money-three-decimals`
  (the agreed total is the 43rd clinic money column), `cli` demo reset (clears agreements before plans). One test of `reports/csv-export` (10,001-row list)
  failed once in the long batch and passed alone, 21/21.
- Migration safety: OK for `20261031200000_pricing_agreement_enum` and `20261031200100_pricing_agreement`.
- Client: `tsc -b` clean, lint no errors; Vitest 4 shards one after another = 345 files, 3,300+ tests pass (new `PlanAgreement` 7: pricing choice at acceptance, the
  Agreement card); one `SuggestedTextarea` test failed once in shard 1 under load and passed alone, 11/11; `build:check` 264.2 KB of 267 KB.
- Not done: no browser walk (step 1–5 above are the walk); the plan-read `billing` block of FR-007 lives in `GET /treatment-plans/:id/invoices` (net of VAT).

## Rollback

`prisma/rollback/20261031200100_pricing_agreement.sql` — safe only before the first `plan_agreement` invoice line (the enum value stays, unused).
