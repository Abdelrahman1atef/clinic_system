# Plan — 058 Additional cost approval

**Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md) · **Data model**: [data-model.md](./data-model.md) ·
**Contracts**: [contracts/api.md](./contracts/api.md) · **Quickstart**: [quickstart.md](./quickstart.md) · **MVP v1.58** · Lane 3 (H1 new §20
resource, H4 billing eligibility, H6 audit). Stacked on 057 (agreement versions) ← 056 (sessions) ← 054. Merge only on the owner's word.

## Where the code lives today

| Concern | File |
|---|---|
| Permission catalogue (§20 in code) | `config/permissions.ts` `row(resource, action, owner, admin, doctor, assistant, receptionist, accountant)`; module map `config/modules.ts` |
| Grants for existing orgs | migration data step, pattern `tests/migrations/reception-money-grants.test.ts` |
| Plan accept / agreement | `treatment-plan.service.acceptPlan`, `treatment-plan.agreement(.repository).ts` (057: version 1, `superseded_at`) |
| Planned items | `treatment-plan.service` item create, plan lock `repo.withPlanLock` |
| A visit's lines | `invoice.service.encounterLines` (+ `findFixedPlanItemIds` from 057) |
| Bell | `notification.service.create / createForUsers` (type `alert`, translation keys + params) |
| Daily steps | `lifecycle.service.registerLifecycleStep` (per organisation, resumable) |
| Audit | self-audited services (`selfAudited` in `audit.registry.ts`), `auditService` |
| Consent document | Documents category `consent` (`document.service`) |

## Design

1. **Migration** `<ts>_additional_cost_approval`: enums, table `additional_cost_requests` (forced RLS, organisation fill trigger, CHECKs),
   `procedures.additional_cost_request_id` and `planned_procedures.additional_cost_request_id` (FK SET NULL), permission pairs +
   per-organisation grants. No value added to an existing enum (the bell reuses `alert`), so no separate enum migration. Rollback file
   (safe only before the first request) and a replay test.
2. **Permissions** (owner, admin, doctor, assistant, receptionist, accountant): `request` T,T,own,F,F,F; `record_consent` T,F,own,F,T,F;
   `approve` T,F,F,F,F,T; `read` T,T,T,T,T,T (the Receptionist needs it to record consent, although her Treatment Plans Read is summary only — the list shows the request, never the plan clinicals). Module `core.treatment_plans`. `role.service` refuses `approve` on the system Doctor and
   Receptionist roles; the Owner may grant it to Admin or a custom role.
3. **Server module** `modules/additional-cost` (routes, controller, validator, constants, service, `.repository.ts`, `.effect.ts` for the
   approval's write, `.expiry.ts` lifecycle step). Every transition is a compare-and-set (`updateMany where status = from`); a lost race is
   409 `additional_cost.stale_state`. Every transition is self-audited with the actor; the consent record names the recorder and the
   consenter separately.
4. **Approval effect** (same transaction as the state change, under the plan row lock, only when the CAS won): per-session plan (or a plan
   with no agreement row) → a planned procedure at the approved amount in the plan's last open phase, or a new phase *Additional* when none
   is open, marked with `additional_cost_request_id`; fixed plan → agreement version n+1 with `agreed_total += amount` (by phase: added to
   the last phase's amount so the amounts still add up), the previous version `superseded_at`, reason = the request.
5. **Billing eligibility (TR-008)**: `encounterLines` leaves out procedures whose request is not `approved`; on approval the effect links an
   emergency procedure of the request to the new planned item (per session), so the visit never bills the work a second time; fixed plan →
   the procedure is covered by the agreement (`covered_by_plan`).
6. **Emergency work (US4)**: the procedure create/update accepts `additional_cost_request_id` (a request of the visit's plan, still pending
   or approved); `encounter.service` stores it through its own repository.
7. **Expiry**: lifecycle step `additional_cost_expiry` moves `pending_financial_approval` past `expires_at` to `expired` and tells the requester.
8. **Bell**: consent agreed → users holding `approve`; patient declined, decision, expiry → the requester.
9. **Client**: plan page `AdditionalCostsCard` (list, chips, request / consent / decision dialogs, withdraw, document upload), page
   `AdditionalCostApprovals` (`/billing/approvals`, `additional_costs:approve`), visit *Pending approval* note on a linked procedure, role
   editor lists the actions, locales en + ar, help topic `additional_costs`.
10. **Spec amendment first** (v1.58): §11 `AdditionalCostRequest` + rules, §12 billing eligibility rule, §19, §20 pairs.

## Constitution check

Layering ✔ · i18n en + ar ✔ · tokens only ✔ · forced RLS + tenant-tables KEEP + export ✔ · audit on every transition ✔ · additive migration
with rollback and replay test ✔ · money at the clinic's digits ✔ · amendment first ✔ · one dialog per step, the queue page shortens finance's path ✔.

## Risks

- Double billing of emergency work (US4 × US5): the link in design 5; SC-004 test.
- Approval double click (SC-005): CAS first, effect only if it won.
- Agreement version bump must keep 057's billed maths valid: billed = lines, target = live agreed total.
- The lifecycle step must be imported where `lifecycle.steps.ts` imports the others.

## Gate (AGENTS §3, Lane 3)

As 057: server tsc + lint; Jest one file per process for treatment-plans, billing, appointments, encounters, workspace, cycle, reports,
migrations, architecture, cli, rbac, tenant-export, tenant-deletion, rls, isolation, tenancy plus the new additional-cost files; migration
safety; client tsc, lint, 4 shards, build:check.
