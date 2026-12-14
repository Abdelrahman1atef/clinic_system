# WP-23 · GOV-01 documentation checks

This checklist qualifies preparation only. Independent acceptance and future execution remain separate. See the [consistency report](../../review-r3.1.md) for the structural review.

| Case | Required check | Failure disposition |
|---|---|---|
| A | Match frozen digest and HEAD to [plan](plan.md), preserve prior owner changes and confirm scope | Reconcile drift before relying on the baseline |
| B | Preserve 97 FRs, 85 canonical gaps, 19 review items with 21 links, 144 tasks, 28 packages and 113 suite IDs | Reject lost IDs or duplicate credit |
| C | Check single producer, named review responsibilities, shared UI, tenant classification, worker ownership, migration and test isolation | Hold conflicting work pending coordination |
| D | Exactly 41 open decision assignments, OD-40 approved method only, no implicit execution | Return any unassigned decision or unsupported approval |
| E | Sort all nodes for baseline, Tauri and Electron. Check T088 before T046, T053 before T054 before T055, and no extension prerequisite for base release | Block promotion on cycles, stale evidence or missing gates |
| F | Verify every child anchor and evidence reference, WP-01 packet, stage-specific measurement and blocked-proof recovery | Preserve failed checks and correct the documentation before handoff |

Review master §36 against the MVP, roadmap discipline, localization, design system, API envelope, layering, security, tenant isolation and acceptance obligations. OD-31 and OD-42 remain explicit downstream gates. No change to the constitution, roadmap, product contracts or implementation occurs here.
