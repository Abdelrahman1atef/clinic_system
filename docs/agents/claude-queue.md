# Claude queue — the owner's review gate

**What this file is (owner, 2026-11-09):** the one place to see every task that is not finished yet, what state it is in, and
what is left. When a task is finished, its entry moves, with the commit that finished it, to
[`claude-queue-done.md`](claude-queue-done.md) and is removed from here. So everything below is still open.

Codex, Claude or the owner may add a task (AGENTS.md §0a: a blocked agent writes one here and stops). Claude reads this file at
the start of every session and works the open tasks in order. The day-to-day order of branches and test runs is in
[`current-plan.md`](current-plan.md).

**Blocked** means any of: a Lane 3 rule (H1–H8) or the owner's "go" is needed; the task outgrew its lane while working; a
tool, permission, sandbox or network limit stopped the work; the local gate fails and the cause is outside the task; the
spec and the code disagree; the agent ran out of time or context.

## Status at a glance (updated 2026-11-09)

Nothing merges before its tests pass. Tests run only in the owner's test window (Sunday to Thursday 18:00 to 08:45, and
Thursday 18:00 through to Sunday 08:45).

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| 2 | 062 export quality (every PDF, Excel and CSV) | **Done except layer B's run** | Everything is merged (2026-11-09): tranches 1-7 part 1, the PDF font fix, the first-download guard, the prescription print and the one-page A5 fit, the Arabic paragraph direction, the clinical documents, the data exports, the treatment-plan PDF, the clinic audit-log export; the harness has no known gaps | Layer B (`e2e/exports-ui.spec.ts`, branch `062-exports-ui`) is written but not run - it needs the docker e2e stack (6b runs it with its e2e work, then it merges when green) |
| 3 | Audit fixes, Waves 2 and 3 (finish plan phases 1–6) | **Phases 1–5 merged** | Packages A–F, DOC-02, the small build batch (merged 2026-11-09) | Load run OPS-09; Phase 6 retest 12–15 November (prescriptions e2e merged 2026-11-09) |
| 4 | Full check of master after the 054–061 merges | **Partly done** | Server and client check on 2026-11-05 (1,690 of 1,691; the one failure fixed in `ac73f3f1`) | The e2e part runs in the Phase 6 retest; then this task closes with it |

## Open tasks (details)

### [ ] 2026-10-31 — Full check of master after the 054–061 merges
- **Asked by the owner (verbatim):** "i ok with all" (the planner's list of 2026-10-31: 058, the early check-in test, a full check
  of master, then the audit's Wave 2 remainder).
- **Lane / why blocked:** Lane 1 (tests only); not blocked — waits for the 054, 056, 057 and 061 merges.
- **What was done:** nothing yet.
- **Where it stopped:** nothing committed.
- **Next steps for Claude:** assigned to `clinic-system-6f` after the early check-in test. On the merged master: every server
  folder (one jest process per folder, big folders per file, `--maxWorkers=1`), all client shards, lint, typecheck,
  `build:check`, and the e2e critical path (`e2e/critical-path.spec.ts` + `reception.spec.ts`). A failure in the code under test is
  fixed in Lane 1/2, or reported to `clinic-system-64` when it touches billing rules (Lane 3). Report the totals per folder.
- **Commands it could not run:** none yet.

### [ ] 2026-10-31 — Audit fixes, Waves 2 and 3, high priority (packages A–F of `docs/audits/2026-10-25-production-readiness/16-status-2026-10-31.md`)
- **Asked by the owner (verbatim):** "i ok with all", then "this notic must be fix and finishe the is high periotity" (2026-10-31).
- **Lane / why blocked:** package A (money) is Lane 3 H4 — 64 merges each part after its green gate and check (owner rule 2026-10-31: merge as soon as the feature is done and its gate is green, after the planner checks the report). Packages B–F are Lane 2
  unless a part needs a spec amendment (H1), which is flagged. Items that depend on an owner decision (listed at the end of
  `16-status-2026-10-31.md`) wait for the owner's answer; everything else can start.
- **What was done:** the status of all 171 findings was re-checked in the code. `16-status-2026-10-31.md` lists what is fixed,
  partial, owner-only and open, plus ten bugs found outside the register.
- **Where it stopped:** nothing committed.
- **Next steps for Claude:**
  - **Approved plan (owner, 2026-10-31):** `docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md`.
    Decisions D1–D24 there replace the open questions.
  - **Phases:**
    - Phase 1: 98 does A (money, before 058), 6f does B (security) after the F0 bundle headroom.
    - Phase 2: 98 does 058, 6f does D (ops).
    - Phase 3: 98 does C (clinical), 6f does E (messaging).
    - Phase 4: 98 builds the clinic ZATCA e-invoicing feature (Spec Kit, Lane 3), 6f does F (tests, e2e).
    - Phase 5: the larger items and DOC-02.
    - Phase 6: the retest gate and the six-pass re-check.
  - **Way of working:** one small branch per package part (`bugfix/audit-<pkg>-<slug>`). Each fix gets a regression test that
    fails before the fix, and names its finding IDs in the commit. Tick the IDs in `16-status-2026-10-31.md` when merged.
- **Commands it could not run:** none yet.

### [ ] 2026-10-31 — Implement feature 062 export quality (after the finish plan, phase 7)
- **Asked by the owner (verbatim):** "i want stande alone spec for any feature of export the file to pdf or excle any source out but is
  file i check it some time but i found some bugs and missing data make this spec for todo of u to make after this all, also from the
  thinge u need for check the rtl and ltr".
- **Lane / why blocked:** Lane 2 (display and export only; no billing rule changes). Not blocked. It starts after phases 0–6 of
  `docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md`. Merge when done and green (owner rule 2026-10-31).
- **What was done:** spec on branch `062-export-quality` (3b19ee38). It covers 34 inventoried exports plus three missing ones
  (treatment-plan PDF, clinic audit-log export, per-patient record) and a Playwright Arabic/English export harness.
- **Where it stopped:** spec only.
- **Next steps for Claude:** `/speckit-plan` → `/speckit-tasks` → `/speckit-analyze` → implement US1–US6. Verify the overlaps
  built earlier rather than rebuilding them (FIN-05, CLN-06, C3-11, F-004, CLN-11, C4-20, the clinic ZATCA QR). Whichever
  implementer is free first takes it.
- **Commands it could not run:** none yet.

### [ ] YYYY-MM-DD — <task in one line>
- **Asked by the owner (verbatim):** "<the request as written>"
- **Lane / why blocked:** <lane; the rule or limit that stopped it, e.g. "Lane 3 H4 billing math" or "sandbox: no Docker">
- **What was done:** <files read or changed; tests written; findings>
- **Where it stopped:** <branch `codex/<slug>` or "nothing committed"; last commit; failing command and its first error line>
- **Next steps for Claude:** <what is left, in order; decisions the owner already gave>
- **Commands it could not run:** <exact commands, e.g. `cd server; npm test -- tests/billing` — also listed in docs/owner-actions.md when only the owner may run them>
```
