# Data model — 057 Pricing agreement

| Table | Column | Type | Notes |
|---|---|---|---|
| enum `PlanPricingMode` | `per_session`, `fixed_plan` | — | main migration |
| enum `PlanBillingSchedule` | `full`, `by_phase` | — | main migration |
| enum `LineKind` | `plan_agreement` | — | own enum migration |
| `treatment_plans` | `pricing_mode` | `PlanPricingMode` NOT NULL DEFAULT `per_session` | every existing plan stays per session (#11) |
| `plan_agreements` | `id` uuid PK, `organization_id` uuid default from `app.organization_id`, `treatment_plan_id` uuid FK → `treatment_plans` ON DELETE RESTRICT | | forced RLS; tenant-tables KEEP |
| | `version` smallint NOT NULL (1, 2, …) | | unique `(treatment_plan_id, version)` |
| | `pricing_mode` `PlanPricingMode`, `agreed_total` numeric(13,3) CHECK ≥ 0, `currency` varchar(3) | | currency snapshot |
| | `billing_schedule` `PlanBillingSchedule` NULL | | fixed only — CHECK (mode = fixed ⇔ schedule not null) |
| | `phase_amounts` jsonb NULL | | by_phase only: `[{ phase_id, amount }]` — CHECK (schedule = by_phase ⇔ not null) |
| | `vat_snapshot` jsonb NOT NULL | | `{ vat_rate, vat_exempt_citizens }` of the day |
| | `accepted_by` uuid FK users SET NULL, `accepted_at` timestamp, `reason` text NULL, `superseded_at` timestamp NULL | | reason for version ≥ 2 (058) |
| `invoice_items` | `plan_agreement_id` uuid NULL FK → `plan_agreements` SET NULL; `treatment_phase_id` uuid NULL FK → `treatment_phases` SET NULL | | index each |

**Live agreement** = the plan's row without `superseded_at` (latest version). Old accepted plans have no row.

**Validation (verbatim)**: `agreed_total` ≥ 0 and at most the currency's digits; by phase: `phase_amounts` has exactly one entry per live phase
of the plan, each ≥ 0 at the currency's digits, summing to `agreed_total`; per session: no schedule, no phase amounts.

**Migrations**: `<ts>_pricing_agreement_enum` (`LineKind` value), `<ts>_pricing_agreement` (enums, columns, table + RLS + checks, FKs, indexes);
rollback for the second only (an enum value cannot be dropped), safe only before the first `plan_agreement` line.
