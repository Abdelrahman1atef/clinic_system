# WP-01 execution lead brief

Written 2026-12-16 for the session that executes WP-01, the isolated Windows x64 proof. Read it before any WP-01 work.
The work package's own files remain the plan: [`spec.md`](../../specs/079-hybrid-local-first/work-packages/wp-01/spec.md),
[`tasks.md`](../../specs/079-hybrid-local-first/work-packages/wp-01/tasks.md),
[`acceptance.md`](../../specs/079-hybrid-local-first/work-packages/wp-01/acceptance.md),
[`refusals.md`](../../specs/079-hybrid-local-first/work-packages/wp-01/refusals.md),
[`approval.md`](../../specs/079-hybrid-local-first/work-packages/wp-01/approval.md), and the central
[progress register](../../specs/079-hybrid-local-first/progress-register.md).

The execution lead is **Codex**, in a fresh session with no prior context, which is the owner's requirement: read without being influenced by what came before. The assistant prepares the inputs and coordinates; Codex executes. Codex also wrote the acceptance criteria, so a fresh session is the substitute for a different author, not the same thing. Independence from those criteria comes from the review every change gets before it merges: the reviewing agent reads each pull request at its exact head and approves on the SHA, which rule 8 of the [engineering rules](../../docs/engineering-rules.md) already requires. The owner withdrew the four named reviewers on 2026-12-16, so there is no separate panel to wait for. The readiness record is in the central [progress register](../../specs/079-hybrid-local-first/progress-register.md) under `RDY-079`: the lead is decided, the four-reviewer condition is withdrawn with review covered by the pull-request review, evidence retention is set at 12 months with the owner as custodian, and he has the physical Windows x64 host, which is not yet provisioned as the proof target.

## You are the WP-01 execution lead

- T117 first, then T006 to T015, 28 engineering days.
- **The ISO preflight from T117 must pass before any other child starts.**
- T006 and T007 both depend on T117 alone and may run as concurrent read-only preparation (`tasks.md`); overlapping the two
  two-day tasks saves at most two elapsed days, and only read-only preparation may overlap (`analysis.md`). Running them in
  sequence is legal, it just costs those days.

## Work that happens alongside you, and does not block you

- The assistant prepares the execution-day recheck inputs. Evidence retention is decided at 12 months with the owner as custodian (`RDY-079`); record artifacts against that period.
- Product work continues in `dental-shop` and `clinic_system`, so `origin/master` moves while you work. The candidate is
  the SHA you resolve and record; the owner approves the result rather than the version beforehand, so the evidence covers
  that SHA only. Never silently advance a running candidate.

## Use current files

- The refusal matrix is 29 rows and 174 cells with 34 branch-scoped repeats as of 2026-12-16. Any figure of 13 rows or
  78 cells is stale.
- Every one of those cells is a scored subcase of POC-016: **a missing, failed or inconclusive cell blocks POC-016 and T015
  acceptance** (`refusals.md`, `acceptance.md`). A child cannot close with cells left unscored.

## Stop without these

- Written M1 authority.
- An approved specification.
- A named execution lead: Codex, in a fresh session. The four named reviewers are not a prerequisite; the owner
  withdrew that condition on 2026-12-16 and review is the pull-request review.
- Accepted T124.
- The approved isolation design, which is recorded as part of the M1 decision.
- A physical Windows x64 host, not a VM, provisioned as the proof target. He has the machine; it is not set up for the run yet, so stop until it is.

## Report

- The recheck results and every recorded difference before provisioning.
- The full SHA you ran against, in the report.
- Per-child completion with evidence ids.
- The T015 dossier at the end.

## Never

- Change product source.
- Merge to master.
- Decide the custom-role scope.
- Decide evidence retention.
- Sign the M1 dossier.
- **Hold anything but synthetic data.** "Only synthetic data belongs to this disposable host" (`spec.md`). The restore step
  in T013 and POC-023 must never bring real records onto it. And the synthetic data has to be reachable by the product:
  fixtures are created through supported provisioning, never by writing rows directly, so a proof cannot pass on a state
  the product itself cannot produce (`plan.md:9`, `plan.md:21`).
- **Resolve OD-31 or OD-42.** Both stay open: do not change entitlement enforcement, and do not add machine authentication
  or control routes. Current entitlements and user authentication are preserved as they are (`spec.md`).
- Run browser walkthroughs or browser rounds (`quickstart.md`, `acceptance.md`).
- Stop an existing service to free a port (`plan.md`).

Zero source diff is the expected result and must be shown, not assumed.
