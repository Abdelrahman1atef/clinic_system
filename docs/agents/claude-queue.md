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

## Status at a glance (updated 2026-11-11)

Nothing merges before its tests pass. Tests run only in the owner's test window (Sunday to Thursday 18:00 to 08:45, and
Thursday 18:00 through to Sunday 08:45).

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| 4 | Owner feedback implementation plan, 2026-11-12 | **Plan complete locally; Git write blocked** | Reviewed code/spec and wrote `clinic-feedback-plan-2026-11-12.md`; owner chose zero invoices and both settings groups behind a button | Fetch latest source, recheck conflicts, commit/push planning docs; implementation remains a separate next step, with the plan's explicit product decisions |
| 6 | Refund / return / discount after payment (owner 2026-11-12, 23:23) | **Open — design done, needs the owner's 4 decisions (Lane 3, H4)** | Root cause found in code and the design written: `refund-after-payment-solution-2026-11-15.md` (22 edge cases, one atomic credit-note-plus-refund flow, guard on a refund that brings the debt back) | Owner's decisions (section 6 of that file), then spec amendment and build; return-request visibility is plan stage 1B |
| 7 | Provider not working in the visit's branch (owner 2026-11-13, 21:15) | **Built on `bugfix/provider-branch-access`, not merged** | Cause found: the provider list read only the default-branch column and no booking, walk-in or visit move checked the branch. Fixed on the server (list, booking, visit move), pickers, EN/AR message, spec §6 rule 35 line, new test `tests/branches/provider-branch.test.ts`. Typecheck (server + tests, client) passes | Run the test (and `tests/branches`, `tests/appointments`, `tests/encounters`) in the owner's test window, then merge --no-ff |
| 8 | Dental services and categories "not activated" (owner 2026-11-12, 23:02) | **Flow checked; cause fixed on `bugfix/branch-price-list`, not merged** | Owner 2026-11-15: discard the list, check the flow. Found: services are per branch and a branch made after the first started with NO services (only the first branch was seeded at set-up), so a second branch showed an empty price list. Fixed: a new branch copies the oldest branch's price list; *Services* offers *Copy price list* for an empty branch (`POST /services/copy-from-branch`); spec §12 rule 48; tests `tests/services/branch-price-list.test.ts` + AdminServices client tests (client pass) | Run the server test + `rbac`/`architecture`/`audit` matrices in the test window, then merge --no-ff. Still open (design): a service added later to one branch does not reach the others |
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

### [ ] 2026-11-12 - Save the owner's clinic feedback plan after Git access is restored
- **Asked by the owner (verbatim):**
  > make plan fore this , i am the project manger and owner i give u the full access , this the note need to see and make plan for it to implement it in system
  > 2- اذا تم عمل بحث بالوسوم لا يتم ظهور المريض عند البحث
  > البحث برقم الهاتف يجب ان يكون متاح حتي لو بدون مفتاح الدولة او المنطقة
  > البحث في قائمة الجنس يجب ان يكون ذكر او انثي فقط يبج ازالة اخري
  > 3- ماليا حتي لو تم تسجيل الطبيب للمتابعة الاولي او الثانية او عدد غير محدد من لمتابعات لازم يتسجل بتحط
  > بتحصيل مالي حتي لو كقيمة 0 جنية
  > عمل شات بين الموظفين يمكنهم التواصل مع بعضهم لكن فتح الصلاحيات بيد المالك
  > عملت اشعار  مرتجع لك مفيش مكان ظهر فيه او مش عارف فين بيظهر عشان نوافق عليه
  > يجب ان يكون اول شيئ يظهر للطبيب هي قائمة الانتظار
  > ويمكن جعل اعدادات العيادة التي تظهر للمالك تظهر بواسطة الضغط علي زر
