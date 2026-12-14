# AI Agent Prompt — WP-07 · Commercial catalog and permanent rights

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-07 — Commercial catalog and permanent rights
**Primary master tasks** T065, T066, T067, T068, T069, T070, T129, T130

Extend existing plans, subscriptions, feature flags and entitlement resolution for independently purchased modules, permanent rights, recurring subscriptions, bundles, dependencies, trials, promotions, fulfillment, refund and customer grandfathering. Do not set prices or binding policy.

Own §§9.8–9.9 resolver and versioned commercial records. Reconcile P32, P33, P35 and tenant status. Prove exact historical credits and idempotent fulfillment for both sales paths.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T065 | Map commercial products to existing entitlement capabilities | T020 | G10, G46 | COMM-03 |
| T066 | Establish the approved module dependency graph | T065 | G10, G46 | COMM-03 |
| T067 | Implement permanent grant and version eligibility | T129, T130 | G11, G46 | COMM-01, COMM-02 |
| T068 | Extend recurring software and independent service subscriptions | T129, T130 | G11, G24, G30, G46 | COMM-01, COMM-02 |
| T069 | Implement idempotent commercial fulfillment | T067, T068 | G11, G30, G46, G76 | COMM-06, COMM-11 |
| T070 | Verify grandfathering, refunds, cancellation and reactivation | T069 | G11, G13, G30, G35, G46, G75 | COMM-05, COMM-10 |
| T129 | Specify and verify the entitlement precedence and conflict contract | T066 | G75 | COMM-10 |
| T130 | Version prices, currencies, taxes and historical agreement evidence | T066 | G76 | COMM-11 |

Trace the applicable parts of FR-008, FR-009, FR-010, FR-022, FR-023, FR-024, FR-025, FR-026, FR-027, FR-028, FR-029, FR-031, FR-032, FR-034, FR-045, FR-085, FR-086, FR-087, FR-088, FR-095. Review OD-01, OD-02, OD-03, OD-04, OD-05, OD-06, OD-07, OD-08, OD-09, OD-10, OD-31, OD-37 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-08, WP-09, WP-10, WP-11, WP-12, WP-13, WP-15, WP-19, WP-24.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-07/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
