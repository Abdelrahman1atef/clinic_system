# Tasks: Branch Access (TEN-02)

**Input**: [spec.md](./spec.md), [research.md](./research.md). Lane 3. Tests written first and seen failing. One test process at
a time on this machine. Starts after 046's gate (the branch is stacked on 046).

## Phase 1: Setup
- [X] T001 Worktree `../clinic_system-047` on branch `047-branch-access` from `046-reception-visit-decisions` (dce7103)
- [X] T002 Code map (search agent) → research.md
- [ ] T003 MVP spec v1.45: §6 rule 4 (branches of a member, default, active branch, `branches:access_all`), §20 note, §19
      `user_branches`, §21 a two-branch edge-case table; plan.md

## Phase 2: Foundation
- [ ] T004 Tests: `tests/branches/access.test.ts` — the two-branch matrix (Receptionist / Doctor of A vs Owner / Admin /
      Accountant): work lists, actions by id, patient-file reads, the active-branch header, an unassigned branch → 404
- [ ] T005 Migration `branch_access`: `user_branches` (RLS, backfill), permission data step `branches:access_all`
- [ ] T006 `branchScope` / `branchInScope` (allowed set per request, cached), auth middleware active branch (`X-Branch-Id`),
      login / status carry `branches`

## Phase 3: Work lists and actions
- [ ] T007 Appointments (list, calendar, slots, next, today, stats, calls, create, walk-in, bulk) and waitlist
- [ ] T008 Encounters and treatment-plan lists; follow-ups; visit writes by id
- [ ] T009 Billing lists and actions (invoices, payments, insurer payments / receivables, cash summary, visits-to-invoice,
      provider income)
- [ ] T010 Reports and dashboards; message log; rooms / holidays / hours / providers; services; patient import
- [ ] T011 Patient list and search clinic-wide; hub tabs on patient-scoped reads

## Phase 4: Admin and client
- [ ] T012 `PUT /users/:id { branch_ids, branch_id }`; Admin → Users *Branches* + *Default branch*
- [ ] T013 Header branch switcher (`active_branch` preference, `X-Branch-Id`), pages use the active branch, pickers list allowed
      branches; tests

## Phase 5: Polish
- [ ] T014 Full local gate; docs; report — merge after 046, on "merge"
