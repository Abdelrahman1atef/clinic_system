# Tasks — 057 Pricing agreement

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md). Lane 3, H4 billing (merge only on the
owner's "merge"). Tests first. One test process on the machine (check before every run); heavy folders one file per process. Own worktree
`node_modules` (never `prisma generate` through a shared junction).

## Phase 1 — Setup
- [X] T001 Branch `057-pricing-agreement` holds 054 + 056; conflict check against `origin/master` (AGENTS §2)
- [X] T002 MVP v1.57 amendment in `docs/mvp-specification-v1.md`: header; §11 `TreatmentPlan.pricing_mode`, entity `PlanAgreement`, rules (accept chooses
      Per session / Fixed price; fixed: agreed total + Full / By phase; old plans per session; changes only by amendment or 058); §12 `LineKind.plan_agreement`
      and the enforcement rule (billed ≤ agreed, credit notes free it, cash only, VAT as a service line); §19 table + indexes; §20 note (no new pair); §21; §22

## Phase 2 — Foundational
- [X] T003 Migration `<ts>_pricing_agreement_enum` (`ALTER TYPE "LineKind" ADD VALUE 'plan_agreement'`) — `server/prisma/migrations/`, `schema.prisma`
- [X] T004 Migration `<ts>_pricing_agreement` per data-model.md (enums, `treatment_plans.pricing_mode` NOT NULL DEFAULT `per_session`, table `plan_agreements`
      with the quoted checks, forced RLS policy, `invoice_items.plan_agreement_id` / `treatment_phase_id` FKs SET NULL + indexes) + rollback file
- [X] T005 [P] `server/src/shared/tenant-tables.ts`: `PlanAgreement` in KEEP (exported, deleted with the clinic, children-first order); `tests/architecture/tenant-tables`
      and the RLS check list it; `tests/migrations/pricing-agreement.test.ts` (columns, checks, rollback, RLS isolation)

## Phase 3 — US1 + US2 Choose the pricing at acceptance (P1)
- [X] T006 [P] [US1/US2] `server/tests/treatment-plans/agreement.test.ts`: accept with no `pricing_mode` = per session (version 1, reference total); fixed full;
      fixed by phase with defaults in proportion and with edited amounts; invalid inputs refused (sum ≠ total, missing phase, negative, too many digits,
      schedule on per session); acceptance fails whole when the agreement is invalid; the plan read shows the agreement
- [X] T007 [US1/US2] `treatment-plan.agreement.repository.ts` + `treatment-plan.agreement.ts` (`recordAgreement`, defaults, validation), `acceptPlan` calls it in the same
      lock; `validateAcceptPlan` fields; plan read `pricing_mode` + `agreement`; locales en + ar for the new refusals

## Phase 4 — US3 + US5 Bill a fixed plan, never above the agreement (P1)
- [X] T008 [P] [US3/US5] `server/tests/billing/plan-agreement.test.ts`: SC-001 (3,000 by phase 1,000 / 2,000: phase 1 → 1,000; again → 409; credit note 400 → phase 1 bills
      400; phase 2 → 2,000; a third → 409), full schedule, scope not allowed by the schedule → 400, cash only with an insured patient, VAT as a service line, SC-003 two
      simultaneous *Bill full amount* → one invoice (`Promise.all`), cancelled invoice frees the amount, partial payments on a plan-agreement invoice
- [X] T009 [US3/US5] `shared/billing-math.ts LineKindValue` + client mirror / fixtures recognise `plan_agreement` (nothing else changes); `invoice.repository.ts`: `findAgreementBilled(planId, tx)` (live lines per phase + credit-note nets), plan row lock helper; `invoice.service.invoiceForPlan`:
      fixed branch (one `plan_agreement` line, cash snapshot, `plan.agreement_exceeded` with `{ agreed_total, billed, remaining }`), per-session branch unchanged
- [X] T010 [US3] `planInvoices` + plan read `billing { agreed_total, billed, paid, remaining, phases[] }` for fixed plans (Invoices Read only); `validatePlanInvoice` accepts
      the fixed scopes; client-visible keys en + ar

## Phase 5 — US4 + US6 Visits and old plans (P1/P2)
- [X] T011 [P] [US4/US6] `server/tests/billing/plan-agreement-visits.test.ts`: SC-002 a fixed-plan session visit with a planned crown and an unplanned filling → the visit invoice
      holds the filling only; a visit with only planned work → `covered_by_plan`; SC-004 per-session plans bill exactly as before (the existing plan-invoice tests unchanged)
- [X] T012 [US4] `invoice.service.encounterLines`: procedures linked to planned items of a `fixed_plan` plan count as billed elsewhere (batched read of the plans' modes)

## Phase 6 — Client
- [X] T013 [P] Tests: `AcceptPlanDialog` pricing control (default per session, fixed total, full / by phase amounts with a running sum, refuses a sum mismatch), plan
      *Agreement* card (figures, *Bill full amount* / *Bill phase n*), plan invoice dialog follows the mode — `client/src/test/components/treatment-plans/*`
- [X] T014 `client/src/api/treatment-plans.ts` / `invoices.ts` types; `AcceptPlanDialog.tsx` pricing control; `components/treatment-plans/AgreementCard.tsx` on
      `pages/TreatmentPlan.tsx`; the plan invoice dialog follows the mode; locales en + ar (`planAgreement.*`, the invoice-line kind label `plan_agreement`); help topic `plan_agreement`; reports group a `plan_agreement` line by its description (no report change)

## Phase 7 — Polish
- [X] T015 Gate (plan.md): numbers into `quickstart.md`; fix only what this feature broke
- [X] T0[ ] T016 Docs: `phases.md`, `specs/README.md` row, `docs/status-report.md` row, `CLAUDE.md` `# 057` block, `docs/todo-later.md` (planner decisions 1–5 to confirm)
- [X] T0[ ] T017 Commit, push the branch, report (AGENTS §4), wait for the owner's "merge"; tick the queue entry
