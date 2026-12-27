# WP-23 · Coordination plan

## Baseline

Clinic HEAD `1071e0b001b977208a3c4469fe39bfccdd0184e2` on master. The owner snapshot and Feature 079 directory were already untracked. The frozen master is a working-copy artifact. Its SHA-256 over saved bytes is `710cfa4a2c0b9bc95f5c904b99a7b64c6e1efed8636c9ee2e1d79d1b94336120`. Recheck both commit and file fingerprint at handoff. #209 re-recorded it: the three entries that paired macOS with Linux are split (FR-077 macOS, FR-077a Linux for internal use, the class-B scope row and the preserve bullet likewise), no class, gap reference or conditional entry moved, and the fingerprint above is the file after that change. Preserve the owner's files and report divergence before using a different baseline. 2026-12-27 re-recorded it again, under change control: the owner deleted the signing condition, so T133 left T029's direct prerequisites (`:2513`) and nothing else in the master changed.

## Operating sequence

1. Record scope authorization and baseline. Reconcile owner requirements and inventory shared contracts in parallel using read-only passes. Follow T001–005 and T124 in [§28](../../master-plan-r3.md#28-consolidated-task-register).
2. Before a package is Ready, establish the accountable assignment, allowed paths, input versions, direct evidence dependencies, outstanding decisions, release applicability, test isolation and review responsibilities. Record a blocked condition against only the affected activity.
3. For an authorized specification use the [package prompt](../../agent-prompts/README.md) and master §39. Produce a self-contained spec, plan, local child tasks and acceptance criteria. Include affected source paths, reuse, exclusions, permissions, contract compatibility, time range, failure cases, rollback, evidence and consumers. Link the canonical task directly. Split work into independently reviewable children.
4. Review the producer's relevant evidence before a consumer proceeds. A contract can be reviewed before a whole package closes. Failed qualification may inform a decision only where §29 permits it. Approval of a plan never starts implementation.
5. Record the review disposition and send the next package its baseline, completed input references, open blockers and decision scope through the register. Reopen invalidated evidence on any material change.

## Exception handling

If ownership, contract, migration order or scope conflicts, suspend the conflicting change, preserve both proposals and refer to the coordinator. Record resolution, reviewer, affected IDs and superseded evidence. No automatic workspace cleanup, rollback or branch replacement. Any future authorized rollback must preserve new commits and clinical records under master §7.6.