- **Lane / why blocked:** implementation is Lane 3 (H1/H2/H3/H4/H6); this turn was planning only and the owner explicitly authorized the work. The blocker is Git filesystem access, not a missing repeat authorization. `git fetch origin` failed with `error: cannot open '.git/FETCH_HEAD': Permission denied`.
- **What was done:** reviewed applicable specs, constitution, rules, code map, queue/current plan, patient search/phone/tag logic, billing/no-charge/returns, notification recipients and dashboard/navigation. Wrote `docs/agents/clinic-feedback-plan-2026-11-12.md`. Owner selected **فاتورة صفرية (Recommended)** (no cash payment) and **الاثنان معًا** (both onboarding cards and administration links behind a button). No application source or data changed; no tests run for the planning-only task.
- **Where it stopped:** local `master` at `07120e63`; planning file and this queue entry are uncommitted. Local remote-ref conflict check found only `origin/ali/clinic-group-scheduling`, changing its own README; cannot establish freshness until fetch succeeds.
- **Next steps for Claude:** preserve/read the plan, restore ordinary writable Git access, fetch latest master and repeat conflict check, then save the plan on its own docs branch and commit/push this handoff per AGENTS §0a. Treat the plan as a plan, not completed implementation. Before application work, write Spec Kit docs and spec amendments, resolve the plan's explicit timing/chat decisions, and execute red-to-green gates. Do not ask the owner to repeat the access authorization already given.
- **Commands it could not run:** `git fetch origin` failed as above. Branch creation, `git add`, `git commit`, merge and push were not attempted because the session marks `.git` read-only; required follow-up includes the isolated `docs(agents): queue clinic feedback plan for Claude` commit and push. No production/secret command was needed.

### [ ] 2026-11-13 - Owner notes added after the 2026-11-12 plan (items 6, 7, 8 above)
- **Asked by the owner (verbatim):**
  > لازم يكون فيه الية افضل للاسترداد او المرتجع او الخصم بعد ان يتم الدفع من قبل المريض فالوضع القائم يعطي سنريوهات مختلفة عن التصور المخطط له!! عند عمل الاسترداد يتم رجوع الرصيد في حساب المريض لكن يظل دين عليه في نفس فاتورة الخدمة نفسها. - وعند عمل اشعار مرتجع من قبل الموظف لا يظهر اي شيئ للمسؤل عن موافقة الاسترداد المالي
  > فتحت زيارة لمريض (في فرع معين) عن طريق الاستقبال وحولتها علي طبيب ثاني في العيادة لكن هناك ملاحظة لا يجب ظهور اسم مقدم الخدمة عند فتح الزيارة اذا لم يكن مقدم الخدمة ليس له صلاحية العمل في ذلك الفرع حتي لا يحدث لخبطة او نعطي تنبيه للاستقبال بذلك
  > الخدمات والتصنيفات ال كنت رفعتها في برانش عن طريق الكودوكس مش اتفعلت
- **Lane / why blocked:** item 6 Lane 3 H4 (money rule). Item 7 touches branch access (§6 rule 35, feature 047). Item 8 has no source material.
- **What was done:** compared the notes with `clinic-feedback-plan-2026-11-12.md`. The plan covers only "the return notice shows nowhere" (stage 1B). Nothing else here is in it. No code changed.
- **Next steps for Claude:**
  - **6:** reproduce on a paid invoice: refund -> the patient's balance returns but the same invoice shows a debt again. Decide the rule with the owner: after a paid invoice, a return, refund or discount should reduce what the invoice owes (credit note path), not leave a new debt. Write the spec amendment (§12 rules 33/44) before code. The "nothing shows for the approver" half is plan stage 1B; build it first.
  - **7:** reproduce: reception opens a visit and picks a provider with no `user_branches` row for that branch. Expected: the picker lists only providers who work in the visit's branch (`branch.service` worksIn / `branchMemberIds`), or reception sees a warning. Ask the owner which (hide or warn); default recommendation: hide, and show a warning when the booked provider no longer works there.
  - **8:** the 2026-11-05 catalogue task was discarded (see claude-queue-done); the branch the owner remembers does not exist (`ali/dental-service-catalogue` held only a queue note). Ask the owner for the services and categories list; do not invent one.
- **Commands it could not run:** none run (planning only).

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
