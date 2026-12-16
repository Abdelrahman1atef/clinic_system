# WP-02 work sequence

One accountable lead per child, assigned before Ready. Estimates are engineering days. T125-01 is the only child that can start without T015; every other child that touches runtime behaviour consumes T016, and T016 consumes T015. Read [plan.md](plan.md) for order, transition risk and rollback, and [acceptance.md](acceptance.md) for exit checks. Gap identifiers are scoped contributions, never sole closure.

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Days | Required artifact |
|---|---|---|---|---|---|---:|---|
| WP-02-T125-01 | T125 | Owner authorization to specify | Per-feature availability matrix for the three local profiles | G09 FR-019/FR-029 | OPS-01 | 3 | [availability-matrix.md](availability-matrix.md) |
| WP-02-T016-01 | T016 | T015, WP-03 T061 | Deployment profile as configuration, and the guard set each profile satisfies | G03 FR-001/FR-002 | OPS-01 | 4 | Profile keys, guard matrix, `deploy/env.production.example` entries |
| WP-02-T016-02 | T016 | T016-01 | Queue namespace from installation identity, `NODE_ENV` suffix removed, drained on a check that fails loudly | G03, G69 FR-002 | OPS-06 | 5 | Namespace change, drain that blocks on an unreadable queue, failed-job retry path for the old name |
| WP-02-T017-01 | T017 | T125-01 | Deployment-specific routes and the nine outbound targets separated per profile | G03 FR-018/FR-019/FR-020 | OPS-01 | 4 | Route table per profile, per-target local/none/excluded decision, refusal behaviour |
| WP-02-T018-01 | T018 | T017-01 | Per-responsibility worker and scheduler ownership from §23 | G15 FR-002/FR-010 | OPS-06 | 3 | Ownership table, startup assertion |
| WP-02-T121-01 | T121 | T018-01, T016-02 | Queue isolation verified and scheduler monitoring complete | G69 FR-008 | OPS-06 | 2 | Two-installation isolation evidence, scheduler inventory |
| WP-02-T019-01 | T019 | T121-01 | Eight §6.2 conditions diagnosed separately, redacted readiness | G18, G33 FR-009/FR-010 | OPS-06 | 4 | Diagnostic map, redacted payload samples |
| WP-02-T127-01 | T127 | T017-01 | Interrupted input, concurrent edit and uncertain save protected | G88 FR-012/FR-089/FR-095 | CARE-01 | 5 | Client and server changes, conflict transcripts |
| WP-02-T118-01 | T118 | T017-01 | Export and retention classification for touched models | G66 FR-029 | SEC-05 | 3 | Classification table, architecture check |
| WP-02-T020-01 | T020 | T019-01, T118-01, T127-01 | Hosted profile unchanged, end to end | G35 FR-001/FR-097 | OPS-10 | 3 | Regression report against the hosted contract |
| WP-02-T125-02 | T125 | T016-01 to T020-01 | Matrix signed off with evidence, disconnected-boot case accepted or replaced | G09 FR-019 | OPS-01, OPS-02 | 1 | Signed matrix, case definition |

Thirty-four engineering days. Reserve `EV-Tnnn-nn-<case>-Rnnn` per child, case and attempt. Never count a retry as a new child.

**Order.** T125-01 first, because it decides the rest. T016-01 and T016-02 next and in that order, because the profile is what the namespace change is keyed to. T017-01 follows the namespace, T018-01 follows the routes, T121-01 verifies both. T019-01 follows the ownership work, since readiness reports ownership. T127-01 and T118-01 run in parallel with T019-01: they touch different paths and neither depends on diagnostics. T020-01 is last and is the only child that must run against the hosted profile. T125-02 closes the package.

**Parallelism.** T127-01 (client and encounter paths) and T118-01 (classification and architecture checks) can be worked by different leads at the same time. Nothing else overlaps: the configuration children all edit `server/src/config/env.ts` and `server/src/shared/queue.ts`, and two writers in those files produce conflicts that cost more than the parallelism saves.

**T125's own dependency, stated honestly.** Master §28 gives T125 the direct prerequisite T016, and T016 needs T015. The matrix is therefore produced now as the package's specification, with status Proposed, and T125-02 is the acceptance child that closes it after the implementation exists. Producing the matrix first is not a claim that T125 is complete; it is the only way T016 can implement something a reviewer has already read.
