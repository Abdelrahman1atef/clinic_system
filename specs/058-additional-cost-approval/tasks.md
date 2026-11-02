# Tasks: 058 Additional cost approval

**Input**: `specs/058-additional-cost-approval/` (spec, plan, data-model, contracts, quickstart). MVP v1.58. Tests are included (Lane 3, billing).

## Phase 1: Setup and amendment

- [X] T001 Amend `docs/mvp-specification-v1.md` to v1.58: §11 entity `AdditionalCostRequest` + rules (states, consent before finance, expiry 30 days, withdrawal), §12 billing eligibility rule, §19 table and indexes, §20 pairs `additional_costs:request|record_consent|approve|read`
- [X] T002 Migration `server/prisma/migrations/<ts>_additional_cost_approval/migration.sql` + `server/prisma/schema.prisma`: enums, table `additional_cost_requests` (forced RLS, organisation fill trigger, CHECKs from data-model.md verbatim), `procedures.additional_cost_request_id`, `planned_procedures.additional_cost_request_id`, permission pairs and per-organisation grants (owner request/consent/approve/read; admin request/read; doctor request own, consent own, read; receptionist consent; accountant approve, read; assistant read; receptionist read)
- [X] T003 Rollback `server/prisma/rollback/<ts>_additional_cost_approval.sql`; add `AdditionalCostRequest` to `server/src/shared/tenant-tables.ts` (KEEP); `server/tests/migrations/money-three-decimals.test.ts` (44th money column)

## Phase 2: Foundational

- [X] T004 `server/src/config/permissions.ts` + `config/modules.ts`: the four rows (owner, admin, doctor, assistant, receptionist, accountant order per plan), module `core.treatment_plans`; update `tests/rbac` fixtures
- [X] T005 `server/src/modules/role/role.service.ts`: refuse `additional_costs:approve` on the system Doctor and Receptionist roles
- [X] T006 `server/src/modules/additional-cost/additional-cost.{constants,validator}.ts`, `.repository.ts` (CAS transitions, list, queue), `.service.ts` skeleton with states from FR-002

## Phase 3: US1 + US2 + US3 — request, consent, decision (P1)

- [X] T007 [US1] `additional-cost.service.ts` `requestCost`: plan accepted / in_progress only, own-plan scope for Doctor, `proposed_amount` > 0 at the clinic's digits, currency snapshot, self-audit
- [X] T008 [US2] `recordConsent`: outcome agreed → `pending_financial_approval` + `expires_at` = +30 days; declined → `rejected`; names recorder and consenter separately; optional `document_id` (category consent, same patient)
- [X] T009 [US3] `decide`: approver only, consent first (409 `additional_cost.stale_state`), note, CAS; effect in the same transaction (T010)
- [X] T010 [US5] `additional-cost.effect.ts`: per-session → planned procedure (last open phase or new phase *Additional*) marked with the request; fixed plan → agreement version n+1 (`agreed_total += amount`, by phase onto the last phase, `superseded_at`, reason); links the request's emergency procedures
- [X] T011 `additional-cost.{routes,controller}.ts` per contracts/api.md, mount in `server/src/app.ts`, audit registry `selfAudited`, `tests/platform`-style route fixtures if any
- [X] T012 Bell: consent agreed → approvers; decision / declined / expiry → requester (`notification.service`, type `alert`); locale keys en + ar in `server/src/locales`

## Phase 4: US4 + US5 — emergency work and billing eligibility (P1)

- [X] T013 [US4] Procedure create/update accepts `additional_cost_request_id` (request of the visit's plan, pending or approved): `encounter.validator.ts`, `encounter.service.ts`, `encounter.repository.ts`
- [X] T014 [US4] `invoice.service.encounterLines`: leave out procedures whose request is not `approved`; fixed plan → covered by the agreement
- [X] T015 [US5] Verify plan invoices bill the new planned item (per session) and the new agreement total (fixed) with 057's billed maths

## Phase 5: US6 — withdraw and expiry (P2)

- [X] T016 [US6] `withdraw` (requester or Owner, pending states only) in service + route
- [X] T017 [US6] `additional-cost.expiry.ts` lifecycle step registered in `modules/lifecycle/lifecycle.steps.ts`; `expired` + notice

## Phase 6: Client

- [X] T018 `client/src/api/additional-costs.ts` types and calls; `components/treatment-plans/AdditionalCostsCard.tsx` (list, chips, request / consent / decision dialogs, withdraw, document upload) mounted on the plan page
- [X] T019 `client/src/pages/AdditionalCostApprovals.tsx`, route `/billing/approvals` behind `additional_costs:approve`, Billing nav entry, App.tsx guard
- [X] T020 Visit page *Pending approval* note on a linked procedure (`VisitServicesCard`); role editor shows the actions; en + ar locales `additionalCosts.*`; help topic `additional_costs` (`helpTopics.ts`, help.json both languages)

## Phase 7: Tests

- [X] T021 [P] `server/tests/additional-costs/approval.test.ts`: SC-001 (consent only not billable, finance without consent 409, both billable once), SC-002 (403 for Doctor, Receptionist, Admin), SC-003 (recorder vs consenter, document), SC-005 (double approval = one item / one version), fixed and per-session paths
- [X] T022 [P] `server/tests/additional-costs/emergency-expiry.test.ts`: SC-004 (before, after approval, after rejection), withdraw, expiry step, bell notices
- [X] T023 [P] `server/tests/migrations/additional-cost-approval.test.ts` (grants replay, checks) and rbac matrix updates
- [X] T024 [P] `client/src/test/components/treatment-plans/AdditionalCosts.test.tsx` (card actions by permission, dialogs, approvals page, Arabic)

## Phase 8: Polish

- [X] T025 Docs: `phases.md`, `specs/README.md` row, `docs/status-report.md` row, `CLAUDE.md` `# 058` block, `docs/todo-later.md` (walk only; the planner decisions are already approved)
- [X] T026 Gate (one test process at a time): server tsc + lint, Jest one file per process, migration safety, client tsc / lint / 4 shards / build:check; numbers into `quickstart.md`

## Dependencies

T001 → T002 → T003 → T004–T006 → T007–T012 → T013–T015 → T016–T017 → client T018–T020 → tests T021–T024 → T025–T026. Tests T021–T024 are parallel.
MVP scope: Phases 1–4 (request, consent, decision, billing eligibility).
