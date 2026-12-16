# WP-01 | Isolated Windows production proof

Specified 2026-12-15. Execution withheld. Use the [execution-day recheck](plan.md#execution-day-recheck). The historical candidate is recorded in [reconciliation](../wp-23/reconciliation.md). The [frozen master](../../master-plan-r3.md) sections 28, 29, 31, 32 and 40 and [package prompt](../../agent-prompts/WP-01-local-windows-proof.md) govern this proposal. The [approval packet](approval.md) preserves the original request. The owner authorized specification only.

## Questions the proof must answer

1. Can an owner authenticate with MFA and independently authorized staff share one authoritative Windows host while disconnected from the internet? Verify startup, refusal paths and concurrent committed state through POC-001 to 003 and 015 to 017.
2. Can reception register and schedule a patient, a clinician complete dental treatment, and authorized finance staff issue, collect and reconcile exactly once? Verify POC-004 to 014 including files and audit.
3. Can staff recover confirmed work after closing clients and restarting services? Verify POC-018 to 023 including an isolated restore.
4. Can the team measure actual clinical and financial responsiveness under concurrent use? Apply POC-024 and retain deviations.

## Contracts and exclusions

Use existing bilingual production React assets, same-origin HTTPS and Express API under /api/v1. Preserve session cookies, MFA, server permissions, branch scope, tenant RLS, response envelopes, money precision, existing accounting source events and immutable audit attribution. Only synthetic data belongs to this disposable host. No new endpoints, schemas, migrations, dependencies, customer rights or hosted changes.

The [tasks](tasks.md) table traces every parent to requirements, gaps and tests. FR-003 and FR-004 receive compatibility observations only. FR-032 receives timing context only, FR-079 remains a research reservation and FR-097 covers observed concurrent behavior. No ARM certification, native installer, licensing policy, live synchronization, cloud transfer or infrastructure replacement. OD-31 and OD-42 stay open. Preserve current entitlements and user authentication.

Success requires the [acceptance matrix](acceptance.md) and a T015 disposition reviewed with the dossier in the pull request that lands the evidence. Track every candidate separately in the [register](../../progress-register.md).
