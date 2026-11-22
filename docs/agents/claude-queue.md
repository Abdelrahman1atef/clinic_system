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

## Status at a glance (updated 2026-11-22)

Nothing merges before its tests pass. Tests run only in the owner's test window (Sunday to Thursday 18:00 to 08:45, and
Thursday 18:00 through to Sunday 08:45).

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| 6 | Refund / return / discount after payment (owner 2026-11-12, 23:23) | **Open — approved, awaiting the first red test (Lane 3, H1/H4)** | Owner approved the four recommendations on 2026-11-22. MVP v1.65, Spec Kit artifacts and initial refund regression tests are in the local `066-post-payment-settlement` worktree. | Run the refund tests in the Cairo test window, then implement 066. Branch-scoped return visibility shipped in 065. |
| 3 | Audit fixes, Waves 2 and 3 (finish plan phases 1–6) | **Engineering done — waiting for the owner's walk** | Phases 1–5 merged; the small build batch (2026-11-09); OPS-09 measured (2026-11-09); the Phase 6 automated retest passed (2026-11-10); the audit leftovers found by the coverage check merged (2026-11-11, `860a0334`, see claude-queue-done) | **Only the owner's browser walk, 12–15 November** (`docs/operations/phase6-retest.md`, walk list at the top). Then this task moves to claude-queue-done. The 50-user load check waits for the production server (go-live row D8) |

## Open tasks (details)

### [ ] 2026-10-31 — Audit fixes, Waves 2 and 3, high priority (packages A–F of `docs/audits/2026-10-25-production-readiness/16-status-2026-10-31.md`)
- **Asked by the owner (verbatim):** "i ok with all", then "this notic must be fix and finishe the is high periotity" (2026-10-31).
- **Lane / why blocked:** package A (money) is Lane 3 H4 — 64 merges each part after its green gate and check (owner rule 2026-10-31: merge as soon as the feature is done and its gate is green, after the planner checks the report). Packages B–F are Lane 2
  unless a part needs a spec amendment (H1), which is flagged. Items that depend on an owner decision (listed at the end of
  `16-status-2026-10-31.md`) wait for the owner's answer; everything else can start.
- **What was done:** the status of all 171 findings was re-checked in the code. `16-status-2026-10-31.md` lists what is fixed,
  partial, owner-only and open, plus ten bugs found outside the register.
- **Where it stopped (2026-11-11):** every engineering part is merged (phases 1–6, the automated retest and the audit leftovers;
  details in `16-status-2026-10-31.md` and `claude-queue-done.md`). What is left is the owner's browser walk, 12–15 November.
  Fixes the walk finds are built by the two lanes and merged when green; then this entry moves to claude-queue-done.
- **Plan it followed:**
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

### [ ] 2026-11-13 - Refund, return or discount after payment (item 6)
- **Asked by the owner (verbatim):**
  > لازم يكون فيه الية افضل للاسترداد او المرتجع او الخصم بعد ان يتم الدفع من قبل المريض فالوضع القائم يعطي سنريوهات مختلفة عن التصور المخطط له!! عند عمل الاسترداد يتم رجوع الرصيد في حساب المريض لكن يظل دين عليه في نفس فاتورة الخدمة نفسها. - وعند عمل اشعار مرتجع من قبل الموظف لا يظهر اي شيئ للمسؤل عن موافقة الاسترداد المالي
  > فتحت زيارة لمريض (في فرع معين) عن طريق الاستقبال وحولتها علي طبيب ثاني في العيادة لكن هناك ملاحظة لا يجب ظهور اسم مقدم الخدمة عند فتح الزيارة اذا لم يكن مقدم الخدمة ليس له صلاحية العمل في ذلك الفرع حتي لا يحدث لخبطة او نعطي تنبيه للاستقبال بذلك
  > الخدمات والتصنيفات ال كنت رفعتها في برانش عن طريق الكودوكس مش اتفعلت
- **Implementation invocation (verbatim):** `[$speckit-implement](D:\Programing\Projects\clinic_system\\.agents\skills\speckit-implement\SKILL.md)`
- **Lane / why blocked:** item 6 is Lane 3 H1/H4. The owner gave go on 2026-11-22. AGENTS.md §3 closes the test window until 18:00 Cairo on Sunday, and T001–T002 require the first red test before the billing code changes. Items 7 and 8 are recorded in claude-queue-done.md.
- **What was done:** prerequisites passed, all 5 requirements checklist items were checked, and the open remote branch touches only its own README. Drafted the paid and partially paid refund guard, credit-backed refund and payment-error regressions in `server/tests/billing/refunds-credits.test.ts` and the explicit correction test in `client/src/test/pages/Invoice.refund-credit.test.tsx`. The staged and unstaged diffs passed `git diff --check`.
- **Where it stopped:** local branch `066-post-payment-settlement` at `893758be`. The plan and test changes remain uncommitted. The first test command was deferred under §3 before launch, so there is no runner error or test result.
- **Next steps for Claude:**
  - Use the existing feature worktree and follow `specs/066-post-payment-settlement/tasks.md`. Establish the isolated test database, Redis index 7 and a dedicated upload folder, run the two regression files, then carry on with the tests and implementation for all four stories. The MVP amendment is in §12 rule 49. Record the implementation gate and planner review before closing this item.
- **Commands it could not run:** from `server/`, `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit tests/billing/refunds-credits.test.ts`; from `client/`, `npx vitest run --maxWorkers=1 src/test/pages/Invoice.refund-credit.test.tsx`. The full gate in the feature's `quickstart.md` remains pending.

## Entry template (for new tasks; not a task)

```markdown
### [ ] YYYY-MM-DD — <task in one line>
- **Asked by the owner (verbatim):** "<the request as written>"
- **Lane / why blocked:** <lane; the rule or limit that stopped it, e.g. "Lane 3 H4 billing math" or "sandbox: no Docker">
- **What was done:** <files read or changed; tests written; findings>
- **Where it stopped:** <branch `codex/<slug>` or "nothing committed"; last commit; failing command and its first error line>
- **Next steps for Claude:** <what is left, in order; decisions the owner already gave>
- **Commands it could not run:** <exact commands, e.g. `cd server; npm test -- tests/billing` — also listed in docs/owner-actions.md when only the owner may run them>
```
