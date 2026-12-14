# WP-23 · Assignment and review

[Master §38](../../master-plan-r3.md#38-downstream-specification-strategy) and the [index](../../agent-prompts/README.md) identify the 28 distinct package lead roles. The lead for WP-NN owns that package and its §28 master tasks. A scoped lead may assign each local child to one named person or agent. Never assign a team as a joint accountable owner. Record the assignee before Ready. Vacant roles remain unstaffed and cannot execute.

| Responsibility | Accountable role | Boundary |
|---|---|---|
| Baseline, dependencies, integration order and central records | WP-23 governance lead | Coordinates changes and records decisions |
| API, schema and design updates | Producing WP lead | Owns the contract and affected consumers under [contracts](contracts.md) |
| Migration sequence and shared working copy | WP-23 integration coordinator | Holds the shared edit lock and assigns one writer at a time |
| Cross-package regression | WP-21 lead | Reviews integrated candidate and affected retests |
| Pilot and release evidence | WP-22 lead | Recommends disposition after applicable gates |
| Scope and final decisions | Product owner | Authorizes each distinct boundary |

The governance lead performs integration coordination unless a named replacement is recorded. Contributors advise or implement assigned children only after authorization. Require an independent reviewer for security, clinical, financial, migration and privacy work. The author cannot sign off their own final acceptance. T032 is a coordination roll-up under WP-09.

For reassignment, record the old lead, new lead, effective point, reason, outstanding obligations, baseline and handoff acknowledgment. Close the old assignment before activating the new one. Preserve prior authorship and review decisions.

## Decision control

The [open decision table](../../progress-register.md#open-decision-coordinators) assigns one package to prepare each decision. Preserve all applicable contributors listed in the prompts. Record the owner's answer, date, scope, affected tasks and evidence requirements. OD-40 is approved only for the method under §32. OD-18 still controls shell selection. An unresolved decision blocks dependent behavior, without delaying unrelated documentation.

Keep separate records for specifications, implementation, M1 execution, each remediation, changes beyond the approved measurement method, pilot, release, deployment, merge and push. Only the scope explicitly granted can proceed.
