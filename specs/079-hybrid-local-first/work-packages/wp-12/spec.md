# WP-12 | Organization growth and specialty management

Draft downstream specification, 2026-12-25. Written against master `dab5d17`. The [frozen master](../../master-plan-r3.md) §§8, 26, 28–33 and 38–40, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-12-organization-growth-specialties.md) govern this package. This file is the §39 template filled for WP-12. Nothing here authorizes a source change.

**Status: Specified, with one inherited gap.** Authority: the owner's instruction of 2026-12-25 to audit and specify WP-12/T077 against the product as it is. Specification only: no implementation, no deployment, no proof run, no browser round.

**The inherited gap, stated first because it changes how this document is read.** T077's only direct prerequisite is T020, and T020 is code-complete on master but **not acceptance-complete**: its OPS-10 walk — a hosted installation exercised against this build — is still open and belongs to the owner's hosted environment (register, WP-02 row; `EV-T020-nn-OPS-10` is the record it will name). So this audit is written against **what the code does today**, and every claim below is marked confirmed, missing, assumption or open. Nothing here treats T020 as settled, and §9 carries the items only that environment can close.

## 1. Objective and boundaries

**Business value.** A clinic that starts with one dentist in one room has to be able to become three dentists in two branches, with a second specialty and a reception desk, without exporting its records, losing its price history, or being reinstalled. The product already carries most of that machinery — organisations, branches, identities with several memberships, per-organisation specialties, plan limits and entitlements. What it does not carry is a written account of what growing actually does to a clinic's data, and three specific pieces are absent: a specialty assigned to a branch rather than to the organisation, any notion of a department, and a rehearsal that proves a solo clinic can grow without losing anything.

**Master trace.** Tasks T077, T078, T079, T080. Gaps: G41 (growth without reinstallation, P0), G42 (independent organization access, P0), G43 (branch specialty assignments, P1), G44 (department management, P1). Suites: SCALE-01, SCALE-02, SCALE-03. Requirements touched: FR-037, FR-038, FR-039, FR-040, FR-081, FR-082, FR-084. Decisions reviewed: OD-01, OD-02, OD-30.

**Included.**

- An audit of what growth already does, against the code, with exact paths (§2).
- The specification of T078: branch, organisation and membership management extended so that growth is an in-product operation rather than an operator-console one (§3.1).
- The specification of T079: an optional specialty assignment at branch level, with the organisation level preserved (§3.2, `data-model.md`).
- The specification of T080: optional departments, scoped to branch, staff and services (§3.3, `data-model.md`).
- Safe starter configuration and branch eligibility for onboarding (FR-084), reusing what `provisionTenant` already does (§3.4).
- Membership isolation and historical prices as invariants that every step must hold (§3.5).
- The SCALE-01 rehearsal as the package's own proof, and its relationship to T020's open walk (§6, `acceptance.md`).

**Excluded.** No new pricing, plan or commercial right: what a second branch *costs* is a commercial decision and is not made here (§9, OD-01/OD-02). No cross-organisation consolidated reporting: FR-082 and OD-30 require their own specification and privacy review, and this package only records that the isolation it relies on already holds. No clinical specialty content (FR-081 is a future specification per specialty). No change to the permissions matrix beyond what a department scope would require, and that change is written as a proposal, not applied. No installer, deployment, backup or accounting work.

**Release boundary.** WP-12 ships nothing on its own. T077 is this document; T078–T080 are the implementation, and they release together with the SCALE-01 rehearsal. Evidence flows to WP-09 (commercial grants and customer profiles), WP-13 (consolidated reporting and the owner dashboard), WP-15 (inventory per branch), WP-16, WP-19 and WP-24.

## 2. Existing implementation

Verified in this repository at `dab5d17` by reading the source, not assumed. Each row is something the package reuses rather than rewrites.

