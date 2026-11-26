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

## Status at a glance (updated 2026-11-24)

Nothing merges before its tests pass. Tests may run at any hour (owner, 2026-11-23: the test window is removed).

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| — | Clinic follow-up, visit invoices, documents and live updates | **Awaiting owner approval** | Located the statement and invoice shortcuts, reviewed notification polling and return rules | Confirm scope and sick-leave eligibility |
| 3 | Audit fixes, Waves 2 and 3 (finish plan phases 1–6) | **Engineering done — waiting for the owner's walk** | Phases 1–5 merged; the small build batch (2026-11-09); OPS-09 measured (2026-11-09); the Phase 6 automated retest passed (2026-11-10); the audit leftovers found by the coverage check merged (2026-11-11, `860a0334`, see claude-queue-done) | **Only the owner's browser walk, 12–15 November** (`docs/operations/phase6-retest.md`, walk list at the top). Then this task moves to claude-queue-done. The 50-user load check waits for the production server (go-live row D8) |
| 070 | Visit workflow refinements | **Implemented portions integrated on master** | Waiting table, clinical entry, history/statement, invoice visibility, ordinary tooth-service uniqueness and chat alerts | Audited removal, spanning-work overlap, actual document incident, provider assets, sick-leave decision and full gate |
| 071 | Click rows to open details across the clinic app and console | **Integrated on master** | Shared row behavior and screen rollout merged in `c7007517` | Any remaining automated verification |
| 072 | Shared waiting room and patient activity sounds | **Integrated on master by owner request** | Shared dashboard views and activity alerts merged in `0dbbe5b3`; overlap with 070 resolved in `64e706e7` | Remaining automated gates |

## Open tasks (details)

### [ ] 2026-11-26 — Clinic follow-up, visit invoices, documents and live updates

- **Asked by the owner (patient and invoice references removed from this copy):**

  ```text
  كشف حساب المريض
   يظهر كزر  وليس بيان
  في مربع الزيارات
  اشعار مراجعة  تقرير الطبي وتقرير تفصيلي
  لا يعملو محتاجين مراجعة
  ونضيف عليهم الاجازة المرضية
  الوصفة محتاجة تظهر مضغوطه في صفحة واحدة

  عيزين نظبط التحديث التلقائي ضروري بدل ما كل شوية نعمل تحديث للصفحة
  [1:52 pm, 26/11/2026] Brother: عشان اشعارات الدف ودخول المريض يسمع للطبيب بدون ما يحتاج يقلع الجلافز كل شوية ويعمل ريفريش
  [1:53 pm, 26/11/2026] Brother: ليه مع المتابعة ازرار الاجرائات بتختفي ؟!
  [1:55 pm, 26/11/2026] Brother: علي الكرسي دي برضو عيزين نلغيها لانها مش منطقية ان يبقي اكتر من مريض علي الكرسي
  [1:56 pm, 26/11/2026] Brother: بمجرد ما تفتح الزيارة بيخلي المريض علي الكرسي
  خلينا نلغيها احسن
  [2:10 pm, 26/11/2026] Brother: المفروض لما نضغط علي الفواتير يدخلني علي فواتير الزيارة
  سواء كشفية او خدمات
  حتي لو صدرنا الفاتورة في اي وقت لاحق
  [2:10 pm, 26/11/2026] Brother: لما ندخل هنا علي الفواتير يظهرلنا زرين لكل فاتورة مصدرة
  طباعة تيكيت
  طباعة فاتورة
  [2:17 pm, 26/11/2026] Brother: كشف الحساب محتاج ينضاف كزر  جنب كلمة الزيارات بدون اخذ مساحة اضافية من تلك الصفحة
  [2:20 pm, 26/11/2026] Brother: فيه مشكل محاسبية في عرض كشف الحساب الظاهر في الصورة
  لو راجعت بيانات المريضة [اسم المريضة]
  هتلاقينا عملنا مرتجع للفاتورة رقم  [رقم الفاتورة]
  ولا زال الفاتورة مسجلة في كشف حسابها بعد عملية الالغاء!
  ```

