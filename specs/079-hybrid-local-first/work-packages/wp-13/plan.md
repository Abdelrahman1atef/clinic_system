# WP-13 | Adaptive owner dashboards — plan

**What this plans.** T081's adaptive owner dashboard on top of the nine report routes that exist, then T082's consolidated reporting and its isolation proof, which waits on OD-30. The fact base is [spec.md](spec.md); this document is how the work is cut, in what order, and what each piece is allowed to touch.

## 1. The shape of the work

Three properties decide the cuts, and each of them is a way the feature can be wrong while every test passes:

1. **One answer, three depths.** The dashboard must not re-derive a figure the reports already compute. If the screen and the report behind it can disagree, they eventually will, and the owner will believe the screen. So the composition calls the report services and the screen is a projection of their answers.
2. **Disclosure decided server-side.** `all`, `summary` and `financial` already decide what a person may see (`report.dashboard.ts`). The composed screen inherits that rule rather than re-implementing it: a figure the person may not see is absent from the answer, not hidden by the client.
3. **A number says what it is.** Branch, clinic or group, and which period. Every figure carries its own level and window, because the same number at two levels is two different claims.

## 2. Order

| # | Child | What it delivers | Depends on |
|---|---|---|---|
| 1 | T081-01 | The composition: one endpoint whose answer is the report services' answers, with the level and window on each figure | — (the nine routes are on master) |
| 2 | T081-02 | The three depths: a figure to its breakdown to its rows, the rows being the report the breakdown came from | T081-01 |
| 3 | T081-03 | The period beyond one day, on the existing period rules | T081-01 |
| 4 | T082-01 | The consolidated answer across a group's clinics | T081-03, **OD-30** |
| 5 | T082-02 | The isolation proof as a case T046 can consume | T082-01 |

T081-01 to T081-03 never leave one clinic and do not wait on anything: they are the part of the package that is buildable today. T082-01 and T082-02 wait on OD-30, which the master plan requires to be a separate specification and privacy review before consolidation exists at all.

## 3. Affected paths, by child

- **T081-01**: `server/src/modules/report/` (a composition service and its route), `server/src/modules/report/report.validator.ts`, `docs/api/openapi.json`. No schema change: nothing new is stored.
- **T081-02**: the same module (the drill-through answers reuse the report services), the client's dashboard screen.
- **T081-03**: `server/src/modules/report/` and `shared/report-periods.ts` only if a period rule is genuinely missing; the periods the other reports use are the default answer.
- **T082-01**: the composition service, a read that resolves more than one clinic for one person, and whatever the OD-30 answer requires. **No schema change until OD-30 is answered** — the consolidation must not need a table of its own to be specified.
- **T082-02**: `server/tests/` only.

## 4. Tests, and what each kind is for

- **Per child, the case that would pass if the child were fake**: a figure composed from a report service that changes underneath it must change with it; a depth that returns rows from a different period than its figure must fail.
- **The disclosure case**: a `summary` reader asks for a `financial` figure and the figure is absent, not zero and not null - absence is the only shape that cannot be misread.
- **The isolation case (T082-02)**: a person entitled to one clinic cannot obtain another's consolidation, and cannot infer a figure by differencing two totals they are allowed. This one is named so T046 can consume it.

## 5. What this plan refuses

No new figure is invented here: if the dashboard needs a number no report computes, that is a report task, not a composition task. No price, no entitlement decision, no change to what a clinic's plan carries. And nothing in T081 changes an existing report's answer - the composition reads it.

## 6. Rollback

Each child is additive at the route level. T081-01's rollback is to stop serving the composed route; T081-02's and T081-03's are the same; T082's is to withdraw the consolidated route, which is behind OD-30 anyway. Nothing in this package rewrites a stored row, so no rollback needs a data step.
