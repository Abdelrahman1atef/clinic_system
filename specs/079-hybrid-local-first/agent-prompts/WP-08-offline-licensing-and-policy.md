# AI Agent Prompt — WP-08 · Offline licensing and policy exchange

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-08 — Offline licensing and policy exchange
**Primary master tasks** T033, T034, T035, T086, T120, T131

Design signed offline entitlement snapshots and asynchronous desired/delivered/applied policy revisions, installation binding, acknowledgment, retries, stale replay protection, continuity and revocation without blocking essential care.

Distinguish temporary WAN loss from permanent isolation, including signed removable media, clock drift, key compromise and delayed acknowledgments.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T033 | Implement signed offline entitlement verification | T031, T070, T133 | G12 | COMM-08 |
| T034 | Implement approved continuity, revocation and recovery behavior | T120 | G12, G77 | OPS-02, COMM-08 |
| T035 | Verify license transitions and clinical-access preservation | T131, T132 | G12, G13, G75 | COMM-07, COMM-10 |
| T086 | Implement signed administrative policy delivery | T034, T090 | G49 | ADMIN-02, ADMIN-03 |
| T120 | Implement policy revision and installation replacement protection | T033 | G68 | ADMIN-02, ADMIN-03 |
| T131 | Qualify permanently disconnected activation, renewal and servicing | T086, T128, T030 | G77 | OPS-02 |

Trace the applicable parts of FR-019, FR-023, FR-024, FR-026, FR-030, FR-031, FR-045, FR-046, FR-086, FR-087, FR-089, FR-090. Review OD-03, OD-04, OD-05, OD-06, OD-31, OD-32, OD-33, OD-34, OD-42 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-04, WP-09, WP-21, WP-25.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-08/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