- **Lane / why blocked:** Lane 3 H1/H4/H8. The complete request changes specified queue and invoice navigation behavior, touches billing and legal document rules, and includes the existing open visit-document item. Sick leave also requires the country and counsel decision under MVP §29 VD4/VD8.
- **What was done:** Reviewed MVP §§8, 12, 28 and 29, feature 070, the Encounter history and statement components, waiting-room actions, notification polling and the statement query. The statement overview currently sits above visit history, and the invoice shortcut selects one invoice. Existing notifications poll while the tab is visible and chime for eligible arrivals while focused. The statement excludes cancelled invoices and retains issued invoices and their credit notes. The reported patient record and document incident have yet to be verified.
- **Where it stopped:** Reviewed `master` at `579c85b1`. Product files and clinic records were untouched.
- **Next steps for Claude:** After approval, put the statement button by the Visits heading. Reproduce the reported document failures, missing follow-up actions, and payment and check-in notifications with automated tests. Keep open visits in Waiting and remove the in-chair presentation. Show all visit invoices, including the check-in invoice and later issues, with scoped ticket and invoice print actions. Verify whether the reported invoice was cancelled, credited, or refunded in the development data, and verify statement totals and presentation against §12 rule 45. Fit the prescription on one page when readable. Obtain the country and counsel decision before any sick-leave issuance work.
- **Commands it could not run:** None. Product edits and automated tests await owner approval.

### [ ] 2026-11-24 — Shared waiting room and patient activity sounds
- **Asked by the owner (verbatim):** "any action between users like chat pay enter and chage the states any any change state  make sound to notifi all users releateed to this pations like resepction  and doc(provider) ,
still the text when select show deff from label \<button type="button" role="radio" name="waiting_filter" aria-checked="true" tabindex="0" class="inline-flex items-center justify-center gap-ds-1 rounded-sm font-semibold leading-[1.35] transition duration-base ease-ds focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 px-ds-3 py-[4px] text-sm bg-primary text-on-primary">\<span class="inline-flex items-center gap-ds-1">الكل\<span class="tabular-nums text-text-secondary">2\</span>\</span>\</button>, why the wating list of doc role user not like other users make it same". Then approved the scope with "go".
- **Lane / status:** Lane 3 H1 approved. The owner requested a direct merge into master on 2026-11-24.
- **What was done:** Common waiting table and cards under existing scopes, count colour inheritance, quiet notification cues and staff-chat sidebar unread total. Patient activity notices cover committed check-in and appointment/visit states, patient payments and direct refunds.
- **Integration:** `0dbbe5b3` merged feature 072. `64e706e7` integrated 070 and kept the shared dashboard, notifications, invoice actions and clickable visit rows.
- **Remaining verification:** Record outstanding automated workspace gates separately from the focused integration results.

### [ ] 2026-11-24 — Click rows to open details across the clinic app and console
- **Asked by the owner (verbatim):** "in all list and table in system make the row clickable to open the details", then "go".
- **Lane / status:** Lane 3 H1 approved. Merged in `c7007517`.
- **What was done:** Adopted shared clickable rows across clinic and console screens that have a detail destination. Native controls remain independent.
- **Integration:** `64e706e7` retained clickable rows in the updated visit history and invoice list.

### [ ] 2026-11-24 — Finish feature 070 visit workflow refinements
- **Asked by the owner (verbatim):** "go", following the review of the 24 November clinic notes. Outstanding notes include "عايز أضيف ابشن حذف الخدمات الغير مدفوعة وليس فقط إلغائها", "اشعار المراجعة والتقرير عايزة تتظبط لانها مش شغاله", and "ومحتاجين مكان نضيف فيه ختم وامضاء محفوظة لمقدم الخدمة علي التقرير والوصفات الطبية".
- **Lane / why blocked:** Lane 3 H1/H4/H5/H6/H8, approval to start received. Sick-leave issuance still needs the country and counsel decision (MVP §29 VD4/VD8). The reported live document failure has no reproduced browser error yet. The other unfinished engineering work is listed below.
- **What was done:** documented MVP v1.68 and Phase 19 on the feature branch. Implemented waiting list context, clinical entry, patient history and scoped statement, invoice metadata/latest ticket, unpaid alerts, ordinary tooth-service duplicate protection and staff-chat feedback.
- **Where it stopped:** the implemented portions through `90700b57` were integrated in `64e706e7` at the owner's request. Targeted suites, typechecks, lint and client bundle gate passed. An earlier procedures rerun reported `Exceeded timeout of 20000 ms for a hook`; the isolated rerun passed 9/9. The 14 visit-document API tests passed without reproducing the live print incident.
- **Next steps for Claude:** finish tasks T004b, T006 and T008 from master. Review overlapping covered teeth, implement audited unbilled removal before issue, reproduce the document failure with an automated test before editing document logic, and add access-scoped immutable provider asset snapshots. Show the qualification for historical coverage when only the day is available. Retain existing invoice settlement rules. Keep sick leave behind the existing decision.
- **Commands it could not run:** the four client shards (`npx vitest run --maxWorkers=1 --shard=k/4`), and the remaining server suites for the touched modules. Focused command results are in the feature quickstart.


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
