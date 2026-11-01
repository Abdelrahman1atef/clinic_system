# Plan — 057 Pricing agreement

**Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md) · **Data model**: [data-model.md](./data-model.md) ·
**Quickstart**: [quickstart.md](./quickstart.md) · **MVP v1.57** (versions follow the feature number) · Lane 3, **H4 billing** (owner
"all three specs approved" 2026-10-30; merge on "merge"). Stacked on 056 (which is stacked on 054); 058 builds on this.

## Where the code lives today (read first)

| Concern | File |
|---|---|
| Accept a plan | `treatment-plan.service.acceptPlan` (inside `repo.withPlanLock`), `validateAcceptPlan`, `AcceptPlanDialog.tsx` |
| Plan read | `treatment-plan.service.getPlan` / `serializeDetail` (+ 056's sessions) |
| Plan invoices | `invoice.service.invoiceForPlan` (scope plan / phase / items, `persistDraft(..., build)` under the patient billing lock), `planInvoices` (billed / paid / remaining), `billedPlanItems` |
| A visit's lines | `invoice.service.encounterLines` (procedures billed elsewhere are left off → `covered_by_plan`) |
| Credit notes | `invoice.credit.ts` — gross amounts with the tax inside (`patient_amount`, `patient_tax`) |
| Line kinds / VAT | `LineKind` enum, `shared/billing-math.ts` (unit-agnostic; `vat_exempt` per line) |
| Tenant tables / RLS | `shared/tenant-tables.ts` classification (architecture test), migrations enable forced RLS per table |

## Design

1. **Enums** (own migration, PostgreSQL cannot use an added value in the transaction that adds it): `LineKind` += `plan_agreement`.
   New enums `PlanPricingMode` (`per_session`, `fixed_plan`) and `PlanBillingSchedule` (`full`, `by_phase`) ship in the main migration.
2. **Schema**: `treatment_plans.pricing_mode` (default `per_session`); table `plan_agreements` (forced RLS, `tenant-tables` KEEP, exported);
   `invoice_items.plan_agreement_id` (FK SET NULL) and `invoice_items.treatment_phase_id` (FK SET NULL); no data step (#11): old accepted
   plans keep `per_session` with no agreement row. Rollback file (only before the first `plan_agreement` line).
3. **Agreement service** (`treatment-plan.agreement.ts`, no Prisma; `treatment-plan.agreement.repository.ts` with Prisma): `recordAgreement(tx,
   plan, input, actor)` writes version 1 at acceptance for both modes (per session = reference total only); validates fixed input: `agreed_total`
   ≥ 0 in the clinic currency's digits (`hasAtMostDigits`), `billing_schedule`, `phase_amounts` covering exactly the plan's live phases and
   adding up to the agreed total; defaults — total = the plan's `total_final`, by-phase amounts split in proportion to each phase's final
   prices (last phase takes the rounding remainder). VAT snapshot from the billing settings of the day.
4. **Accept**: `acceptPlan` accepts `pricing_mode`, `agreed_total`, `billing_schedule`, `phase_amounts` inside the same lock/transaction as the
   status change (the whole acceptance fails if the agreement is invalid). Omitted `pricing_mode` = `per_session` (today's behaviour).
5. **Billing a fixed plan** (`invoiceForPlan`): mode `fixed_plan` → scope `plan` (schedule `full`) or `phase` (schedule `by_phase`, `phase_id`)
   builds ONE `plan_agreement` line for `target − already billed` under a row lock on the plan (taken inside `build(tx)`, after the patient
   lock — same order everywhere), refusing with `409 plan.agreement_exceeded { agreed_total, billed, remaining }` when nothing remains or the
   request would exceed it; the invoice is forced `bill_as = cash` with no insurer share. A request for a scope the schedule does not allow →
   400. Per-session plans are untouched (`items` scope etc. as today).
6. **Billed amount**: Σ net `total` of the plan's `plan_agreement` lines on live (not cancelled) invoices − the net of their credit notes
   (`patient_amount + insurer_amount − patient_tax − insurer_tax`; plan-agreement invoices carry one line each, so a credit note belongs to that
   line's phase). Net = before VAT: the agreed total is a net figure; VAT is added on the invoice as for a service line.
7. **Visits**: `encounterLines` treats a procedure linked to a planned procedure of a `fixed_plan` plan as billed elsewhere (`covered_by_plan`
   when nothing else is left); procedures outside the plan are billed as usual.
8. **Reads**: `GET /treatment-plans/:id` adds `pricing_mode`, `agreement` (live version) and — for Invoices Read holders — `billing { agreed_total,
   billed, paid, remaining, phases[] }`; `planInvoices` keeps its answer and adds `agreement` figures for fixed plans.
9. **Client**: accept dialog *Pricing* segmented control (Per session / Fixed price) with agreed total, *Full / By phase* and phase amounts with a
   running sum; plan page *Agreement* card with *Bill full amount* / *Bill phase n*; plan invoice dialog follows the mode; en + ar; help topic.
10. **Spec amendment first** (v1.57): §5/§11 `TreatmentPlan.pricing_mode` + rules, `PlanAgreement` entity, §12 `LineKind.plan_agreement` + rule,
    §19, §20 note, §21, §22.

## Constitution check

Layering ✔ · i18n en + ar ✔ · tokens only ✔ · RLS forced on the new table + tenant-tables KEEP + export ✔ · audit: acceptance and each plan
invoice already audited; the agreement row is created inside the accept (audited as the plan update) ✔ · migration additive, no data step,
rollback (H5) ✔ · money at the clinic's digits (§12 rule 36) ✔ · `billing-math.ts` untouched except recognising the line kind ✔ · amendment first ✔.

## Risks

- Existing plan-invoice tests must stay green (SC-004): the per-session path is not edited beyond reading `pricing_mode`.
- Concurrency: the plan row lock is taken inside the patient-locked transaction; `acceptPlan` takes only the plan lock.
- Credit-note accounting by phase relies on one `plan_agreement` line per invoice (the service never builds more).
- The `plan_agreements` table is a new tenant table — `tests/architecture/tenant-tables`, RLS check and the export classification must list it.

## Gate (AGENTS §3, Lane 3, H4)

Server tsc + lint; Jest one file per process for `treatment-plans`, `billing`, `invoices`-related folders, `appointments`, `encounters`, `workspace`,
`cycle`, `reports`, `migrations`, `architecture`, `cli`, `rbac`, `tenant-export`, `tenant-deletion`, `rls`; migration safety; `node dist/cli/rls-check.js`
equivalent test. Client tsc, lint, 4 shards, build:check. Numbers in `quickstart.md` and the status-report row.
