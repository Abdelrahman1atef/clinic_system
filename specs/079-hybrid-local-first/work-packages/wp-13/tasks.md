# WP-13 | Local task register for T081 and T082

Children of T081 and T082. Each has one accountable lead, its own order, tests and evidence requirement. Evidence IDs follow the register's `EV-` convention; none has a run record, and this file does not create one.

## WP-13-T081-01 · The composition: one answer, with its level on it

- **Master task:** T081 · **Suite:** COMM-10 · **Evidence:** `EV-T081-01-COMM-10`
- **Lead:** reporting · **Order:** 1 · **Depends on:** nothing (the nine report routes are on master)
- **Affected paths:** `server/src/modules/report/` (a composition service and its route), `report.validator.ts`, `docs/api/openapi.json`. No schema change.
- **Work:** one answer that composes the report services rather than re-deriving them, and every figure carrying its own level (branch or clinic) and window. Disclosure follows `all` / `summary` / `financial` as `report.dashboard.ts` already decides it: a figure the person may not see is absent, not zero and not null.
- **Tests:** a figure changes when the report service under it changes, so the composition is not a second implementation; a `summary` reader asking for a `financial` figure gets an answer without it, and the absence is asserted rather than a null; the level on a figure matches the branch it was asked for.
- **Acceptance:** no figure on the composed answer disagrees with the report that owns it.
- **Rollback:** stop serving the composed route; the reports are untouched.

## WP-13-T081-02 · The three depths

- **Master task:** T081 · **Suite:** COMM-10 · **Evidence:** `EV-T081-02-COMM-10`
- **Lead:** reporting · **Order:** 2 · **Depends on:** T081-01
- **Affected paths:** the composition service, `client/src/pages/` (the dashboard screen).
- **Work:** a figure to its breakdown to its rows, the rows being the report the breakdown came from. The depth is a projection of the same answer, so a row set cannot be from a different period than the figure above it.
- **Tests:** a drill-through's rows carry the same period and scope as the figure; a depth a person may not see is absent, not empty; the count of rows behind a figure equals the figure's own denominator when it names one.
- **Acceptance:** every number on the screen can be followed to the rows it came from without leaving the answer.
- **Rollback:** withdraw the depth; T081-01's answer is unchanged.

## WP-13-T081-03 · A period beyond one day

- **Master task:** T081 · **Suite:** COMM-10 · **Evidence:** `EV-T081-03-COMM-10`
- **Lead:** reporting · **Order:** 3 · **Depends on:** T081-01
- **Affected paths:** the composition service, `shared/report-periods.ts` only if a rule is genuinely missing.
- **Work:** the week and the month on the period rules the other reports already use. The day stays what `report.dashboard.ts` computes; a longer period is the same figures over the periods the reports accept, not a second arithmetic.
- **Tests:** a week's total equals the sum of its days from the same service; a period longer than the rule allows is refused by the validator, not clamped silently.
- **Acceptance:** the owner's week and month agree with the reports for the same window.
- **Rollback:** serve the day only.

## WP-13-T082-01 · The consolidated answer across a group's clinics

- **Master task:** T082 · **Suite:** COMM-10 · **Evidence:** `EV-T082-01-COMM-10`
- **Lead:** reporting · **Order:** 4 · **Depends on:** T081-03, **OD-30 answered**
- **Affected paths:** the composition service; whatever OD-30's answer requires. No schema change until it is answered.
- **Work:** the same figures summed and comparable across the clinics a person is entitled to, with the clinic always named. What a group is entitled to see is OD-30's answer, not this task's assumption.
- **Tests:** a person entitled to two clinics sees both, named; a person entitled to one sees one; a total that would require a clinic they are not entitled to is not computed.
- **Acceptance:** COMM-10's consolidation half passes, and nothing in the answer comes from a clinic the caller cannot read.
- **Rollback:** withdraw the consolidated route; T081's answer is unchanged.

## WP-13-T082-02 · The isolation proof

- **Master task:** T082 · **Suite:** COMM-10, and the case T046 consumes · **Evidence:** `EV-T082-02-COMM-10`
- **Lead:** verification · **Order:** 5 · **Depends on:** T082-01
- **Affected paths:** `server/tests/` only.
- **Work:** the isolation proof as a named case: a person entitled to one clinic cannot obtain another's consolidation, cannot infer a figure by differencing two totals they may see, and a group's consolidation contains no row from a clinic they are not entitled to.
- **Tests:** the three above, each named for what it proves, each able to fail - mutating the entitlement read to include a clinic must turn them red.
- **Acceptance:** T046 can consume the case as its qualification.
- **Rollback:** not applicable (verification); a failure is a defect report.

## Ordering, in one line

`T081-01 → (T081-02 ∥ T081-03) → T082-01 → T082-02`. T081-01 to T081-03 never leave one clinic and wait on nothing; T082-01 waits on OD-30, which the master plan requires to be a separate specification and privacy review before cross-organisation consolidation exists at all.