| Fact | Where |
|---|---|
| A membership is a `User` row: one organisation, one default branch, one identity, unique per (organisation, identity) | `server/prisma/schema.prisma:1649` (`model User`), `@@unique([organization_id, identity_id])` |
| One identity can hold several memberships, and remembers the last one it used | `server/prisma/schema.prisma:1626` (`model Identity`, `memberships User[]`, `last_membership_id`) |
| A signed-in person can list their memberships and switch between them | `server/src/modules/auth/auth.routes.ts:62-63` (`GET /memberships`, `POST /switch`), `auth.controller.ts:79` → `authService.switchMembership` |
| A member can work in more than their default branch | `model UserBranch` `server/prisma/schema.prisma:6181`; comment at `model User` "the branches this member works in" |
| Branches belong to one organisation, carry a unique code per organisation, and a main-branch flag | `model Branch` `server/prisma/schema.prisma:1545`, `@@unique([organization_id, code])` |
| A second active branch is gated by the `org.multibranch` entitlement, and the refusal names plan, specialty or switch | `server/src/modules/branch/branch.service.ts:15-20` (`assertSecondBranchAllowed`, `withheldReason`) |
| An active branch counts against the plan's `branches` limit, in the same transaction that creates it | `branch.service.ts:29-40` → `limitService.guard`; `LIMIT_KEYS = ['users','providers','branches','messages_per_month','storage_bytes']` at `server/src/modules/plan/plan.constants.ts:2` |
| A new branch copies the organisation's price list, so prices are not re-entered and not silently repriced | call at `branch.service.ts:36`; `copyPriceListToNewBranch` defined at `server/src/modules/service/service.service.ts:262`, beside `seedBranchServices` at `:241` |
| Specialties are a platform registry with a status, assigned to an organisation with one primary | `model Specialty` `schema.prisma:4945`, `model OrganizationSpecialty` `schema.prisma:4996`; `PUT /tenants/:id/specialties` in `server/src/modules/specialty/specialty.routes.ts` |
| Starter configuration is created in one transaction: organisation, specialties, default roles, clinical catalogue, communication seed, text suggestions, channel settings, first branch, branch services, held specialties, owner | `server/src/modules/platform-tenant/platform-tenant.service.ts:421-517` (`provisionTenant`) |
| Sign-up provisions exactly that, with one `MAIN` branch and one primary specialty | `server/src/modules/signup/signup.service.ts:148-176` |
| Onboarding is a checklist with required items that block named actions | `server/src/modules/onboarding/onboarding.service.ts:85-98` (`provider`, `consultation_fees`, `billing`, `hours`, `branch_providers` are required and block booking, visits or invoicing) |
| Tenant isolation is enforced per organisation, including for branches of another organisation | `branch.service.ts` (`getBranch`: "a branch of another organisation looks like a 404"), `runAsOrganization` at `platform-tenant.service.ts:460`; branch tests at `server/tests/branches/access.test.ts` and `provider-branch.test.ts` |
| The multibranch entitlement already has a test | `server/tests/entitlements/multibranch.test.ts` |

**What is missing, confirmed by reading:**

| Gap | Finding |
|---|---|
| G43 / FR-039 | **No branch-level specialty exists.** `OrganizationSpecialty` has no `branch_id`, and `server/src/modules/specialty/` never references one. `User.specialty` is a free-text `String?` on the membership (`schema.prisma:1649`), not a reference. |
| G44 / FR-040 | **No department exists.** There is no `model Department`. Accounting carries a *dimension* called `department` (`server/src/modules/accounting/cost-allocations.service.ts:7,22`, `financial-reports.service.ts:232`) with a free `dimension_id` and nothing to point it at. |
| G41 / FR-037 | **No growth rehearsal exists.** Nothing in the repository takes a single-branch organisation through a second branch and asserts that its records, prices and reports survive. `multibranch.test.ts` covers the entitlement gate, not the growth. |
| FR-037 (branch time) | **A branch has no timezone.** `model Branch` has none; the organisation's is used everywhere (`nowInZone(branch.organization.timezone)`, e.g. `server/src/modules/appointment/appointment.today.ts:159`). A second branch in another timezone inherits the first one's day boundary. Recorded as an open item (§9), not a defect: no requirement asks for per-branch time yet. |
| G42 / FR-038 (SCALE-03) | **No branch-isolation test exists.** `server/tests/branches/` holds only `access.test.ts` and `provider-branch.test.ts`; the `single-tenant.test.ts` in the repository is `server/tests/config/single-tenant.test.ts`, which is deployment configuration, not branch isolation. SCALE-03's P0 invariant therefore has no existing coverage to stand on, and T078-02 writes it rather than extending it. |
| FR-084 | **Onboarding knows nothing about a second branch.** The checklist is organisation-wide (`onboarding.service.ts:85-98`), so a clinic that opens branch two is offered no starter path and no eligibility check for it. |

## 3. Required changes

### 3.1 T078 — branch, organisation and membership management

The smallest change that satisfies FR-037 and FR-038 against what exists:

