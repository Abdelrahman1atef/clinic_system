# Feature 079 · Revision 3.1 change summary and consistency report

**14 December 2026 · Frozen planning baseline.** [Master plan](master-plan-r3.md) · [Prompt index](agent-prompts/README.md) · [Progress register](progress-register.md)

## Review basis

The pre-edit master was authoritative. Its only difference from the owner's R3 snapshot was the final report's planning-file accounting. The owner request supersedes the older immediate proof instructions and historical workflow directions. The reviewed working tree already contained the untracked owner snapshot and Feature 079 folder. No branch, remote, queue, roadmap, governance, source, service, database or owner document was changed.

| Input read | SHA-256 before revision |
|---|---|
| specs/079-hybrid-local-first/master-plan-r3.md | `fcd2c437a96ae76456104769b932fbfa6616ed0347b7c0ada4735ca2ffcccb3a` |
| docs/feature079.md | `afb9f5b2eadbc937f79e867cd6ee53422ee71665ac753525f1bfdf6e69c8a975` |
| 079-windows-first-modular-business-plan-amendment.md | `b547e0e1ead7f336a0300f4e2d06f39ada07c02a76d9cb9bae1a86020b8137d7` |
| clinic-system-hybrid-local-first-architecture.md | `4519965e71606def83299b61417fc9ae205c7c9482b4e2fd7c90b71a03bbb9f0` |

The last two files were available by exact name in the owner's Downloads directory. The named repository paths were absent, so equivalence to any other copies is unconfirmed. The owner supplied the authoritative original review mapping. Master §26 resolves all 19 REV-G items through 21 canonical links, including both targets for REV-G73 and REV-G85. No additional tasks or progress credits were created.

### Source checks

- Clinic HEAD `1071e0b001b977208a3c4469fe39bfccdd0184e2`. Reviewed repository instructions, current plan and queue, MVP §§25–26 and episode constraints, constitution, rules, phase and backlog context. Existing product and security rules remain in effect. Any change to the commercial or machine-identity contract needs recorded reconciliation.
- The architecture brief's §§3–9 and 11–16 map to master §§6–9, 19–23 and 29–32. The Windows amendment's §§1–5 and 7–10 map to §§2–9, 19–21, 26–33 and 36–41. Original gaps G01–40, growth and administration, notifications and all inventory extensions remain. Tauri is conditional. Unrestricted synchronization and live Dental Shop integration stay deferred.
- Landing pricing, signup, onboarding checklist, subscription routes and portal components, billing callback handling, tenant status and entitlement inputs were checked locally. §9.8 separates actual resolver behavior from proposed policy. No current self-service add-on store or offline grant system is assumed. Notification page ordering and parameters were checked against the repository and service in `server/src/modules/notification/`.
- Feature 078 `specs/078-clinic-accounting-profitability/spec.md` US1/US3, accounting routes, stock services and module registry confirm the opening, valuation and access constraints. Base regression still includes 078. Independent cutover and supplier precision evidence move from FR-010 to the relevant extension paths under FR-057/059/061/070.
- Dental Shop HEAD `a1f2b20fdb8498b654b0c36c0aa73e71992da1de`. Checked `docs/features/F06.md`, `F07.md`, inventory reservation and purchasing revision references under `backend/app/`. F06-API-008 success remains gated. F07 cost evidence confers no authority for allocation formulas. No external implementation was imported.

## Change accounting

| Register | R3.0 | R3.1 | Treatment |
|---|---:|---:|---|
| Requirements | 83 | 97 | 14 additions, 20 foundation, 49 commercial, 17 extensions and 11 backlog overall |
| Gaps | 72 | 85 | Corrected original 30/37/5 plus 7/6/0 gives 37/43/5 by priority |
| Master identifiers | 124 | 144 | 134 active, three conditional, six deferred and T032 coordination |
| Packages | 22 | 28 | Added governance, two lifecycle packages, cloud resilience and two reservations |
| Owner decisions | 30 | 42 | 41 open, OD-40 methodology approved |
| Acceptance IDs | 80 | 113 | 90 mandatory including 24 proof cases, 20 extension and three conditional/future |
| Active person-weeks | 100–173 | 139–242 | 110–192 mandatory plus 29–50 independent. Optional and unestimated future work remains outside both. |

