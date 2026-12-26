# WP-09 | Local task register for T090

Children of T090 only. T032, T083-T085 and T091 belong to the same package and are not specified here.

## WP-09-T090-01 · Audit the platform permission and audit surfaces

- **Master task:** T090 · **Suites:** ADMIN-04, ADMIN-05 · **Evidence:** `EV-T090-01-SPEC`
- **Lead:** specification · **Order:** 1 · **Depends on:** T020 (code-complete; OPS-10 walk open, recorded as a blocker)
- **Produces:** `spec.md`, `plan.md`, `tasks.md`, `acceptance.md`
- **Acceptance:** every claim cites a path read at `dab5d17`; the second factor's removal and the passkey addition are read from the current source rather than from a matrix document; the inherited gap is labelled
- **Rollback:** not applicable · **Status:** Specified

## WP-09-T090-02 · The audit registry tells the truth about the second factor

- **Master task:** T090 · **Suite:** ADMIN-05 · **Evidence:** `EV-T090-02-ADMIN-05`
- **Lead:** platform audit · **Order:** 2 · **Depends on:** T090-01
- **Affected paths:** `server/src/modules/platform-audit/platform-audit.registry.ts`
- **Work:** the factor routes stay mounted (#694 deleted nothing) but no sign-in reaches them since #694 and #702. Either mark them unreachable in the registry with the reason, or remove them and say where the routes still are. Passkey entries get the same review: `passkey_add` keeps `name` and `PUT /settings` keeps `passkey_required`, and the task states whether that satisfies ADMIN-05.
- **Tests:** the coverage test in T090-03 covers the shape; this task adds a case that every entry's `fields` allow-list is free of secret-bearing names
- **Acceptance:** a reader of the registry can tell which entries are live
- **Rollback:** revert the registry edit

## WP-09-T090-03 · Every platform route has an audit action, and step-up is asserted

- **Master task:** T090 · **Suite:** ADMIN-05 · **Evidence:** `EV-T090-03-ADMIN-05`
- **Lead:** verification · **Order:** 3 · **Depends on:** T090-02
- **Work:** a test that walks the platform router and asserts each route has a registry entry that is not `skip`, unless it is on a short justified list; a second that asserts the destructive, financial and identity-resetting routes carry `requireStepUp`; a third that a refused call (403) is recorded with its actor and action
- **Acceptance:** adding a platform route without an audit action, or without a step-up where one is required, fails the suite
- **Rollback:** the tests are additive

## WP-09-T090-04 · Medical-data exclusion as a test

- **Master task:** T090 · **Suite:** ADMIN-04 · **Evidence:** `EV-T090-04-ADMIN-04`
- **Lead:** verification · **Order:** 2 (parallel with T090-02) · **Depends on:** T090-01
- **Work:** read the platform router and assert no clinical resource is reachable: no chart, encounter, prescription, diagnosis, visit document or clinical note. Assert a floor of routes so a shrunken router cannot pass by being empty.
- **Acceptance:** ADMIN-04 holds as a test whose name says what it proves
- **Rollback:** additive
- **Status:** Implemented, not verified, not accepted. `server/tests/platform/medical-exclusion.test.ts`, 16 cases green locally (PostgreSQL 16, Redis 7, jest in band), in pull request #816. It joins `server/tests/platform/no-patient-data.test.ts` (027 T056) rather than replacing it: that suite proves no answer carries clinical content, this one proves no route names a clinical resource, that the router has a floor, and that thirteen clinical paths are absent at runtime as `platform_owner`. Proven able to fail: mounting the clinic's patient router on the platform router turned the table case and every runtime case red, and reverting restored 16/16

## WP-09-T090-05 · Per-administrator scoping decided out, and its future shape recorded

- **Master task:** T090 · **Suite:** ADMIN-04 · **Evidence:** `EV-T090-05-DECISION`
- **Lead:** specification · **Order:** 4 · **Depends on:** T090-01
- **Decision:** T090 adds no per-administrator scope. No traced requirement asks for one: FR-022 is platform authorization (the matrix), FR-051 audit, FR-052 exclusion, and FR-043/FR-044 are customer profiles and independent states. G53's two halves are covered by the matrix and by ADMIN-04's exclusion test.
- **If a future requirement asks for it:** a nullable scope (tenant ids or a country) read in `requirePlatformPermission` beside `platformCan`, defaulting to no scope so every existing administrator keeps what they have. Additive, one column or one table, no change to the matrix.
- **Acceptance:** the decision is in `spec.md` §3.3 and §6 with its reasoning, and no document in this package claims a scope exists
- **Rollback:** not applicable
- **Status:** Decided and swept, 26 December 2026. The decision was already in `spec.md` §3.3 item 3 and §6; the sweep searched `spec.md`, `plan.md`, `tasks.md` and `acceptance.md` for a claim that a per-administrator scope exists and found none - the only mentions are the decision itself, the §2 fact that `PlatformAdmin` carries a role and nothing else, and `plan.md`'s note that the permission catalogue changes only if a scope decision lands. The sweep is recorded in `spec.md` §6 so the next reader does not have to repeat it. Documentation only; no code

## Ordering, in one line

`T090-01 → (T090-02 ∥ T090-04) → T090-03`, with T090-05 a decision recorded beside T090-01. Nothing here starts before T090-01 is reviewed.
