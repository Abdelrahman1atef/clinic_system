# AI Agent Prompt — WP-22 · Migration rehearsal and commercial pilot

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-22 — Migration rehearsal and commercial pilot
**Primary master tasks** T051, T052, T053, T054, T055

Plan measurable hardware sizing, supported capacity, operational runbooks, authority transfer rehearsal, pilot entry/exit gates, customer protections, support readiness, rollback and evidence package.

Separate entry after T053, explicitly authorized T054 and post-pilot T055. Preserve 078 regressions and exclude unshipped optional products from mandatory acceptance.

Require a current client decision, applicable T050 dependencies and build-specific evidence. A changed desktop technology invalidates affected acceptance through T055. Keep T014 observations separate from commercial T047 results.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T051 | Publish supported hardware and measured capacity | T050, T136 | G34, G85 | OPS-09 |
| T052 | Produce installation, maintenance and support runbooks | T051 | G33 | OPS-12 |
| T053 | Rehearse controlled authority transfer | T052, T040, T144 | G29 | OPS-11 |
| T054 | Conduct separately authorized pilot qualification | T053 | G31 | OPS-12 |
| T055 | Produce release acceptance and readiness evidence | T054 | G31 | OPS-12 |

Trace the applicable parts of FR-033, FR-035, FR-036, FR-049, FR-094. Review OD-14, OD-17, OD-28, OD-36, OD-40 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-28.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-22/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
