# WP-12 | Local task register

Children of T077–T080. Each has one accountable lead, its own order, tests and evidence requirement. Evidence IDs follow the register's `EV-` convention; none has a run record yet, and this file does not create one.

## WP-12-T077-01 · Audit and specify progressive clinic growth

- **Master task:** T077 · **Suite:** SCALE-01 · **Evidence:** `EV-T077-01-SPEC`
- **Lead:** specification (this document set)
- **Order:** 1 · **Depends on:** T020 (code-complete; OPS-10 walk open, recorded as a blocker rather than a prerequisite met)
- **Produces:** `spec.md`, `plan.md`, `tasks.md`, `acceptance.md`, `data-model.md`
- **Acceptance:** every "confirmed" claim cites a path read at `dab5d17`; every "missing" claim says how it was checked; T020's gap is recorded in the document rather than assumed away; no decision is closed
- **Rollback:** not applicable (documentation)
- **Status:** Specified. Not implemented, not verified, not accepted.

## WP-12-T078-01 · Second-branch starter and eligibility surface

- **Master task:** T078 · **Suites:** SCALE-01, SCALE-03 · **Evidence:** `EV-T078-01-SCALE-01`
- **Lead:** branch module
- **Order:** 2 · **Depends on:** T077-01
- **Parallel with:** WP-12-T078-02
- **Affected paths:** `server/src/modules/branch/branch.service.ts`, `branch.routes.ts`, `server/src/modules/onboarding/onboarding.service.ts`, `server/src/modules/service/service.service.ts:241,262`, `client/src/` branch screen
- **Work:** a second branch seeds its own services and price list (already called — prove it); branch-scoped onboarding items (`hours`, `branch_providers`) are reset for the new branch instead of reading as globally satisfied; the entitlement refusal reason is available to the client before the form is submitted
- **Tests:** an API test that creates a second branch and asserts its services, price list and onboarding state; a test that a refusal names plan, specialty or switch
- **Acceptance:** a clinic with one branch can create a second through the product's endpoints and the second branch is usable (services priced, hours unset, onboarding asking for them); a refused attempt says which condition is missing
- **Rollback:** revert the branch-scoped onboarding reset; branch creation is unchanged

## WP-12-T078-02 · Membership and branch-access rules

- **Master task:** T078 · **Suites:** SCALE-01, SCALE-03 · **Evidence:** `EV-T078-02-SCALE-03`
- **Lead:** user and access
- **Order:** 2 · **Depends on:** T077-01
- **Parallel with:** WP-12-T078-01
- **Affected paths:** `server/src/modules/user/`, `server/src/modules/branch/branch.service.ts` (`allowedBranchIds`, `listBranches`), `server/src/modules/auth/auth.service.ts` (`switchMembership`)
- **Work:** state and enforce the rule that a member has one default branch and any number of worked branches (`UserBranch`), that a list or board follows the worked set rather than the default, and that a membership switch changes the organisation context of every subsequent read
- **Tests:** extend `server/tests/branches/provider-branch.test.ts` and `access.test.ts`, and write the cross-organisation denial case as new coverage: `server/tests/branches/` holds no isolation test today, and `server/tests/config/single-tenant.test.ts` is deployment configuration rather than branch isolation
- **Acceptance:** a person working in two branches sees both in a branch-scoped list and neither after a switch to another organisation; no response in either context carries the other's rows
- **Rollback:** the rules are assertions over existing behaviour; a failure is a defect report, not a feature to revert

## WP-12-T078-03 · SCALE-01 growth rehearsal

- **Master task:** T078 · **Suite:** SCALE-01 · **Evidence:** `EV-T078-03-SCALE-01`
- **Lead:** verification
- **Order:** 3 · **Depends on:** T078-01, T078-02
- **Work:** an automated rehearsal that provisions a single-branch, single-provider organisation, records a baseline (patient, appointment, encounter, invoice, price list, chart), grows it through the product's endpoints to two branches and three members, and re-reads every baseline record
- **Tests:** the rehearsal itself, as a suite case with a written result, not as a unit test
- **Acceptance:** every baseline record is unchanged and still readable after growth; the new branch's prices equal the copied list; the new member reaches only the branches they were given
- **Rollback:** not applicable (a rehearsal); it fails loudly and names the record that moved

## WP-12-T079-01 · Branch specialty assignment

- **Master task:** T079 · **Suite:** SCALE-02 · **Evidence:** `EV-T079-01-SCALE-02`
- **Lead:** specialty module
- **Order:** 4 · **Depends on:** T078-01, T066
- **Affected paths:** `server/prisma/schema.prisma` (`BranchSpecialty`), `server/src/modules/specialty/`, migration
- **Work:** the table, the subset rule, inherit-on-absent, cascade on organisation removal, and the read paths that offer services per branch
- **Tests:** subset refusal; empty set inherits; organisation removal cascades; a service whose specialty is not assigned stays readable and is marked not offered
- **Acceptance:** SCALE-02 passes: a branch's assignment changes what that branch offers and never what its history says
- **Rollback:** drop the table; every branch inherits again, which is the current behaviour

## WP-12-T080-01 · Departments

- **Master task:** T080 · **Suite:** SCALE-02 · **Evidence:** `EV-T080-01-SCALE-02`
- **Lead:** organisation module
- **Order:** 5 · **Depends on:** T079-01
- **Affected paths:** `server/prisma/schema.prisma` (`Department`, `DepartmentMember`, `DepartmentService`), a department module or the organisation module, migration
- **Work:** the three tables and their CRUD, branch-scoped; no clinical relation; accounting's `department` dimension left free-form until its own child joins it
- **Tests:** an organisation with no departments returns exactly what it returns today (regression, not a new case); a department cannot span branches; a person may hold two in one branch
- **Acceptance:** SCALE-02's department half; existing department-free behaviour unchanged
- **Rollback:** drop the three tables this task adds (`Department`, `DepartmentMember`, `DepartmentService`; the fourth table in the package, `BranchSpecialty`, belongs to T079)

## Ordering and parallelism, in one line

`T077-01 → (T078-01 ∥ T078-02) → T078-03 → T079-01 → T080-01`. Nothing after T077-01 can start before it is reviewed; T079-01 additionally waits on T066 for the commercial question in `spec.md` §9.