- **Branch lifecycle in the product, not the console.** Create, rename, deactivate and promote-main already exist in `branch.service.ts`; what is missing is that a clinic can *grow* through them without an operator: the entitlement refusal already names its cause, so the work is the client path and the starter seeding on a second branch (services copied per branch today via `seedBranchServices`, price list copied by `copyPriceListToNewBranch` — the second branch gets both, and a test should hold that).
- **Membership management.** Adding a person to a second branch is `UserBranch`; moving a person between branches is a `branch_id` change on `User`. Neither is specified today for the case where the person works in both. The work is to state the rule (a person has one default branch and any number of worked branches), enforce it in the existing endpoints, and prove that a list, a board and a report follow `UserBranch` rather than `User.branch_id`.
- **Organisation membership switching.** `GET /memberships` and `POST /switch` exist. What is not stated is what a person sees after a switch: the rule this package fixes is that a switch changes the organisation context of every subsequent read and never merges two organisations' data in one response. That is SCALE-03, and it is a test, not a feature.

### 3.2 T079 — optional branch specialty assignment

`data-model.md` §1. A join row between branch and the organisation's specialty assignment, so that a branch may carry a subset of the organisation's specialties. The rules this specification fixes:

- The branch's set is a **subset** of the organisation's assignments, enforced on write; a specialty removed from the organisation is removed from its branches in the same transaction.
- **Absent means inherit.** A branch with no rows uses the organisation's set, so every existing clinic keeps its behaviour without a migration decision — this is what makes the change optional and backward compatible.
- A service or catalogue item that names a specialty stays reachable when its specialty is not assigned to the branch, and the read says so; history is never hidden (SCALE-02).

### 3.3 T080 — optional department management

`data-model.md` §2. A department belongs to one branch, groups staff and services, and is optional in the strict sense: an organisation with no departments behaves exactly as today, and every existing query that does not name a department keeps its result.

- A department is **not** a branch: a person may belong to several departments within one branch, and a department never spans branches.
- The accounting `department` dimension must point at these rows once they exist; until then the dimension stays free-form. That coupling is the reason T080 sits behind T079 in the plan and the reason the migration is additive.
- Departments carry no clinical semantics in this package: nothing here decides whether a department may own a chart, a room or a schedule (§9).

### 3.4 FR-084 — starter configuration and branch eligibility

Reuse `provisionTenant` rather than write a second provisioning path. What this package adds:

- **A second-branch starter**, the same shape as the first: branch row, branch services seeded from the organisation, price list copied, working hours unset, and the onboarding items that are branch-scoped (`hours`, `branch_providers`) reset for the new branch instead of staying globally satisfied.
- **Eligibility stated before the attempt**, not only at it: the entitlement's `withheldReason` already answers *why* a second branch is refused; the client path should show that reason before a clinic fills a form it cannot submit.

### 3.5 Invariants every step must hold

1. **Membership isolation.** No read crosses an organisation boundary, including through a branch id, a membership switch or a department (SCALE-03).
2. **Historical prices.** A new branch copies the price list; an existing branch's issued invoices, visit prices and stock costs are never rewritten by growth (`copyPriceListToNewBranch`, and the clinical-version rules that already exist).
3. **No record loss.** Nothing in T078–T080 deletes or rewrites a patient, appointment, encounter, invoice or chart row. Growth is additive.
4. **The refusal names its cause.** Any entitlement, limit or eligibility refusal says which condition is missing, as `assertSecondBranchAllowed` already does.

## 4. Architecture and dependencies

| Dependency | What this package takes from it | State |
|---|---|---|
| T020 (WP-02) | The hosted profile's properties, as the deployment a growing clinic runs on | Code-complete, **OPS-10 walk open** — §9 |
| T066 (WP-09) | Commercial core and module boundaries; what `org.multibranch` is sold as | OD-01/OD-02 open |
| Entitlements (`server/src/modules/entitlement/`) | The `org.multibranch` gate and its refusal reasons | Confirmed |
| Plan limits (`server/src/modules/limit/`, `plan.constants.ts`) | `branches` and `users` limits, overrides, usage | Confirmed |
| Permissions (`server/src/modules/permission/`) | Default roles provisioned per organisation; the matrix a department scope would extend | Confirmed |
| Tenant isolation (`runAsOrganization`, RLS) | The boundary SCALE-03 tests | Confirmed |
| Accounting (`cost-allocations.service.ts`) | The `department` dimension T080 must eventually feed | Confirmed, currently free-form |

**Downstream.** WP-09 consumes the growth vocabulary (a customer with several branches, several memberships); WP-13 consumes the isolation proof for consolidated reporting; WP-15 consumes per-branch stock; WP-24 consumes the department dimension.

## 5. Task register

Local tasks, their order and their evidence are in [`tasks.md`](tasks.md). Summary:

