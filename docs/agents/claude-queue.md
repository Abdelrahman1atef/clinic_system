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

## Status at a glance (updated 2026-11-28)

Nothing merges before its tests pass. Tests may run at any hour (owner, 2026-11-23: the test window is removed).

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| 070 | Visit workflow refinements | **Implemented portions integrated on master** | Waiting table, clinical entry, history/statement, invoice visibility, ordinary tooth-service uniqueness and chat alerts | Audited removal, spanning-work overlap, provider assets, sick-leave decision and full gate |
| 071 | Click rows to open details across the clinic app and console | **Integrated on master** | Shared row behavior and screen rollout merged in `c7007517` | Any remaining automated verification |
| 072 | Shared waiting room and patient activity sounds | **Integrated on master by owner request** | Shared dashboard views and activity alerts merged in `0dbbe5b3`; overlap with 070 resolved in `64e706e7` | Remaining automated gates |
| — | Printable ticket for a zero-fee follow-up | **Waiting for owner approval** | Traced the payment-only ticket lookup | Amend MVP §8 and §12 for a no-charge visit ticket |

## Open tasks (details)

### [ ] 2026-11-28 — Print a ticket for a zero-fee follow-up

- **Asked by the owner (verbatim)**

  > when i try now it to see or inspect the for follow up visit it work but it still don't create ticket to print ot show invice make the follow up same as the normal check it , it now show 3
  > 7:03 م
  > فهد عبدالله
  > P-00007
  > Mohamed Badaw
  > متابعة
  > جديد
  > مدفوع
  > متابعة 1/1
  > ينتظر منذ 5 دقائق
  >
  > استدعاء المريض
  > طباعة الإيصالات
  > تسجيل القياسات الأولية
  > لم يحضر
  > الفواتير
  > فتح ملف المريض
  >
  > الفواتير

  > INV-2026-00020
  > مدفوعة
  > فاتورة الكشف
  > طباعة التذكرة
  > طباعة الفاتورة

  > لا توجد إيصالات متاحة للطباعة لهذه الزيارة.

- **Lane and blocker** Lane 3 H1. MVP §12 rule 46 defines the 80 mm ticket as a receipt for a payment. Printing a settled zero-fee check-in requires a new printable document.
- **What was checked** The invoice is already visible. Both waiting-room print actions fetch real payment rows, so a settled zero-fee invoice produces the empty-receipts message. Read the specification and client entry points. Application code is at master 39ad8b3a.
- **Next steps** After the owner's go, implement directly without Spec Kit. Amend §8, §12 and §20 for an invoice-backed 80 mm no-charge visit ticket. Make it available from both entry points under the approved scope, retain invoice printing, and test that no payment is recorded. Automated verification only.
- **Commands pending** The workspace gate and focused ticket regressions await implementation.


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
- **Lane / why blocked:** Lane 3 H1/H4/H5/H6/H8, approval to start received. Sick-leave issuance still needs the country and counsel decision (MVP §29 VD4/VD8). Feature 074 reproduced and fixed the report API envelope failure. The other unfinished engineering work is listed below.
- **What was done:** documented MVP v1.68 and Phase 19 on the feature branch. Implemented waiting list context, clinical entry, patient history and scoped statement, invoice metadata/latest ticket, unpaid alerts, ordinary tooth-service duplicate protection and staff-chat feedback.
- **Where it stopped:** the implemented portions through `90700b57` were integrated in `64e706e7` at the owner's request. Targeted suites, typechecks, lint and client bundle gate passed. An earlier procedures rerun reported `Exceeded timeout of 20000 ms for a hook`; the isolated rerun passed 9/9. The 14 visit-document API tests passed without reproducing the live print incident.
- **Next steps for Claude:** finish tasks T004b, T006 and T008 from master. Review overlapping covered teeth, implement audited unbilled removal before issue, and add access-scoped immutable provider asset snapshots. Show the qualification for historical coverage when only the day is available. Retain existing invoice settlement rules. Keep sick leave behind the existing decision.
- **Commands it could not run:** the four client shards (`npx vitest run --maxWorkers=1 --shard=k/4`), and the remaining server suites for the touched modules. Focused command results are in the feature quickstart.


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
