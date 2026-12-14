# AI Agent Prompt — WP-05 · Mandatory local backup and recovery

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-05 — Mandatory local backup and recovery
**Primary master tasks** T036, T038, T039, T040, T071, T126

Design consistent database, attachment and key recovery; local schedules, independent-copy option, verification, clean-host restore, ransomware resilience, retention and recovery runbooks.

Include live disk and temporary data encryption by edition, wrapping-key rotation, historical restores and lost-key failure. Separate backup custody from signing.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T036 | Establish consistent database and attachment recovery manifests | T019, T118 | G14, G22 | DR-01, DR-02, DR-03 |
| T038 | Implement protected encryption and recovery-key management | T126 | G14, G21, G22, G80 | DR-05, SEC-07 |
| T039 | Implement authorized clean-host restoration | T071, T132 | G14, G22, G78 | DR-01, DR-06 |
| T040 | Execute clinical and financial recovery rehearsals | T039 | G14, G22, G27 | DR-07 |
| T071 | Implement mandatory local backup and independent export | T036, T038 | G09, G23 | DR-02, DR-03 |
| T126 | Protect and qualify live storage at rest by Windows edition | T019, T061 | G79 | SEC-06 |

Trace the applicable parts of FR-009, FR-010, FR-011, FR-015, FR-016, FR-019, FR-030, FR-032, FR-089, FR-090, FR-091, FR-092. Review OD-13, OD-34 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-06, WP-11, WP-21, WP-22.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-05/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
