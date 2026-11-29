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

The visit and waiting-room batch on `codex/visit-finding-payment-display` passed 185 focused client tests, 239 UI kit tests and 462 isolated server tests. Typechecks, lint and the client build check passed. Client shard 1 passed 890 tests, with one pre-existing skip. Shard 2 initially found an outdated waiting-drawer assertion and an async intake-test race. Both files passed all 92 tests after `47147211`. The restarted shard 2 was stopped because a second Vitest run started on the machine. Resume `npx vitest run --maxWorkers=1 --shard=2/4` through shard 4 after the other runner exits, then finish the server gate and merge.

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| 070 | Visit workflow refinements | **Implemented portions integrated on master** | Waiting table, clinical entry, history/statement, invoice visibility, ordinary tooth-service uniqueness and chat alerts | Audited removal, spanning-work overlap, provider assets, sick-leave decision and full gate |
| 071 | Click rows to open details across the clinic app and console | **Integrated on master** | Shared row behavior and screen rollout merged in `c7007517` | Any remaining automated verification |
| 072 | Shared waiting room and patient activity sounds | **Integrated on master by owner request** | Shared dashboard views and activity alerts merged in `0dbbe5b3`; overlap with 070 resolved in `64e706e7` | Remaining automated gates |
| — | Printable ticket for a zero-fee follow-up | **Waiting for owner approval** | Traced the payment-only ticket lookup | Amend MVP §8 and §12 for a no-charge visit ticket |

## Open tasks (details)

### [ ] 2026-11-29 — Manage selectable clinical content from one clinic settings page

- **Requested outcome:** Give authorized staff one place to add and edit the options clinicians and other roles select in their workflows. Include Chief complaint, Signs and symptoms, Diagnosis, Chronic conditions, Allergies, and comparable pickers such as services and sensitivity. Link the management page from Clinic Settings → Clinical content, alongside Text suggestions, Drugs, Prescription sets and Document wording.
- **Permissions:** Show and enforce add and edit actions according to the applicable permissions. Staff continue to select options in clinical workflows under their existing access.
- **Lane / status:** Lane 3 H1. Queued for planning and owner approval. Implementation has not started.
- **Planning:** Inventory the existing catalogs, suggestion sources and service settings. Confirm what the sensitivity picker refers to, which additional pickers belong on the page, and the permission for each editing action. Preserve clinical codes, existing patient and visit records, and the controls governing service and billing data. Review MVP §§7, 9, 12 and 20 before implementation.
- **Verification:** Use automated tests to check that edits show in their respective pickers, access rules are enforced, and previously recorded values remain readable. Cover English and Arabic.

### [ ] 2026-11-29 — Role-aware dashboard layout and branch/team management redesign

- **Asked by the owner (verbatim):** “new ui change in dashboard for user role resepction to same space and make the importatnt info direct visable , kepe the billing in top move the grerting and search to bottom like doc and other role and also `<div class=\"mb-ds-4\"><section class=\"rounded-md border border-border bg-surface shadow-xs p-ds-5 min-w-0\" aria-label=\"الفرع اليوم\">…</section></div>`, this task, this is onther one i want better mangment ui for branches setting and the empyee of each branch, it now very very miss and not clear record this tasks and i will make plan for him and start it later in claude queue”
- **Lane / status:** Lane 3 H1. This is a user-visible dashboard and branch/team management redesign. Owner asked to record it for later planning; implementation has not started.
- **What was inspected:** `client/src/components/dashboard/ClinicDashboard.tsx`, `client/src/pages/Dashboard.tsx`, and `client/src/pages/AdminBranchSettings.tsx`. Dashboard currently puts the greeting/search and `MyCard` above daily stats; the branch settings page is the branch/rooms/hours/holiday administration surface.
- **Requested outcome:** For reception users, fit the important dashboard information into the same compact space used by the other relevant roles; keep billing at the top; move the greeting and patient search to the bottom, following the doctor/other-role layout. Rework the *Branch today* stats card (the supplied Arabic-labelled block) so its key information is directly visible. Separately redesign branch settings and employee assignment/visibility per branch so the records and relationships are clear.
- **Next steps for Claude:** Plan the full scope before editing. Inspect reception and doctor dashboard variants, permission scopes and branch staff APIs/data. Decide and document the role-specific information hierarchy and branch-to-employee management flow, including responsive layouts and Arabic/English strings. Update the product spec first if the redesign changes defined behavior (Lane 3 H1); then implement with focused automated coverage. Do not merge until the relevant client gate is green.
- **Verification:** Not started; no code or specification changes made.

### [ ] 2026-11-28 — Always show both dentitions in the visit chart

