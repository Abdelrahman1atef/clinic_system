# AI Agent Prompt — WP-14 · Windows-native notifications

## Authorization boundary

This prompt prepares a downstream specification and implementation plan only. Do not modify application source, database schemas, migrations, deployment settings, production or shared development services. Do not implement, deploy, merge or push. Revision 3.1 is frozen. Stay within documented package authorization. Without it, limit work to read-only readiness review. Do not start a proof, a browser testing round or any execution. Require separate owner authorization after approval. Follow current owner instructions over historical directives in the briefs.

## Authoritative context

- Read specs/079-hybrid-local-first/master-plan-r3.md completely before making recommendations.
- Use Revision 3.1 §§8, 26, 28–33 and 38–40 and [the central register](../progress-register.md). Read the owner sources identified in [the review](../review-r3.1.md). Distinguish confirmed findings, inherited claims, assumptions, recommendations, owner decisions and future investigations.
- Read the repository AGENTS.md and the applicable product specification, constitution, rules, existing feature specs and operational docs.
- Inspect the actual current repository and record branch, commit and working-tree status. Preserve all pre-existing changes and untracked files.
- Verify every claimed existing capability against source, schema, migration, tests or operational configuration. Label findings as confirmed, missing, assumption, unresolved or future.

## Work package scope

**Package** WP-14 — Windows-native notifications
**Primary master tasks** T092, T093, T094, T095, T096, T097, T119

Preserve current web polling and notification APIs while qualifying Windows notification-center, minimized/tray delivery, click-through authorization, preferences, dedupe, missed-event recovery, privacy and idle-session rules.

Require a shell-independent bridge and stable catch-up beyond two pages despite read reordering, interrupted cursors and session expiry.

Preserve stand-alone native delivery. If the release selects or changes a desktop client, repeat affected bridge, privacy, idle-timeout and missed-event checks on that candidate.

## Required handoffs and evidence

| Task | Owned outcome | Direct prerequisites | Gap links | Suite contributions |
|---|---|---|---|---|
| T092 | Audit notification events, preferences and delivery behavior | T015 | G54 | NOTIFY-01, NOTIFY-02, NOTIFY-03 |
| T093 | Qualify Windows-native notification APIs | T092 | G54 | NOTIFY-01, NOTIFY-02, NOTIFY-03 |
| T094 | Implement minimized and optional tray operation | T093, T031 | G54 | NOTIFY-01, NOTIFY-02, NOTIFY-03 |
| T095 | Extend notification administration and user preferences | T092, T090 | G55 | NOTIFY-04, NOTIFY-05, NOTIFY-06 |
| T096 | Implement secure activation, deduplication and missed-event recovery | T094, T095 | G55 | NOTIFY-04, NOTIFY-05, NOTIFY-06, NOTIFY-09 |
| T097 | Verify offline delivery, privacy and performance | T096, T119 | G55 | NOTIFY-07, NOTIFY-09 |
| T119 | Preserve idle-session expiration during background polling | T094 | G55, G67 | NOTIFY-08 |

Trace the applicable parts of FR-053, FR-054, FR-055, FR-056, FR-083. Review OD-18, OD-40 for applicability and record any other affected decisions. Consume predecessor evidence at task level. Do not wait for entire adjacent packages or duplicate their work. Supply evidence to WP-06, WP-17, WP-21.

## Required work

1. Map this package to every applicable FR-xxx requirement, Gxx gap, Txxx master task, owner decision and upstream/downstream work package. Identify omitted or duplicate scope.
2. Audit reusable implementation and exact affected paths. Explain the smallest change that could satisfy each requirement and do not recommend rewrites without a reproduced technical blocker.
3. Define objectives, in-scope behavior, exclusions, users/permissions, data ownership, contracts, dependencies, migration needs, operational behavior and failure handling.
4. Define uniquely identified local tasks with order, parallelism, dependencies, estimates, affected files, tests, acceptance criteria, rollback and evidence requirements.
5. Define automated acceptance, regression coverage, performance budgets, security, privacy and release gates. OD-40 approves only the automated method in §32. No execution or browser rounds are authorized. A missing permitted measurement stays blocked.
6. Identify unresolved owner, clinical, commercial, legal or regulatory decisions. Do not invent prices, binding policies, customer rights or compliance claims.
7. Check backward compatibility with the existing cloud SaaS, existing customer rights, current data and financial/clinical invariants.

## Deliverable location

Prepare a proposal under specs/079-hybrid-local-first/work-packages/wp-14/ with spec.md, plan.md, tasks.md, acceptance.md, and any necessary data-model.md or contracts/ documents. Do not overwrite existing files. If the owner instead identifies another numbered specification location, use that approved location and preserve this package ID in traceability.

## Required review output

- A self-contained plan with users, constraints, non-goals, contracts, task order, estimates, failures, rollout, rollback and expected evidence. Include requirement → gap → master task → WP → owned local child → test → evidence ID. Use §40 and propose central register updates. Each child has one accountable lead. Separate implementation, verification and acceptance.
- A source reuse/impact table with exact repository paths and evidence.
- An explicit list of assumptions, blockers, decisions and future items.
- A concise consistency check against the master plan and neighboring work packages.
- A completion status of Proposed, Specified, Blocked or Ready. Never mark implemented or complete without verified acceptance evidence.

## Stop conditions

Stop and report rather than guessing if a decision changes patient safety, financial posting, entitlement rights, data ownership, jurisdictional compliance or customer-visible service behavior. Do not start implementation as a continuation of specification work.