The 32 planning paths consist of the revised master, prompt index and WP-01–22, plus this report, the progress register and WP-23–28. The index links each exact filename. WP-23 governance documents and WP-01 approval preparation are separately authorized. No product implementation was started.

## Freeze and governance handoff

The initial 32-file check passed 1,303 structural assertions before WP-23 preparation. The final 42-file review checked 1,362 assertions including the approved mapping, decision coordinators, task dependencies, prompt ownership and local links. The [governance package](work-packages/wp-23/spec.md) adds nine documents covering the specification, plan, tasks, acceptance, ownership, integration, contracts, evidence and handoff. The tenth addition is the [WP-01 approval packet](work-packages/wp-01/approval.md). The central register tracks these documents separately from product progress. See [baseline fingerprint](work-packages/wp-23/plan.md).

The final amendments preserve the original task graph and add the conditional T050 rule in §29. WP-01 owns remediation under the failed step, with separate correction authority and a mandatory repeat before M1 acceptance. The 41 open decisions remain assigned in the progress register. No proof or product verification has run.

## Structural verification

Checked the saved Markdown registers using ID expansion, set comparisons, task-level topological traversal, prerequisite closure and arithmetic. For repeat review, treat §28 rows as vertices, direct prerequisites as incoming edges and §26 task lists as coverage links only. Compare §38 assignments with the index and each prompt's primary list. Join the progress rows to the acceptance definitions in §§31–32. Recalculate after any change.

| Question | Result |
|---|---|
| Baseline preserved? | All original requirement, gap, task, decision, principle, ADR, package and acceptance IDs retained. |
| Unique ownership? | All 144 identifiers have one package. T023/T024/T076 and T029 belong to WP-06, T046 to WP-21, T118 to WP-02, T032 to WP-09 and T001–005/T124 to WP-23. |
| Missing or cyclic prerequisites? | 249 direct edges, one structural root T001. All 144 vertices sort. No dangling task references, self-dependencies or cycles. Package-level exchanges are staged by task. |
| Reachability? | Every task reaches a §29 gate. T053 precedes T054 and T055. T055 with ancestors covers exactly 112 mandatory tasks plus T032. No extension or deferred work is required. A mandatory shell adds one conditional edge into T050. Both variants sort all 144 tasks with 250 edges. Tauri requires 114 executable tasks and Electron 113. Changing client invalidates affected evidence through T055. |
| Scope separation? | Inventory terminals T104–106, procurement T112, equipment T115 and contract T116 are independently reachable. T112 requires common receiving controls, without T104–106. COMM-04 and INV/PROC cases are excluded from commercial release. |
| Trace gaps? | All 97 requirements link to registered gaps. Every canonical gap has a requirement and tasks. Every task has a gap, a package and a suite contribution. All 113 acceptance IDs have planned evidence slots. Aliases earn no credit. |
| Evidence complete? | No. Structural reachability assumes later approvals and passing evidence. No product checks, proofs, pilot, deployments or release actions took place. WP-23 documentation children are defined. Product implementers, execution records and acceptance remain pending. |

## Unresolved decisions

[Master §33](master-plan-r3.md#33-owner-decision-register) preserves all 42 decisions. The progress register assigns 41 open decisions to their coordinating packages. OD-40 authorizes measurement methodology only. T014 establishes the M1 baseline and T047 qualifies commercial configurations. Browser rounds are prohibited. Proof remediation needs a separately approved minimal correction and a successful repeat of all 24 scenarios before M1 acceptance.

- **Commerce and continuity** — OD-01–10, 31–33 and 37 cover product boundaries, contract protection, pricing and tax versions, renewal, grace, refunds, offline terms, transfers and the P32 specialty discrepancy.
- **Operations and data** — OD-11–19, 28, 34–36, 38, 41–42 cover recovery custody, jurisdiction, redistribution, ARM, support, servicing, cloud limits, exit, drafts and machine authentication.
- **Independent products** — OD-20–27, 29–30 and 39 cover financial cutover, approvals, QC and storage, clinical usage, integration and consolidation. These decisions cannot hold up a standalone synthetic proof.
