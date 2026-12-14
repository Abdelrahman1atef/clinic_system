# AI Agent Prompt — WP-01 · Isolated Windows production proof

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-01 — Isolated Windows production proof
**Primary master tasks** T006, T007, T008, T009, T010, T011, T012, T013, T014, T015, T117

Plan a future run of the existing production application using isolated, disposable PostgreSQL and Redis infrastructure with synthetic data. Specify evidence for core clinical and financial workflows, multiple clients, WAN loss, client closure, service restart and baseline performance. Target zero source changes and document evidence for any reproduced blocker.

Map all 24 proof scenarios. T117 precedes provisioning. OD-40 approves the method only. Preserve all existing databases, Redis and environment files.

Under §31, document an evidence-based remediation child on the failed proof step without waiting for T015 or T016. Require separate written owner approval per correction, rollback and a fresh POC-001–024 pass. T014 records the representative x64 baseline and all deviations, overhead and exclusions. Commercial qualification belongs to T047.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T006 | Prepare disposable infrastructure and synthetic fixtures | T117 | G03 | POC-001 |
| T007 | Verify production build provenance and runtime dependencies | T117 | G02 | POC-001 |
| T008 | Provision PostgreSQL roles, migrations, Redis and storage | T006, T007 | G05 | POC-001 |
| T009 | Start existing production API, workers and React assets | T008 | G03 | POC-001 |
| T010 | Verify local authentication and independent clients | T009 | G08, G20 | POC-002, POC-003, POC-015, POC-016 |
| T011 | Verify patient, appointment, encounter and dental workflows | T010 | G16 | POC-004, POC-005, POC-006, POC-007, POC-008, POC-009 |
| T012 | Verify invoices, payments, accounting, audit and documents | T011 | G16, G27 | POC-010, POC-011, POC-012, POC-013, POC-014 |
| T013 | Verify WAN loss, client closure and service restart | T012 | G08, G16, G26 | POC-017, POC-018, POC-019, POC-020, POC-021, POC-022, POC-023 |
| T014 | Record backend and doctor-facing performance baselines | T013 | G07, G25, G36 | POC-024 |
| T015 | Publish feasibility evidence, blockers and exact source diff | T014 | G02, G08, G40 | POC-024 |
| T117 | Establish strict isolation from existing databases and Redis | T124 | G65 | POC-001 |

Trace the applicable parts of FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-007, FR-009, FR-010, FR-011, FR-013, FR-016, FR-017, FR-032, FR-035, FR-079, FR-097. Review OD-40 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-02, WP-03, WP-06, WP-14.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-01/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