- **Asked by the owner (verbatim):** “now not make it need to make action just show it direct always any time”
- **Lane / status:** Lane 3 H1. The owner approved with `go`. Implemented on `076-visit-mixed-dentition` from `4bf843f5`.
- **What was done:** Amended MVP §10 and showed both dentitions in the visit chart. Unrecorded positions are labelled, dimmed, and display-only. See the spec and validation in `specs/076-visit-mixed-dentition/`.
- **Verification:** The owner requested merging while the final two client shards run. Focused tests, typecheck, lint, build check, and the first two full shards passed. The final shard results remain to be recorded.

### [ ] 2026-11-28 — Select existing tags in patient search

- **Asked by the owner (verbatim excerpts):** “save this also” and “show all tags in system to select from to serch with it”. The supplied field is the `tags` filter in `client/src/pages/PatientsList.tsx`.
- **Status:** Implemented locally. The focused client run, isolated Jest tag suite and authentication matrix passed. Full gate and integration remain open.
- **What was done:** Replaced the free-text filter with a searchable multi-select. Choices come from distinct clinic-scoped patient tags and selected tags use the existing patient search semantics.
- **Automated coverage:** Verify opening the selector, choosing and clearing multiple tags, and applying them to patient search. Check that duplicate tags appear once and that options respect the existing access scope.

### [ ] 2026-11-28 — Table or cards in the waiting-room drawer

- **Asked by the owner (verbatim):** “in this element make it show also the opetion to show (table or card) and remove the open today panal action this, record this to work”. The supplied element is the top-bar waiting-room drawer.
- **Status:** Implemented locally. The focused client run passed. Full gate and integration remain open.
- **What was done:** The drawer shares the dashboard's `waiting_view` preference and table/card components. The Today board link was removed. Both views retain their waiting filters and patient actions.
- **Automated coverage:** Verify both views, preference persistence on reopening, and the absence of the *Open Today board* link. Check the table's horizontal overflow at narrow widths.

### [ ] 2026-11-28 — Debounced autosave for visit complaint and notes

- **Asked by the owner (verbatim excerpts):** “save this action untill the test gate finish” and “to save the data with dispose to reduct the server over head from many requiest , make it save the data auto and save in queue to test”. The supplied sections contain `chief_complaint`, `clinical_notes`, and `examination_notes`.
- **Lane / status:** Lane 3 H1. The owner asked to start the queued tasks. Implemented locally on `codex/visit-finding-payment-display`. The focused client run passed 185 tests across six suites after synchronizing with `origin/master`.
- **What was done:** Amended MVP §9 rule 10 and added a two-second debounce around the existing versioned save. The manual save and pending-save guards still apply.
- **Next steps for Claude:** Finish the client gate before integration. Check that the final run covers debouncing, in-flight drafts, retries and the close and follow-up flows.
- **Automated coverage:** Verify rapid edits across the three fields produce one versioned request, a second edit made during a pending save is persisted without overlap, stale and failed requests preserve the draft, and manual Save, close and follow-up do not duplicate a write. Verify read-only visits never send autosave requests.

### [ ] 2026-11-28 — Doctor access to collector identities and patient updates

- **Asked by the owner (verbatim):** “change this it is ok , and also make the defult for doctor to change the pationa details”. The owner selected “صلاحية تعديل المرضى الحالية كاملة”.
- **Lane / status:** Lane 3 H1. Implemented on `codex/visit-finding-payment-display`. Isolated visit-billing and default-role provisioning suites passed.
- **What was done:** The assigned provider can see collector identities for visit and check-in invoices. Other collection details still require Payments Read. New Doctor roles include Patients Update, and existing role configurations are preserved.
- **Next steps for Claude:** Run client and server gates before integration. Client and server typechecks and server lint passed. The default grant assertion passed.

### [ ] 2026-11-28 — Collapse the visit header on scroll

- **Asked by the owner (verbatim excerpts):** “this element in visit it take very long space but it have info coulde help we canot remove it then make it hide when scroll to save space” and “make it good ui ux behaver”. The supplied element was `data-testid="visit-header"`.
- **Lane / status:** Lane 3 H1. The owner approved the change with “go” on 2026-11-28 and requested no Spec Kit.
- **What was done:** Amended MVP §7 rule 7 and §9 rule 16 and implemented a compact patient bar with a clinical alert indicator and an in-place details toggle. Isolated scroll updates from the encounter page. Added regression coverage for collapse, reopening at the same scroll position and restoration at the top. The Services table now displays recorded collectors by name, with their employee code when available.
- **Where it stopped:** Work is on `codex/visit-finding-payment-display`, which also contains the separate diagnosis and payment display edits.
- **Next steps for Claude:** Complete the client gate and integrate the branch after verification.
- **Verification:** The focused client run passed, including `Encounter.021.test.tsx` and `VisitServicesCard.test.tsx`. The full client gate remains open.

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
