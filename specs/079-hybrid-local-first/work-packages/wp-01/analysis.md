# WP-01 feasibility and failure analysis

**Specified only.** The question is whether the unchanged production build can support two staff on a disconnected physical Windows x64 host without losing confirmed state or weakening access controls. A complete synthetic baseline informs the next decision. It cannot establish commercial hardware support, redistribution rights or a production recovery guarantee.

## What would invalidate the design

- If supported configuration cannot start independent workers or provide local HTTPS and MFA without external dependencies, the zero-source-change premise fails. Keep the owning step blocked and follow the [remediation process](plan.md#stop-and-rollback).
- If the observer misses a known violation, or successful authorization controls cannot establish a valid target, a quiet trace or refused request proves nothing. Rebuild the observation or fixture and repeat the affected cases.
- If the clinic day follows UTC across a divergent boundary, a queue replay changes a settled balance, or a save confirmation precedes durable state, the corresponding workflow fails even when the UI looks correct.
- If production assets cannot yield synchronized input, commit and frame evidence, API timing cannot rescue T014. A valid budget miss remains a reported deviation under §32.

## Risk register

| Risk and severity | Observable trigger | Containment and evidence required to close |
|---|---|---|
| T117 contamination · critical | Unknown owner, redirected root or access outside manifest | Stop before writes, quarantine ambiguity. Require ISO negative controls, access trace and clean final inventory. |
| T013 interrupted cleanup · high | Orphan listener, trust or queued send after ABORT | Keep WAN blocked. Reconcile owned resources and prove a second clean sweep. |
| T010–012 privacy breach · critical | Any [matrix](refusals.md) disclosure or forbidden effect | Stop affected work, retain sanitized comparison and require independent privacy and security review. |
| T013 hidden WAN dependency · high | External lookup, deferred export or offline row failure | Keep egress denied. Trace the process and repeat the full offline matrix after resolution. |
| T011–013 clinical or financial drift · critical | Wrong clinic day, missing save, duplicate posting or hash mismatch | Preserve original fixtures and evidence under isolation until reconciled. Require clinical and financial review of readbacks and replay. |
| T014 invalid timing · high | Missing frames, uncalibrated clocks or insufficient valid samples | Reject affected series, recalibrate and recollect. Keep T015 no-go while evidence is missing. |

## Schedule feasibility

The [child estimates](tasks.md) sum to 28 engineering days (8 through startup, 13 for T010–013, 6 for T014 and 1 for reporting). At five days per person-week this is 5.6 weeks of effort. Four weeks leaves an eight-day deficit. Eight allows 12 days of contingency. Even full overlap of the two two-day preparation tasks saves at most two elapsed days, no effort. Only read-only preparation may overlap.

The four T013 days now include 13 offline repeats and an independent abort rehearsal alongside recovery. Time a complete fixture reset and observation window before committing to that estimate. The 11 latency rows alone require at least 11,000 valid observations per configuration across three independent runs. At an assumed eight hours per day, six days allow about 15.7 seconds per observation if serial, before setup, calibration, exclusions and review. Measure actual throughput early. If the remaining workload exceeds available time, extend the estimate and report the shortfall. Never reduce samples or combine independent runs. Approval waits, hardware availability and corrective reruns can extend elapsed time.

## Evidence provenance and gate checks

[WP-23](../wp-23/spec.md) authorized governance documentation and approval preparation only. Its mandate granted no execution, product change, test run, state-changing Git operation, deployment or external communication. The owner authorized the WP-01 specification separately on 2026-12-15, and this document is the product of that authorization; no later owner direction authorizing this documentation is recorded. The former memo reported shared UI lint, tsc and 241 passing Vitest tests with zero failures or skips. That historical report establishes neither authorization nor verified WP-01 evidence. Exclude it from acceptance. No proof or application test is part of this review.

The [task mapping](tasks.md), [register](../../progress-register.md) and §31 retain 17 scoped FRs, 11 parents, 11 children and 24 canonical cases. ISO, ABORT and matrix cells refine existing cases. The [refusal matrix](refusals.md) carries 29 action rows across the six system roles — 174 cells — one composed-role case with four assertions and 34 branch-scoped repeats; those are cells of POC-016, so the case, child and FR counts above do not move. Preserve the historical structural evidence below.

- Initial red on missing T001 evidence is recorded in WP-23 reconciliation. Local Node validation passed after registration. Removing each first-column identifier row in memory independently caused rejection for 17 central children, six governance evidence rows, 11 task rows and 24 cases. All 58 omissions detected. These checks are local and outside CI. Extending the matrix changes none of those counts: a row is a cell of POC-016, not a case, so 58 stays the sum and the check stays true.

For future authorized gate verification, use one isolated evidence copy per fault. Substitute an unowned binding, leave one orphan, omit one offline result, inject each external signal, change one denial to success, drop a frame, exceed one ceiling or substitute a stale SHA. Require the specific isolation, cleanup, completeness, egress, refusal, timing, budget or approval decision to change. Restore the original and require the original decision again. Never weaken live controls. Record the mutation, observed rejection and restored result. A budget miss changes the scorecard without implying commercial qualification. These are planned challenges, not observed proof results.

Keep M1 withheld pending the [operator prerequisites](quickstart.md), execution-day recheck and separate exact-SHA authority.
