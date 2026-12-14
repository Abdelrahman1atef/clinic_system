# WP-23 · Governance and downstream preparation

**Specified · documentation only · 14 December 2026**

[Revision 3.1](../../master-plan-r3.md) governs all 28 packages. The owner authorized this governance package and preparation of the WP-01 approval packet. No execution, product change, test run, Git operation that changes state, deployment or external communication is authorized.

## Outcome

Give every contributor one source for scope, a single accountable lead, an ordered handoff and a reviewable evidence path. Preserve the current working copy and all existing customer, clinical, security and financial safeguards. Use the following sources in order.

1. The frozen master owns requirements, canonical gaps, master tasks, dependency conditions, package ownership, acceptance definitions and decision scope. §26 preserves the owner-supplied REV-G namespace.
2. The [progress register](../../progress-register.md) owns live assignments, decision coordination, approved scope, run records and acceptance. Its trace tables and [prompt index](../../agent-prompts/README.md) are derived views.
3. A package owns its local design, child tasks and acceptance detail. Resolve implementation discoveries there. Escalate architecture, safety, customer rights, commercial policy or scope changes for a versioned owner decision. Never silently reinterpret a frozen identifier.

## Reading order

Use [plan](plan.md), [child tasks](tasks.md), [ownership](ownership.md), [integration](integration.md), [contracts](contracts.md), [evidence](evidence.md), [acceptance](acceptance.md) and [handoff](handoff.md). Only the handoff prepares WP-01 for a separate decision.

## Repository constraints

AGENTS.md, docs/agents/current-plan.md and the active owner instructions govern working-copy access and tests. Apply the MVP, constitution and docs/rules.md to downstream designs. Retain production protections, forced tenant isolation, server authorization, audit, bilingual parity and migration history. The machine-authentication decision remains OD-42. Preserve the stricter live specialty check pending OD-31. No application API, schema, package dependency or operational configuration changes arise from WP-23.
