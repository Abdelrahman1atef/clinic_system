# WP-09 | Implementation plan for T090

Companion to [`spec.md`](spec.md). Written against `dab5d17`. Nothing here is authorized for execution.

## 1. Order

| Stage | Local task | Produces | Blocking |
|---|---|---|---|
| Audit | WP-09-T090-01 | `spec.md`, `plan.md`, `tasks.md`, `acceptance.md` | nothing (T020 code-complete, OPS-10 walk open) |
| Truth | WP-09-T090-02 | the audit registry stops describing a second factor nobody can reach | T090-01 |
| Coverage | WP-09-T090-03 | every platform route has an audit action; step-up asserted over the route table | T090-02 |
| Exclusion | WP-09-T090-04 | ADMIN-04 as a test over the router: no clinical resource under `/platform` | T090-01 |
| Scope | WP-09-T090-05 | the scope-restriction specification and its migration, for the owner's decision | T090-01, a decision on per-administrator vs per-role |

T090-02 and T090-04 run in parallel; T090-03 needs the registry corrected first, or the test it writes will pin the wrong entries.

## 2. Smallest change per requirement

| Requirement | Smallest change | Why not more |
|---|---|---|
| FR-022 platform authorization | Keep `platformCan` as the single decision point; the work is coverage, not a new mechanism | The matrix is already replayed against every route (`server/tests/platform/matrix.test.ts`); replacing it would trade a proven design for an unproven one |
| FR-025 / FR-026 audit of privileged operations | One test that every `/platform` route has a non-`skip` registry entry, and that each entry's `fields` allow-list holds no secret | The registry exists and is complete in shape; what is missing is a check that it stays that way |
| FR-027 / FR-028 step-up | Assert step-up over the route table for the destructive, financial and identity-resetting routes | Counting 59 call sites proves nothing about the route that forgets |
| FR-043 / FR-044 scope restrictions | Specification and migration only; implementation waits on the decision | No scope column exists, and choosing per-administrator over per-role is the owner's |
| ADMIN-04 medical exclusion | A test that reads the platform router and asserts no clinical resource is reachable | The exclusion holds by absence; a test makes it stay absent |
| ADMIN-05 attributable evidence | The registry check above, plus a case that a refused call is recorded with its actor | A refused call is the one an operator is most likely to make |

## 3. Affected paths

| Area | Path | Change |
|---|---|---|
| Permission catalogue and matrix | `server/src/config/platform-permissions.ts` | No change unless a scope decision lands |
| Route gate | `server/src/middleware/platform-role.middleware.ts`, `requireStepUp` | None; read by the new tests |
| Audit registry | `server/src/modules/platform-audit/platform-audit.registry.ts` | Factor entries corrected; passkey fields reviewed |
| Audit writing and reading | `server/src/modules/platform-audit/platform-audit.service.ts`, `repository.ts` | None unless the refused-call case finds a gap |
| Tests | `server/tests/platform/matrix.test.ts` (permission twin), new audit-coverage and medical-exclusion cases | New |
| Console | `admin/src/` | Only if a test finds the console offering an action the API refuses |

## 4. Migration

None for T090-02 to T090-04. T090-05 carries the scope column or table once the owner decides; it is additive either way.

## 5. Risks

| Risk | Mitigation |
|---|---|
| An audit test that reads the registry and asserts the registry, a tautology | The check is route list against registry, not registry against itself: the route table is the independent side |
| The exclusion test passing because the router is empty | It asserts a floor: the platform router must expose at least the routes it exposes today, so a shrunken router fails |
| A scope decision landing late and reopening the audit | Scope is specified as an addition, and nothing in T090-02 to T090-04 assumes it exists |

## 6. Rollout and rollback

Tests only for four of the five children: they land with the branch and roll back by reverting them. The registry correction is a change to a data structure the audit path reads, and its rollback is the reverse edit.

## 7. Estimates

| Local task | Estimate |
|---|---|
| T090-01 (this set) | done |
| T090-02 | 0.5 day |
| T090-03 | 1-2 days |
| T090-04 | 1 day |
| T090-05 | 2-3 days plus the decision |
