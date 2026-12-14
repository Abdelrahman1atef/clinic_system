# AI Agent Prompt — WP-09 · Customer profiles and Super Admin controls

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-09 — Customer profiles and Super Admin controls
**Primary master tasks** T032, T083, T084, T085, T090, T091

Extend the existing admin app and platform APIs for unified customer profiles, independent account/payment/license/health/connectivity states, customer-specific and global feature control, installations/devices, authorization, audit and medical-data exclusion.

Treat T032 as coordination only. Deliver T090 before T088, and consume T086–089 evidence for T091.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T032 | Coordinate centralized Super Admin delivery through T083–T091 | T091 | G33, G47 | ADMIN-01 |
| T083 | Manage commercial capabilities, grants and dependency configurations | T070, T090 | G46 | COMM-03 |
| T084 | Extend unified customer profiles and independent states | T031, T079, T090 | G47, G48 | ADMIN-01 |
| T085 | Implement installation and operational health monitoring | T019, T031, T072, T090 | G48, G50 | ADMIN-01 |
| T090 | Extend platform permissions and audit controls | T005, T020 | G53 | ADMIN-04, ADMIN-05 |
| T091 | Complete centralized administration acceptance | T083, T084, T085, T086, T087, T088, T089, T090, T073, T035 | G47, G53 | ADMIN-01, ADMIN-04, ADMIN-05 |

Trace the applicable parts of FR-022, FR-025, FR-026, FR-027, FR-028, FR-043, FR-044, FR-045, FR-047, FR-048, FR-049, FR-051, FR-052. Review OD-01, OD-02, OD-19, OD-31, OD-42 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-08, WP-10, WP-14, WP-21, WP-24, WP-26.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-09/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
