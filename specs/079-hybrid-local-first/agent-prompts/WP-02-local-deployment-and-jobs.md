# AI Agent Prompt — WP-02 · Local deployment configuration and job ownership

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-02 — Local deployment configuration and job ownership
**Primary master tasks** T016, T017, T018, T019, T020, T118, T121, T125, T127

Define minimal deployment-mode configuration, local versus cloud worker ownership, scheduler uniqueness, health/readiness, queue isolation and recovery while preserving hosted SaaS behavior.

Own T118 lifecycle classification and the §6.3 availability matrix. Specify safe interrupted forms, concurrent takeover, idempotent retries and tenant-scoped draft cleanup.

T016 consumes accepted M1 only. WP-01 retains a separately approved minimal correction under the blocked proof step. Never require T016 for the original or repeated proof.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T016 | Introduce proven deployment configuration adaptations | T015 | G03 | OPS-01 |
| T017 | Separate deployment-specific routes and capabilities | T125 | G03 | OPS-01 |
| T018 | Assign local and cloud worker ownership | T017 | G15 | OPS-06 |
| T019 | Implement local readiness and recovery diagnostics | T121 | G18, G33 | OPS-06 |
| T020 | Verify unchanged cloud behavior | T019, T118, T127 | G35 | OPS-10 |
| T118 | Extend tenant lifecycle and export classification | T017 | G66 | SEC-05 |
| T121 | Verify queue isolation, registration and recovery ownership | T018 | G69 | OPS-06 |
| T125 | Specify the deployment and connectivity acceptance matrix per feature | T016 | G09 | OPS-01 |
| T127 | Protect clinical revisions, interrupted input and uncertain save outcomes | T017 | G88 | CARE-01 |

Trace the applicable parts of FR-001, FR-002, FR-008, FR-009, FR-010, FR-012, FR-018, FR-019, FR-020, FR-029, FR-049, FR-089, FR-095, FR-097. Review OD-32, OD-41 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-04, WP-05, WP-06, WP-07, WP-09, WP-12, WP-17, WP-21, WP-24, WP-25.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-02/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
