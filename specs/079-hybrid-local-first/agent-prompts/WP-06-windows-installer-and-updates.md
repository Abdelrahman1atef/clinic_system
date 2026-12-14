# AI Agent Prompt — WP-06 · Signed Windows installation and updates

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-06 — Signed Windows installation and updates
**Primary master tasks** T023, T024, T026, T027, T028, T029, T030, T074, T075, T076, T133, T134

Plan private runtime packaging, signed installer/update, service supervision, setup/repair/uninstall, firewall, safe upgrades, rollback and qualification across Windows editions and failure conditions.

Own T023, T024, T029 and T076. Include signing trust, support windows and interrupted migration both before and after new commits. Baseline assessment needs no shell prototype.

T023 and T024 supply observations to T076 even on failure. Record blocked cases and escalate mandatory gaps to OD-18 without passing failed checks. Requalify the selected release client under §29.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T023 | Qualify authentication, printing and file handling | T029 | G32 | OPS-07 |
| T024 | Qualify Arabic, RTL, PDFs, Excel, WebGL and peripherals | T023 | G32 | OPS-07 |
| T026 | Package approved Windows runtime components | T128, T134, T020 | G06, G17 | OPS-05 |
| T027 | Package Node.js, Prisma and compiled application resources | T026 | G05, G17 | OPS-05 |
| T028 | Implement Windows service supervision | T027, T019 | G17, G18 | OPS-05 |
| T029 | Implement signed installation, trusted HTTPS and pairing | T028, T031, T133, T126 | G17, G19 | OPS-05 |
| T030 | Implement updates, repair, uninstall and rollback | T029, T071 | G17, G28 | SEC-04 |
| T074 | Qualify Windows Home, Pro, Enterprise and applicable Education | T030, T024 | G04 | OPS-05 |
| T075 | Test sleep, restart, power, antivirus and disk conditions | T074, T040, T097 | G18, G26 | OPS-05 |
| T076 | Compare installed browser and native desktop approaches | T024, T014 | G37 | OPS-07 |
| T133 | Establish signing trust, rotation, offline verification and compromise response | T020 | G80 | SEC-07 |
| T134 | Define version support, end-of-life notices and compatible upgrade paths | T128 | G28, G82 | OPS-04 |

Trace the applicable parts of FR-002, FR-003, FR-004, FR-005, FR-006, FR-012, FR-014, FR-016, FR-020, FR-021, FR-073, FR-092, FR-093. Review OD-15, OD-17, OD-18, OD-34, OD-35 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-08, WP-10, WP-21, WP-25, WP-27.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-06/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
