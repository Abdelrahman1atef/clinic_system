# AI Agent Prompt — WP-21 · Integration, security and performance hardening

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-21 — Integration, security and performance hardening
**Primary master tasks** T041, T042, T043, T045, T046, T047, T048, T049, T050

Define cross-cutting integration outcome tracking, consent/webhook/e-invoice behavior, idempotency, RLS/RBAC, clinical and financial regression, doctor-facing performance, failure recovery and bilingual/native compatibility.

Own T046 after T088 and T091. Verify T118 across the release, approved UI measurement, lost responses, cloud regression and pre/post-write recovery. Keep independent suites separate.

T047 owns full §21 commercial hardware qualification under the approved §32 methodology. Preserve failed measurements, overhead and excluded samples. Apply §29 conditional edges to T050 and require FUT-01 on a mandatory shell. Reopen affected verification and acceptance after a client change.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T041 | Implement durable external operation tracking | T020 | G16 | OPS-08 |
| T042 | Qualify messaging, consent and webhook reconciliation | T041 | G16 | OPS-08 |
| T043 | Qualify e-invoice continuity and reporting | T041 | G16, G31 | OPS-08 |
| T045 | Verify duplicate prevention and uncertain-outcome recovery | T042, T043, T040, T127, T141 | G16, G27, G88 | OPS-08, CARE-01 |
| T046 | Execute authentication, authorization and tenant isolation checks | T088, T032, T082, T097, T144, T135 | G19, G20, G21, G33, G51 | ADMIN-06, SEC-01, SEC-02, SEC-03 |
| T047 | Complete measured performance qualification | T075, T073, T082, T097, T136 | G07, G25, G34, G36 | OPS-09 |
| T048 | Execute controlled failure and recovery testing | T075, T045, T135, T035 | G26, G28, G79 | OPS-11, SEC-04, SEC-06 |
| T049 | Complete bilingual and native compatibility verification | T024, T097, T076, T144 | G32, G36 | OPS-07 |
| T050 | Complete existing cloud regression testing | T046, T047, T048, T049, T045, T020 | G09, G35, G66 | OPS-01, OPS-10, SEC-05 |

Trace the applicable parts of FR-002, FR-006, FR-007, FR-008, FR-009, FR-010, FR-011, FR-013, FR-014, FR-016, FR-017, FR-018, FR-019, FR-020, FR-021, FR-029, FR-032, FR-035, FR-036, FR-049, FR-089, FR-091, FR-093, FR-095, FR-097. Review OD-06, OD-14, OD-19, OD-28, OD-34, OD-40, OD-41 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-22.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-21/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
