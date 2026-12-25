# WP-12 | Implementation plan

Companion to [`spec.md`](spec.md). Written against `dab5d17`. Nothing here is authorized for execution: the package prompt's boundary stands, and T077's deliverable is a specification, not a change.

## 1. Shape of the work

Six local tasks in three stages. The order is not a preference: the growth rehearsal (T078-03) is worthless before the second-branch starter exists, and the two data-model changes must land after the growth path they extend is specified and tested, or a schema lands for a flow nobody has walked.

| Stage | Local task | What it produces | Blocking |
|---|---|---|---|
| Audit | WP-12-T077-01 | `spec.md`, `data-model.md`, `plan.md`, `tasks.md`, `acceptance.md`; the register row moves to *Specified* | nothing (T020 code-complete) |
| Growth | WP-12-T078-01 | second-branch starter and eligibility surface | T077-01 |
| Growth | WP-12-T078-02 | membership and branch-access rules, enforced and proved | T077-01 |
| Growth | WP-12-T078-03 | SCALE-01 rehearsal | T078-01, T078-02 |
| Specialties | WP-12-T079-01 | `BranchSpecialty`, contracts, migration, SCALE-02 | T078-01, T066 |
| Departments | WP-12-T080-01 | `Department`, `DepartmentMember`, `DepartmentService`, migration, SCALE-02 extension | T079-01 |

T078-01 and T078-02 run in parallel: one touches `server/src/modules/branch/` and the client's branch path, the other `server/src/modules/user/` and the access helpers. T079-01 and T080-01 are strictly sequential because T080's model references the same branch boundary T079 fixes.

## 2. Smallest change per requirement

| Requirement | Smallest change that satisfies it | Why not a rewrite |
|---|---|---|
| FR-037 growth without reinstallation | Reuse `createBranch` + `provisionTenant`'s seeding sequence; add the branch-scoped onboarding reset and the eligibility read. Paths: `server/src/modules/branch/branch.service.ts`, `server/src/modules/onboarding/onboarding.service.ts`, `server/src/modules/service/service.service.ts:241,262` | The creation path, the entitlement gate, the limit guard and the price copy already exist and are tested (`server/tests/entitlements/multibranch.test.ts`); nothing about them needs replacing. |
| FR-038 independent organisations | A test and a rule, not a feature: `GET /auth/memberships` and `POST /auth/switch` exist (`auth.routes.ts:62-63`). The change is the assertion that no response crosses an organisation, plus whatever the rehearsal finds | Rewriting the session model would put a working multi-membership design at risk for a requirement it already meets. |
| FR-039 branch specialties | One join table with the subset rule and inherit-on-absent (see `data-model.md` §1) | `OrganizationSpecialty` stays as it is; a nullable `specialty_id` on `Branch` would cap a branch at one specialty, which is not what a clinic with two chairs means. |
| FR-040 departments | Three tables, all optional (see `data-model.md` §2) | A `department` string column on `User` and `Service` would make the accounting dimension unjoinable and would make "which staff are in this department" a `LIKE` query. |
| FR-084 starter configuration | Reuse `provisionTenant`'s sequence for a second branch; reset branch-scoped onboarding items | A second provisioning function would drift from the first within one release. |

## 3. Affected paths

| Area | Path | Change |
|---|---|---|
| Branch creation and lifecycle | `server/src/modules/branch/branch.service.ts`, `branch.repository.ts`, `branch.routes.ts`, `branch.validator.ts` | Eligibility read; branch-scoped onboarding reset on create |
| Branch access | `server/src/modules/branch/branch.service.ts` (`allowedBranchIds`, `listBranches`), `server/src/modules/user/` | Rules for a member working in several branches |
| Membership switching | `server/src/modules/auth/auth.service.ts` (`switchMembership`), `auth.controller.ts:79` | Isolation assertions only; no behaviour change without a reproduced defect |
| Onboarding | `server/src/modules/onboarding/onboarding.service.ts:85-98` | Branch-scoped items keyed by branch |
| Starter services and prices | `server/src/modules/service/service.service.ts:241,262` | Called for a second branch; test the copy |
| Specialties | `server/src/modules/specialty/`, `server/prisma/schema.prisma` (`BranchSpecialty`) | New join, subset rule, cascade on organisation removal |
| Departments | `server/src/modules/organization/` or a new `server/src/modules/department/`, `schema.prisma` | Three tables and their CRUD |
| Client | `client/src/` branch, staff and specialty screens | Eligibility reason before the form; department screens when T080 lands |
| Permissions | `server/src/modules/permission/` | Proposal only: a department scope, if T080 needs one |

## 4. Migration and data

- Two additive migrations adding four tables (`BranchSpecialty`; then `Department`, `DepartmentMember`, `DepartmentService`), no backfill, no column change (`data-model.md` §3).
- All four tables carry `organization_id` and must satisfy the existing tenant-table checks (`server/tests/architecture/tenant-tables.test.ts`, `tenant-scope.test.ts`).
- Rollback: drop the four new tables (`BranchSpecialty`, `Department`, `DepartmentMember`, `DepartmentService`). The product then behaves exactly as it does today - no branch carries a specialty assignment, and no organisation has a department, which is every organisation's state before this package.

## 5. Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| A branch specialty silently hides history | A chart that names a specialty the branch no longer offers must stay readable, or a clinic "loses" records by reorganising | Rule 4 of `data-model.md` §1 is an acceptance test, not a comment |
| Departments leak into clinical scope | A grouping becomes an access boundary nobody specified | The model carries no clinical relation; §9 records the question as open |
| Growth rehearsals drift from the real path | A rehearsal that calls the repository instead of the endpoints proves nothing | SCALE-01 drives the API, not the service layer |
| T020's walk never happens | Every hosted claim stays an assumption | Stated in `spec.md` §9 and in `acceptance.md`'s blocked list |

## 6. Rollout

Nothing ships to a customer from this package on its own. T078 releases with the SCALE-01 rehearsal and the register row; T079 and T080 each release behind their own acceptance and neither changes an existing clinic's behaviour, which is the point of "absent means inherit".

## 7. Estimates

Rough and stated as ranges, because the package prompt asks for estimates rather than a schedule:

| Local task | Estimate |
|---|---|
| WP-12-T077-01 (this set) | done |
| WP-12-T078-01 | 2–3 days |
| WP-12-T078-02 | 2–3 days |
| WP-12-T078-03 | 3–4 days |
| WP-12-T079-01 | 4–6 days |
| WP-12-T080-01 | 5–7 days |

They assume the rehearsal is automated against the API and that no entitlement or plan change is required; a commercial decision on what a second branch costs (OD-01/OD-02) is outside them and would move T078-01.
