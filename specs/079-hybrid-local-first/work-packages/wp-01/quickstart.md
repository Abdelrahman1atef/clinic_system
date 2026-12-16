# WP-01 | Operator checklist for a future authorized run

1. Review [scope](spec.md), [approval](approval.md) and [register](../../progress-register.md). Stop here until written M1 authority, approved specification, named execution lead, accepted T124, candidate verification and approved isolation design are recorded.
2. Complete the [execution-day recheck](plan.md#execution-day-recheck) first. Allocate a run ID and evidence directory. Record candidate SHA, clean diff, machine and tool inventory. Follow [isolation](plan.md) and obtain T117 evidence before setup.
3. Follow [tasks](tasks.md). Capture build hashes, endpoint identities without secrets, fixture IDs, service readiness and rollback inventory. Stop on mismatch.
4. Execute [cases](acceptance.md) serially with independent client contexts. Reconstruct prerequisites per attempt. Preserve original failures and repeat IDs. No browser walkthroughs.
5. Record expected and observed results, timestamps, redacted artifacts, SHA-256, exclusions, defects and the lead's disposition per run. The disposition is reviewed with the T015 dossier in the pull request that lands the evidence, not run by run. Verify cleanup. T015 reports go or no-go to the owner with exact diff and remaining limitations. No deployment or automatic continuation.