| Local task | Master | Owned outcome | Depends on |
|---|---|---|---|
| WP-12-T077-01 | T077 | This audit and specification set | T020 (code-complete; walk open) |
| WP-12-T078-01 | T078 | Second-branch starter and eligibility surface | T077-01 |
| WP-12-T078-02 | T078 | Membership and branch-access rules enforced and proved | T077-01 |
| WP-12-T078-03 | T078 | SCALE-01 growth rehearsal | T078-01, T078-02 |
| WP-12-T079-01 | T079 | Branch specialty assignment (data model, contracts, migration) | T078-01 |
| WP-12-T080-01 | T080 | Departments (data model, contracts, migration) | T079-01 |

## 6. Acceptance

Full definitions in [`acceptance.md`](acceptance.md). In one line each:

- **SCALE-01** — a single-branch, single-provider organisation is grown to two branches and three members through the product's own endpoints, and every record it had before the growth is still readable, unchanged, and correctly attributed afterwards.
- **SCALE-02** — a branch's specialty assignment changes what that branch offers and never changes what its history says.
- **SCALE-03** — an identity holding memberships in two organisations can switch between them, and no response in either context carries a row from the other.

Every one of these is automated. OD-40 approves the §32 method only, no browser round is authorized, and any measurement that needs a hosted environment stays blocked and named (§9).

## 7. Rollout and rollback

- **Additive migrations only.** Four new tables in two migrations - one for T079 (`BranchSpecialty`), three for T080 (`Department`, `DepartmentMember`, `DepartmentService`) - with no change to an existing column; a rollback is a dropped table and the product behaves as it does today. The "absent means inherit" rule is what makes that true, and it is the reason the change is safe to land behind no flag.
- **No backfill.** No existing organisation gets branch specialties or departments written for it; the inherited path is the default.
- **Rollback of a growth step** is a product action, not a migration: deactivating a branch is already supported and reversible; nothing in this package makes deletion easier.

## 8. Progress evidence

Nothing in this package is implemented or accepted. `EV-T077` is this document set; it is evidence of specification, not of product behaviour. The register's roll-up stays at zero accepted tasks, and T077's row moves to *Specified* only — never to *Implemented* — until SCALE-01/02/03 have run records.

## 9. Assumptions, blockers and decisions

| Item | Kind | What is unresolved |
|---|---|---|
| OPS-10 hosted walk (T020) | **Blocker, inherited** | Whether a hosted installation behaves as this build does is unwalked. Every hosted claim in this package is therefore an assumption. Only the owner's hosted environment closes it. |
| What a second branch costs | **Owner decision** | OD-01/OD-02 name the commercial core and module boundaries; neither sets a price or a plan mapping for `org.multibranch`. This package does not invent one. |
| Cross-organisation consolidation | **Owner decision, out of scope** | FR-082 and OD-30 require a separate specification and privacy review. SCALE-03 proves isolation; it does not authorize consolidation. |
| Per-branch timezone | **Open, product** | A branch has none today. Whether a second branch in another timezone may keep its own day boundary is a product decision with clinical effect (a day board, a close of day, an appointment "today"). |
| Department semantics | **Open, clinical** | Whether a department may own charts, rooms or schedules, or is only a grouping for staff, services and cost allocation. This package specifies the grouping only. |
| Branch-level specialty and licensing | **Open, commercial** | Whether assigning a specialty to a branch changes what the organisation is entitled to is a commercial question (T066/OD-02), not a data-model one. |
| A person in several organisations | **Assumption** | `Identity.memberships` and `POST /switch` exist and are tested for isolation at the tenant level; whether a *single* person is offered membership in two organisations in the product's own UI is not verified here and is left to WP-09. |

## 10. Consistency check

- **Against the master.** T077–T080 keep their owners, prerequisites and gap links; no task is created, moved or re-scoped. SCALE-01/02/03 keep their §32 wording. No decision is closed.
- **Against the register.** T077's row (`WP-12 | G41 | WP-12-T077 | SCALE-01 | EV-T077`) is what this document set fills. The register's package state moves WP-12 from "not started" to "specified" for T077 only.
- **Against neighbours.** WP-02's open OPS-10 is consumed as a blocker rather than worked around; WP-09 owns the commercial questions this package names; WP-13 owns consolidation; WP-15 owns per-branch stock. Nothing here duplicates their work.
- **Against the product.** Every "confirmed" row in §2 was read in the source at `dab5d17`; every "missing" row was checked by searching for the thing and not finding it, which is stated as such rather than as a design decision.
