# WP-23 · Working copy, migrations and integration

These procedures apply only to separately authorized future work.

## Workspace and test isolation

- Use one main working copy, no new worktrees, and a dedicated branch per authorized change. Register the base commit, branch, paths, current writer and reviewers before editing. Only the checkout holder may change branches or edit shared paths. Never overwrite, stash or reset another contributor's work.
- Parallel agents may inspect pinned revisions and prepare non-mutating reviews. Serialize file writes, branch handoffs and tests. On a conflict record the affected paths and wait for an explicit handoff.
- Before testing, bind a run ID to dedicated disposable database, Redis instance, storage, ports, credentials, queue namespace and synthetic fixtures. Verify the target before use. Refuse port 5433, shared services, existing environment files and real data. Preserve current single-process and memory rules. M1 additionally requires T117 isolation before setup. Do not run browser rounds.

## Migration coordination

The integration coordinator reserves the migration sequence in the [central register](../../progress-register.md). One producer owns each change. Record migration identity, predecessor, affected models, tenant classification, compatibility window, upgrade and recovery plan, reviewer and consumer packages. Resolve collisions before generating migrations. Never edit applied history or use database push.

Require independent review of migration order, fresh and existing installations, RLS and role grants, export and retention coverage, financial precision, source events, backup and forward recovery. Rehearse failed and interrupted upgrades on isolated fixtures only under separate authorization. After new writes, retain the current data and prove lossless forward recovery under §7.6.

## Integration sequence

Review against the pinned base and latest approved contracts. Check overlap with other branches, provider and consumer tests, design parity, security and financial review, migration evidence and rollback. WP-21 checks the integrated candidate and any dependent packages. WP-22 records release disposition separately. Require explicit merge authority before integration and explicit push and deployment authority for those actions. Revalidate evidence after conflicts, candidate changes or failed checks. Unresolved material defects block promotion.
