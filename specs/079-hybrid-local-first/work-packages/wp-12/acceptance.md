# WP-12 | Acceptance and release gates

Companion to [`spec.md`](spec.md) and [`tasks.md`](tasks.md). Everything here is automated; OD-40 approves the §32 method only, and no browser round, proof run or deployment is authorized by this document.

## 1. SCALE-01 · A solo practitioner grows into a multi-user clinic without data loss

**Setup.** Provision one organisation the way the product does it: `provisionTenant` through self-service sign-up — one `MAIN` branch, one provider-owner, one primary specialty, trial plan. Record a baseline:

| Baseline record | Read from |
|---|---|
| The patient, with its number | `GET /patients/:id` |
| One appointment in the past and one ahead | `GET /appointments/:id` |
| One encounter with a diagnosis and a procedure | `GET /encounters/:id` |
| One issued invoice and its lines | `GET /invoices/:id` |
| The branch's price list | `GET /services` in that branch's context — the list is branch-scoped by the caller's branch access, and the route takes no branch parameter (`service.validator.ts:5-10`) |
| A chart with one tooth status | `GET /dental-charts/:id/teeth` |

**Growth, through the product's own endpoints only.** Create a second branch (`POST /branches`); add two members (`POST /users`, one provider, one receptionist) and put one of them in both branches; move the ahead appointment to the new branch by rescheduling it; assign the organisation's specialty to the new branch (T079).

**Assertions.**

1. Every baseline record re-reads byte-identical except the fields the growth legitimately touched (the rescheduled appointment's branch and time), and the difference is asserted field by field rather than "looks the same".
2. The new branch's price list equals the source list, row for row, with the same effective prices.
3. The new members reach only the branches they were given, and the receptionist is refused a clinical write (the rule POC-007 already holds on Linux).
4. The second branch's onboarding asks for `hours` and `branch_providers` again; the organisation's other onboarding items stay satisfied.
5. The invoice issued before growth still reads with its original totals, tax and lines.

**Failure means the rehearsal stops and names the record that moved.** It does not re-seed and try again.

## 2. SCALE-02 · New branches and specialties preserve historical behavior

**Specialty half (T079).**

1. A branch with no `BranchSpecialty` rows offers exactly the organisation's set.
2. Assigning a subset narrows what the branch offers; the API refuses an assignment the organisation does not hold.
3. A service whose specialty is not assigned to the branch stays readable, and the read marks it as not offered rather than hiding it.
4. Removing a specialty from the organisation removes its branch rows and leaves a branch that had only that one inheriting again.
5. An encounter, prescription or chart that names a removed specialty still reads with it.

**Department half (T080).**

1. An organisation with no departments returns exactly the same lists, boards and reports as before the migration (a regression run, not a new case).
2. A department cannot reference another branch's staff or service.
3. A person may belong to two departments in one branch.
4. Deleting a department leaves its staff and services intact and unassigned.

## 3. SCALE-03 · Independent organizations remain isolated

**Setup.** One identity with memberships in two organisations (`User` rows under the same `identity_id`), each with its own branch and patient.

**Assertions.**

1. `GET /auth/memberships` lists both, and `POST /auth/switch` moves the session between them.
2. After a switch, every list and every read answers from the new organisation only: the other organisation's patient, branch, invoice and encounter ids answer 404, not 403.
3. A branch id from the other organisation is a 404 in every branch-scoped endpoint (`getBranch` already does this; the test is that nothing bypasses it).
4. No response body contains an id from the other organisation, checked over the raw JSON rather than the typed fields.
5. The isolation holds for the new tables: a `BranchSpecialty` or `Department` id from the other organisation is a 404.

## 4. Regression coverage this package must not break

| Area | Existing test that must stay green |
|---|---|
| Multibranch entitlement | `server/tests/entitlements/multibranch.test.ts` |
| Branch access and provider scoping | `server/tests/branches/access.test.ts`, `provider-branch.test.ts` - and note there is **no** branch-isolation test today: `server/tests/config/single-tenant.test.ts` is deployment configuration, so SCALE-03's cross-organisation cases are new coverage, not an extension |
| Tenant tables and scope | `server/tests/architecture/tenant-tables.test.ts`, `tenant-scope.test.ts` |
| Entitlement boundary and resolution | `server/tests/entitlements/access-boundary.test.ts`, `resolve.test.ts` |
| Permissions and auth matrices | `server/tests/rbac/matrix.test.ts`, `server/tests/platform/matrix.test.ts`, `server/tests/architecture/auth-matrix.test.ts` |

## 5. Performance budgets

Proposed, and **unmeasured**: OD-40 approves the method in §32 and nothing here authorizes a measurement run, so these are ceilings a future run must meet, not results.

| Operation | Proposed ceiling |
|---|---|
| Create a branch (end to end, with services and price copy) | p95 ≤ 1,500 ms |
| Membership switch | p95 ≤ 400 ms |
| Branch-scoped list with the worked-branch filter | p95 ≤ 300 ms, within 20% of the same list without the filter |
| Department-filtered report (T080) | p95 ≤ 800 ms |

A missing measurement stays blocked and is named as blocked in the register; it does not become a "passing" gate.

## 6. Security, privacy and data ownership

- Every new table carries `organization_id` and is covered by the tenant-table check; a table that fails it cannot merge.
- No new endpoint widens a permission: branch and department writes reuse `branches:write` and the organisation permission pair unless a department scope is approved, and that approval is a proposal in `plan.md` §3, not applied here.
- No clinical data moves into a department: the model has no clinical relation, and the open question is recorded in `spec.md` §9.
- Membership switching is a session operation, not a data merge: no endpoint returns rows from two organisations.

## 7. Release gates

1. SCALE-01, SCALE-02 and SCALE-03 each have a run record naming the full SHA they ran against.
2. Every regression suite in §4 is green on that SHA.
3. No migration rewrites an existing row; the reviewer checks the migration diff for `UPDATE`, `ALTER COLUMN` and any backfill.
4. The register row for T077–T080 moves to *Implemented and Verified* only with those records, and to *Accepted* only after the owner's acceptance. This document set moves T077 to *Specified* and no further.

## 8. Blocked, and named as blocked

| Item | Why it is blocked | What closes it |
|---|---|---|
| OPS-10 hosted walk (T020) | Needs the owner's hosted environment; it is a walk, not a test | The owner's run, recorded as `EV-T020-nn-OPS-10` |
| Any latency budget in §5 | OD-40 approves the method, not a run | An authorized measurement run under §21.1 |
| What a second branch costs | Commercial, OD-01/OD-02 | The owner's decision, recorded in the register |
| Department clinical semantics | Product and clinical | A decision, then its own specification |
