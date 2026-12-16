# WP-01 · Approval packet for the isolated Windows proof

**Awaiting separate owner approval. No proof has started.** [Prompt](../../agent-prompts/WP-01-local-windows-proof.md) · [Master §31](../../master-plan-r3.md#31-first-implementation-milestone) · [Governance handoff](../wp-23/handoff.md)

## Decision requested

Authorize the WP-01 specification separately from execution. Use the approved specification to decide whether to authorize a synthetic, zero-source-change M1 run. Neither decision permits a source correction, deployment, merge or push.

## Proposed boundaries

- Confirm the frozen specification, named lead, T124 governance evidence, isolation design and explicit run authorization. The run records the full SHA it executes against in the [register](../../progress-register.md); the owner approves the result rather than the version beforehand. Stop on unexplained working-copy drift or possible contact with existing infrastructure.
- Start with T117. Require dedicated disposable PostgreSQL, Redis, uploads, credentials, ports and configuration. Use synthetic records only. Preserve shared development services and environment files. Start with a representative physical Windows x64 system.
- Follow master §28 T006–015. Use the existing production build. Cover POC-001–024 from §31, including two clients, authorization, clinical work, financial reconciliation, files, audit, WAN loss, client closure, restart and recovery. Do not run browser rounds.
- T014 uses only the approved §32 OD-40 method. Measure actual input to visible change and committed save to visible confirmation. Report device, builds, workload, raw sample counts, percentiles, failed and excluded samples with reasons and overhead. Use at least 1,000 valid observations per latency-sensitive workflow and reference configuration across three independent runs. Record deviations. T047 owns commercial hardware qualification.
- If blocked, preserve the attempt and stop the affected step. Under that step document reproduction, alternatives, minimal diff proposal, tests and rollback. Obtain written approval for that specific correction before editing source. No dependency on T016. Repeat affected steps and all 24 scenarios on the corrected build.

## Return for review

T015 must link the pinned baseline, run IDs, isolation and cleanup evidence, exact diff, failed attempts, any correction approval, complete repeat results, measurement limitations and go/no-go recommendation. Missing valid evidence, lost confirmed writes or duplicate financial effects block acceptance. No use of real data or automatic transition to WP-02.
