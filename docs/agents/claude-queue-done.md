# Claude queue — finished tasks

Entries moved here from [`claude-queue.md`](claude-queue.md) once finished, each with the commit that finished it (owner,
2026-11-09). Newest first from 2026-11-09 on; the older ones keep the order they had.

### [x] 2026-12-15 — Detailed optional accounting design, Egypt payroll and provider percentages

- **Project-manager handoff follow-up:** owner requested the full discussion and branch publication, then clarified that they will send the files to the project WhatsApp group themselves. `1d3dd0ac` adds the [current discussion archive](../feedback/2026-12-15-accounting-design-discussion.md) and [handoff brief](../finance/PROJECT-MANAGER-HANDOFF.ar.md). Both files' Markdown tables and repository links passed checks. The design branch was pushed and its remote commit verified with `git ls-remote`. No message was sent on WhatsApp.

- **Owner request:** prepare a detailed accounting concept linked to this project, usable as an optional add-on and ready for a future standalone product. Follow-up answers: Egypt first; calculate payroll and provider percentages automatically.
- **Delivered in `e5fbf7cb`, branch `codex/accounting-blueprint`.** [Functional blueprint](../finance/accounting-blueprint.ar.md), [technical design](../finance/accounting-technical-design.md), [worked accounting/payroll examples](../finance/accounting-examples.ar.md), an archive cross-reference and Phase 26 scope. Covers accounting policies, invoice/credit/refund/insurance/credit-application integration, expenses, treasury, payroll and provider contracts, materials/assets, statements, closing, entitlement stop/resume, rule versions, privacy and acceptance criteria.
- **Verification:** checked all three documents' local links, table widths and code fences; independently derived the 14-entry ledger, trial balance 305,500 per side, profit 30,000, assets 139,000 and cash increase 1,000; checked payroll, commission allocation, prepayments and material-cost arithmetic. `git diff --cached --check` passed. No application tests, migrations or dev services were needed for this documentation-only task.
- **Scope remaining:** the requested design is complete; accounting implementation is not started. Legal form, opening/cutover, provider contract basis and the reviewed Egyptian statutory rules remain documented inputs for implementation. No separate Lane 3 gate or Spec Kit workflow is introduced.

### [x] 2026-11-29 — Manage selectable clinical content from one clinic settings page

- **Delivered in `1b79ace7`.** Clinical content settings link to the existing permission-aware editors. Allergy and chronic-condition options supplement patient history, and visit allergy editing uses the same catalogue.
- **Verification recorded at integration.** Focused client tests, build and bundle checks, typecheck, lint, migration safety, and isolated catalogue, authentication and role-matrix suites passed.

### [x] 2026-11-28 — Always show both dentitions in the visit chart

- **Delivered in `41eb81d1`, integrated on master.** Both dentitions display when opening the visit chart. Unrecorded positions are labelled, dimmed and display-only.
- **Verification note.** Focused tests, typecheck, lint, build check and two full client shards passed at integration. Remaining full-shard results were not recorded.

### [x] 2026-11-28 — Select existing tags in patient search

- **Delivered in `167f9820`, integrated on master.** Patient search uses a clinic-scoped tag selector and existing search semantics. Focused client, isolated server tag and authentication tests passed. The full gate was not recorded.

### [x] 2026-11-28 — Table or cards in the waiting-room drawer

- **Delivered in `167f9820`, integrated on master.** The drawer shares the dashboard waiting-view preference and table/card components. The Today board link is removed. Focused client tests passed. The full gate was not recorded.

### [x] 2026-11-24 — Click rows to open details across the clinic app and console

- **Delivered in `c7007517`, with later integration in `64e706e7`.** Shared clickable rows were applied to list and table screens with detail destinations.

### [x] 2026-11-28 — Doctor access to collector identities and patient updates

- **Delivered in `167f9820`, integrated on master.** The assigned provider sees collector identities for visit and check-in invoices. Collection amounts and other payment details remain restricted to users with Payments Read. New Doctor roles receive Patients Update, while existing role configurations are preserved.
- **Verification.** Isolated visit-billing and role provisioning suites passed. Client and server typechecks, server lint, and the default-grant assertion passed before integration. The queue did not record a full client gate.

### [x] 2026-11-28 — Collapse the visit header on scroll

- **Delivered in `4bf843f5`, integrated on master.** The encounter header collapses to a compact patient bar while scrolling, with a clinical alert indicator and an in-place details toggle. Scroll updates are isolated from the encounter page.
- **Regression coverage:** collapse on scroll, reopen without changing scroll position, and restore at the top. The Services table shows collector names and employee codes when available. Focused Encounter and VisitServices tests passed.
- **Verification since integration:** the focused collapse/reopen/scroll-position regression passed (1 test). Client typecheck and lint for the affected encounter, patient-search and drawer files passed.
- **Remaining broader workflow gate:** client shard 2 currently fails five MyIncome assertions because `Filling` is rendered in both the chart and table. Broader client runs emitted jsdom `AggregateError`s and did not finish. Server billing/provisioning suites were not run because the documented disposable database on port 5434 is not running. These do not identify a failure in the header behavior.

### [x] 2026-11-28 — Printable ticket for a zero-fee follow-up

- **Delivered in `eb132b94`, integrated on master.** The issued, settled zero-fee follow-up check-in invoice can print an 80 mm visit ticket from the check-in success dialog, waiting-room receipt shortcut, and visit invoice list. The regular invoice print remains available.
- **No payment is created.** The ticket is based on the invoice and contains no payment method, receipt number, or collection reference. Printing requires Invoices Read and Payments Read and uses the invoice print audit.
- **Specification:** MVP v1.73.2 amended §§8, 12 and 20.
- **Verification:** Baseline regressions for the missing waiting-list and invoice-list tickets passed after the fix. Focused waiting-room and ticket report checks passed 37 tests. A follow-up focused run passed 55 tests across WaitingTable, PaymentDialog and TicketReport.

### [x] 2026-11-29 — Role-aware dashboard layout and branch/team management redesign

- **Lane 3 H1:** Owner approved implementation without Spec Kit. MVP v1.78, §§5, 6 and 15.
- **Delivered in `f2d46eb7`:** Reception billing stays at the top. The compact branch summary shows awaiting payment, waiting, and in-chair counts, and the greeting and search follow the waiting room. Branch Settings shows default and additional staff assignments and opens the existing permission-gated editor from the selected branch.
- **Gate:** Client typecheck, lint, and build check passed. Four Vitest shards passed 898, 1,023, 1,162 and 848 tests respectively, with one existing skip. The initial bundle is 246.1 KB gzip against 267 KB.
- **Verification detail:** Automated component tests cover dashboard order, summary expansion, branch switching and assignment saves. Rendered viewport geometry at 390 px and 1366 px was not verified.

### [x] 2026-11-28 — Use the invoice flow for free follow-ups
- **Asked by the owner (verbatim):** "show when when there is 2 type of visit one new and on follow up in new it say the fee of visit and show invisi the normal flow of pay , i want same flow for follow up even if the follow up is free make same follow not just show the visit is free becouse it is follow up" Then approved with "go don't use spec kit any more".
- **Lane** Lane 3 H1/H4. Implemented directly with the owner-approved MVP v1.73.1 amendment.
- **What was done** Scheduled and walk-in free follow-ups use the normal invoice review with a zero balance. Issuing the invoice requires no payment. The billing lock prevents a duplicate consultation if the visit completes during check-in.
- **Verification** Red-to-green regressions cover check-in and walk-in actions, the 422 response, the issue-only balance change, and the concurrent visit completion. All four client shards passed (3,918 tests and one existing skip), followed by 40 affected client tests after sync. The serial billing, appointment and visit-cycle gate passed 86 suites and 846 tests. Both workspace type checks and lint passed. The client bundle was 243.1 KB against 267 KB. The planner review approved the final fixes.
- **Closing code commits** `d31f9b89` and `60e223dc`, merged in `5a142f3d`.

### [x] 2026-11-28 — Audit fixes, Waves 2 and 3, high priority (packages A–F of `docs/audits/2026-10-25-production-readiness/16-status-2026-10-31.md`)
- **Asked by the owner (verbatim):** "i ok with all", then "this notic must be fix and finishe the is high periotity" (2026-10-31).
- **What was done:** Engineering phases 1–6 were merged, including the audit coverage follow-up in `860a0334`.
- **Verification:** The [Phase 6 automated retest](../operations/phase6-retest.md) passed. The 2026-11-24 owner rule uses automated verification for closure. The 50-user load check remains tracked under go-live D8.
- **Closing code commit:** `860a0334`.

### [x] 2026-11-27 — Visit layout, tooth findings and service progress

- **Asked by the owner (verbatim):**

  > ok the apps and then show me last update u made and then work on this notes لازم نمنع التكرار عشان انا لو حبيت اكرر التشخيص لسن اخر باختار كل الاسنان المحددة من المخطط علي نفس التشخيص او العلامة    this in visit page , محتاج بقي نصمم مكان الامراض المزمنة في مكان منفصل تحت الشكوي والاعراض والتشخيص
  > بجانب القياسات الحوية ومتخدش مكان كبير عشان المساحة  وبجوارهم برضو لو هنسجل اي نوع من انواع الحساسية
  > وتحتهم هنعمل خانة تسمي تفاصيل الزيارة وجنبها الملاحظات
  >
  > يبقي تفصيليا :
  > الشكوي الرئيسية - الاعراض والعلامات - التشخيص
  > العلامات الحيوية - الامراض المزمنة - الحساسية
  > تفاصيل الزيارة - الملاحظات
  >
  > in visit page in service subtab
  > عيزين نظبط  ليست بالترقيم
  > (العدد - اسم الخدمة -السن- مرتبط ب - الكمية -السعر - حالة الاجراء - حالة الدفع- من حصل -رقم الفاتورة المحصلة-  اجراءات)
  >
  > بالنسبة لمن حصل عيزين يظهر كود الموظف
  >
  > اما بالنسبة لحالة الاجراء عايزين ال يتحكم فيها الطبيب سواء مكتمل او لا
  > عشان تساعدنا في حالة العميل طلب ما يكملش الاجراء او الاسترداد
  > الحالة (مكتمل - جزئي - لم نبدء)

- **Lane:** 3 H1, approved by the owner on 2026-11-27.
- **What was done:** Grouped the visit's clinical fields, supported one chart finding across selected teeth, numbered the services with scoped collection columns, and added audited service execution progress for the assigned doctor. Allergy editing uses the existing patient record permissions.
- **Gate:** 3,912 client tests across four shards, one existing skip, and 84 final focused client tests. The server gate passed 325 tests across 57 suites. Both workspaces passed typecheck and lint. The client bundle was 243.0 KB gzip against a 267 KB budget. Migration safety and the planner review passed. See [verification details](../../specs/075-visit-clinical-progress/quickstart.md).
- **Merge commit:** `c0071530`.

### [x] 2026-11-26 — Clinic follow-up, visit invoices, documents and live updates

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

- **Lane:** 3, approved on 2026-11-26. Sick-leave issuance remains pending the country and counsel decision in VD4/VD8.
- **What was done:** Visit history has an on-demand statement button, the reported development invoice was verified as fully credited and refunded, open follow-up visits stay in Waiting, and the invoice list shows later issues with scoped print actions. Arrival and payment messages refresh the visible app, and visit reports and compact prescription printing were repaired.
- **Gate:** 3,909 client tests passed across the shards and retries with one existing skip. The isolated server gate passed 47. Client typecheck, lint and build passed at 243.0 KB / 267 KB. Arabic and English A5 render checks passed. See [verification details](../../specs/074-clinic-workflow-follow-up/quickstart.md).
- **Merge commit:** `b63bca9c`.

### [x] 2026-11-25 — Waiting room filters, recall and receipt printing

- **Asked by the owner (verbatim):**

  ```text
  قائمة الانتظار محتاجة تكون ٣ تصنيفات
   (في الانتظار- الزيارات المغلقة - الكل )
  ولما نفتح السيستم  يفتح علي في الانتظار
  زر الاستدعاء محتاج يرجع
  من فتح الزيارة  دي مش محتاجينها  تاريخ الحضور برضو
  لانها مكرره
  موجوده بند تاريخ ووقت الزيارة واسم الطبيب

  [4:30 pm, 25/11/2026] Man Atef: الزرار بيختفى اول ما الدكتور يفتح الزياره
  ممكن نعمل فكره ان العميل نعمله استدعاء فى اى وقت بس نضيف بردو فكره ان  مثلا المرض دخلك و طلع عشان بنج فا انت دخلت واحد تانى على ما البنج ياخد مفعول
  [4:31 pm, 25/11/2026] Brother: هو دا ال المفروض يتم فعلا
   زر الاستدعاء يفضل مكانه
  [4:34 pm, 25/11/2026] Brother: زر طباعة الايصالات لازم موجود دايما عشان نطبع منه بسهولة الفواتير  المدفوع  بسرعة بدل ما ندخل كل شوية ندور في الفواتير
  [4:35 pm, 25/11/2026] Man Atef: زر طباعة الايصالات لازم موجود دايما عشان نطبع منه بسهولة الفواتير  المدفوع  بسرعة بدل ما ندخل كل شوية ندور في الفواتير
  فين ؟المفروض يظهر فين
  [4:42 pm, 25/11/2026] Brother: مع ازرار الاجرائات
  (استدعاء- فتح الزيارة - إغلاق الزيارة- طباعة الايصالات - الفواتير- طباعة الوصفة) ولو فيه اي ازرار  اخري مفيدة

  ونخلي ظهور الازرار دي بصلاحيات
  ```

- **Lane:** 3 H1, approved on 2026-11-25.
- **What was done:** Three filters defaulting to Waiting, direct scoped visit actions and paid-invoice receipt printing, repeated calls during an open visit, and clinic-day selection in the dashboard and drawer.
- **Gate:** 3,904 client tests passed across the shards and the corrected fixture rerun, with one existing skip. The final focused client run passed 98 tests. Server waiting-room and locale coverage passed 39 tests after isolated retries, and the Today board passed 8 tests. Both workspaces passed typecheck and lint. The client build budget was 242.6 KB / 267 KB. See [verification details](../../specs/073-waiting-room-actions/quickstart.md).
- **Merge commit:** `40582dd6`.

### [x] 2026-11-24 — Client data cache with a fetching-method helper (069)

- **Asked by the owner (verbatim):** "prepare the system for full cacheing to rediuce the time , make helper to select from it what it the best method to featch the data for view if cach frist or network frist or any other cacheing methods can use"
- **Lane:** 2 (client workspace only; no server, migration, permission, money, session or security-control change; memory only, nothing in page storage).
- **What was done:** `client/src/api/cache/` (five methods, presets, `choosePolicy`, memory store keyed by clinic / person / branch / language, listed catalogue and set-up reads kept by the API client, writes make stale what they touched in every tab), `hooks/useCachedQuery.ts`, the patients list on the `list` preset. Spec, plan, tasks and gate numbers in `specs/069-client-data-cache/`.
- **Gate:** client typecheck, lint, 4 shards (3,891 passed, 1 skipped), build:check 240.4 KB / 267 KB. Not checked in a browser.
- **Merge commit:** `4246efa4` (feature commit `d04f6117`).

### [x] 2026-11-24 — Development/staging database snapshot seeder (068)

- **Asked by the owner (verbatim):**

```text
Task: a "database snapshot" seeder — export the whole local development database into a file, and load that file into\
another empty, migrated database (the Render dev stack, docs/operations/render-vercel-dev.md). Follow AGENTS.md (lanes,\
local gate, commit rules). Development/staging only.\
\
1\. Export: server/src/cli/db-snapshot.ts export --out \<file> (+ npm script db:snapshot:export).\
&#x20;  \- Connect with DATABASE_MIGRATION_URL (owner; it must see every clinic through clinic_rls_bypass).\
&#x20;  \- Every table in prisma/schema.prisma except \_prisma_migrations, as gzipped JSON lines per table (or one tar.gz:\
&#x20;    manifest.json with row counts + schema migration name, then \<table>.jsonl). Keep UUIDs, timestamps, enums,\
&#x20;    decimals exactly (numeric as strings, bytea as base64).\
&#x20;  \- Options: --skip-audit (audit_logs, platform_audit_logs), --skip-events (site_events, lead_events),\
&#x20;    \--files (copy UPLOAD_DIR objects referenced by documents into the archive).\
&#x20;  \- Refuse APP_ENV=production. Default output under a gitignored folder (server/.snapshots/); print row counts.\
\
2\. Import: db-snapshot.ts import --file \<file> [--reset] (+ npm script db:snapshot:import).\
&#x20;  \- Target must have the same latest migration as the manifest (else refuse, say which).\
&#x20;  \- Refuse a target that already has organizations unless --reset; --reset empties every table children-first\
&#x20;    (reuse shared/tenant-tables.ts deletionOrder and extend it to the platform tables). Note: audit_logs has an\
&#x20;    immutable trigger (no UPDATE/DELETE) — --reset needs TRUNCATE as the owner, or refuse with a clear message.\
&#x20;  \- Insert parents-first (reverse of deletionOrder), in batches (multi-row INSERT, \~500 rows), NO long interactive\
&#x20;    transactions: it must work from a developer PC over the internet (100 ms per query; Prisma interactive transactions\
&#x20;    time out after 5 s). Triggers stay on (users_identity_fill, the organization_id fill triggers, audit immutability)\
&#x20;    — insert identities before users so identity_id is set.\
&#x20;  \- Sealed columns (shared/secret-box.ts: channel credentials, TOTP secrets): carry them only if the target uses the\
&#x20;    same master key (development key on both); otherwise clear them and print which accounts must set up their\
&#x20;    second factor again. Never print secrets or password hashes.\
&#x20;  \- Redis: the importer must not need Redis (Render's free Key Value refuses outside connections) — no audit queue,\
&#x20;    no cache calls; at the end print "restart the API to clear caches".\
&#x20;  \- After import: compare row counts per table with the manifest (like cli/verify-restore.ts), then run the\
&#x20;    rls-check logic and print the result.\
\
3\. Fix db-roles for managed Postgres 16+: src/cli/db-roles.ts / prisma/roles.sql must grant clinic_rls_bypass to\
&#x20;  the migration owner WITH INHERIT TRUE (Render showed pg_auth_members.inherit_option = false for the owner, so\
&#x20;  pg_has_role(owner,'clinic_rls_bypass','USAGE') was false and migration data steps would not see clinic rows).\
&#x20;  Add a test.\
\
4\. Tests (tests/cli/db-snapshot.test.ts): export → import into a fresh database → identical row counts; refusal on\
&#x20;  production, on a migration mismatch, on a non-empty target without --reset; sealed fields cleared when keys differ.\
\
5\. Docs: docs/operations/render-vercel-dev.md — a "Load data" step with the two commands; say the snapshot file may\
&#x20;  hold real people's data and must never be committed unless the owner confirms it is fictional
```

- **Approval / lane:** Lane 3 H2/H3/H5/H6. Owner answered "go", then "You have full permission".
- **Done:** branch `068-db-snapshot` merged --no-ff as **`61f0e9e0`**. Owner-only tar.gz snapshots of all Prisma tables, optional document objects, exact scalar values, bounded parent-first imports without Redis, active triggers, CHECK-dependent/self links, unchanged legacy tickets/counters, sealed-field recovery and row-count/RLS verification. Immutable audit TRUNCATE protection refuses reset before writes; use a fresh target.
- **Commits:** spec `f3d9304c`; generated OpenAPI correction `4a446be0`; managed-PG16 inheritance `36711a9f`; snapshot implementation `ea6221ae`; green-gate report `ec86c5f9`. No migration, lockfile or runtime dependency change.
- **Gate:** final server source/test typecheck and lint PASS; **79 Jest files / 1,045 passed, 0 failed, 0 skipped**. CLI 15/145; roles 1/29; secret-box 1/10; RLS 8/61; tenant export/deletion 2/32; audit 1/4; architecture 51/764. Separate PG16 psql repair proved inherit_option false -> true; PG15 TypeScript and psql role bootstraps passed. Only task-owned isolated databases at 5434/5435, Redis index 7 and owned uploads were used. [Commands and per-file results](../../specs/068-db-snapshot/quickstart.md).
- **Review:** independent planner fixed/rechecked CHECK links, merged leads, legacy tickets, manifest size and export consistency; final review confirmed the report matches code and all 83 successful recorded commands, and cleared the merge. Lint exits 0 with warnings; no check or rule was weakened.
- **Gate corrections:** existing feature 067 OpenAPI documentation lacked two confirmation booleans (six generated lines, separate commit, no route/validator change); Windows sh was supplied through Git PATH for the unchanged backup-job test. Both guards reran green.
- **Not verified / handoff:** no browser check (standalone CLI) or actual Render, production or real-person copy. Files restore to the importing machine's UPLOAD_DIR; Render disk is ephemeral. Sensitive archives must never be committed unless the owner confirms all contents are fictional. Runbook includes both commands, sealed-key resets and cache restart. No remaining implementation task.

### [x] 2026-11-23 — Visual refresh, deep teal (068)
- **Reverted 2026-11-23** at the owner's request ("i want to resotor the old color dicard the new color chenges"): the merge `4ea1477f` was reverted, so the colours, kit components, side menu and sign-in screens are back to how they were before 068 (code identical to `83f9a8f3`).

- **Owner request (verbatim, in chat):** "i need skill to redign the apps it look very very ai design install skills to use it to make it ui desgin better", then "start the implementaion in worktree and then merge" and "keep the skiliton of ui the current it the bones keep it as it just chenge in desgin from out side keep the layout as it". Decisions 2026-11-23: *Deep teal* colours, *Keep Cairo*, layouts unchanged.
- **Done:** branch `068-visual-refresh` merged into `master` as `4ea1477f` (worktree `clinic_system_wt_visual`, removed after the merge). Tokens (deep-teal palette in both themes, rail tokens for the side menu, 6/8/10 px corners, floating-only shadows), kit components (stat cards, badges, chips, inputs, toasts, empty states, initials, labels), the clinic app's side menu and both sign-in screens, the console's menu. Design record: `specs/068-visual-refresh/design.md`. The Impeccable design skill was installed for Claude in `~/.claude/skills/impeccable` (its helper binary did not run; the skill's guidance was used directly).
- **Checked:** kit 33 files / 237 tests, admin 30 / 259, clinic 4 shards 411 files / 3,815 tests, landing 15 / 105, all three builds within budget; after merging 067 the appointments, dashboard and layout tests again (52 / 359). Browser: light/English and dark/Arabic at 1366 px, phone at 390 px (`quickstart.md`). The console was not opened in a browser.
- **Owner check:** open the clinic app and the console and look at the new colours; ask for any change.

### [x] 2026-11-23 — Doctor queue and second arrival (067)

- **Owner request (verbatim, in chat):** "redesign the visti time table to make it more simple for doc who need quick easy way to use for the visits ,and also need to handel this sentio the pation if come one for resption 1 and saved in system but not yet start the visit and re come in shift of other reseption 2 and signed in sytem new one for the doc will see 2 visits for same pationa fix this". Decisions 2026-11-23: *Simple list* for the doctor; *Warn only* for a second check-in. Then "remove the rule cont work in day time" and "if all good merge to master".
- **Implementation:** branch `067-doctor-queue`, merged in `9078dc0e` (MVP v1.66 §8 rules 32–33). Doctor's dashboard: tabs Waiting / In chair / Done, one main button per row (Call → Start visit → Continue → Open), *Checked in twice* mark. Check-in and walk-in answer 409 `appointment.patient_already_arrived` with the open arrivals until the desk confirms (`confirm_second_arrival`); the warning is on the walk-in dialog, Today cards, the appointment dialog and the calendar. The daytime test window was removed from AGENTS.md, the plan and the queue.
- **Verification:** server 106 files with check-ins, 3,811 of 3,819 (the 8 were deliberate repeat check-ins in three files, fixed and rerun green); client 411 files across four shards (memory-starved failures rerun alone, all green); bundle 234.9 KB. [Details](../../specs/067-doctor-queue/quickstart.md).
- **Not checked in a browser** (the owner's dev servers hold the ports on the owner's clinic data).

### [x] 2026-11-22 — البند 6 — تسوية الفواتير بعد الدفع (066)

- **طلب المالك كما ورد**
  > لازم يكون فيه الية افضل للاسترداد او المرتجع او الخصم بعد ان يتم الدفع من قبل المريض فالوضع القائم يعطي سنريوهات مختلفة عن التصور المخطط له!! عند عمل الاسترداد يتم رجوع الرصيد في حساب المريض لكن يظل دين عليه في نفس فاتورة الخدمة نفسها. - وعند عمل اشعار مرتجع من قبل الموظف لا يظهر اي شيئ للمسؤل عن موافقة الاسترداد المالي
  > فتحت زيارة لمريض (في فرع معين) عن طريق الاستقبال وحولتها علي طبيب ثاني في العيادة لكن هناك ملاحظة لا يجب ظهور اسم مقدم الخدمة عند فتح الزيارة اذا لم يكن مقدم الخدمة ليس له صلاحية العمل في ذلك الفرع حتي لا يحدث لخبطة او نعطي تنبيه للاستقبال بذلك
  > الخدمات والتصنيفات ال كنت رفعتها في برانش عن طريق الكودوكس مش اتفعلت
- **التنفيذ** دُمج الفرع `066-post-payment-settlement` في `master` عبر `0a19d947` (MVP v1.65 §12 القاعدة 49). منع الاسترداد الذي يعيد الدين إلا بتصنيف «خطأ في تسجيل الدفعة» مع سبب. تسوية من الفاتورة بإشعار دائن ثم إبقاء الرصيد أو رده إلى الدفعات الأصلية أو تطبيقه على فاتورة أخرى، في معاملة واحدة بمفتاح إعادة إرسال. يذهب الخصم فوق السقف إلى موافق آخر. يأخذ اعتماد المرتجع خيار التسوية نفسه. تقرير للمالك عن الاستردادات السابقة التي أعادت الدين.
- **التحقق** نجح 227 ملفًا للخادم (4,455 من 4,460). أُصلحت الإخفاقات الخمسة، وكلها اختبارات احتاجت تحديثًا، ثم نجح 774 من 774 في إعادة تشغيل 53 ملفًا. نجح 3,815 اختبارًا في 411 ملفًا للعميل مع التخطي القديم الواحد. الحزمة 234.4 KB من 267 KB.
- **المراجعة** راجعت هذه الجلسة الكود، ثم راجعه وكيل مستقل قراءةً فقط. لم تراجعه جلسة المخطط المنفصلة. أُصلحت سبع ملاحظات قبل الدمج، منها خطأ في ضريبة خصم النسبة. ينتظر قراران المالك في `docs/todo-later.md`. [التفاصيل](../../specs/066-post-payment-settlement/quickstart.md).
- **المتصفح** لم يُفحص، لأن خوادم التطوير لدى المالك تشغل المنافذ وتعمل على بيانات عيادته.

### [x] 2026-11-22 — البند 4 — تنفيذ ملاحظات العيادة (065)

- **طلب المالك كما ورد**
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
- **التنفيذ** دُمج الفرع `065-clinic-feedback` في `master` عبر `952a660c`. يشمل البحث، وقائمة المرتجعات، والانتظار وإعدادات المالك، وسجل المتابعة بفاتورة صفرية، ومحادثات الموظفين الخاصة.
- **التحقق** نجح 5,552 اختبارًا في 327 مجموعة للخادم. ونجح 3,811 اختبارًا في 411 ملفًا للعميل، مع تخطٍّ مشروط واحد موجود مسبقًا لعارض PDF. نجح فحص الأنواع والتدقيق في الخادم والعميل، وبلغت حزمة العميل الأولية 234.2 KB ضمن حد 267 KB.
- **المتصفح** نجحت الجولة على 1366 و390 بكسل بالعربية والإنجليزية قبل الدمج. راجع المخطط الاختبارات والكود. [التفاصيل](../../specs/065-clinic-feedback/quickstart.md).

### [x] 2026-11-21 — Queue 8 — Branch price-list inheritance and copy

- **Owner request:** "run browser walk as last step and then merge to master" for queue 7 and 8. The owner had asked to discard the uploaded list and check the flow.
- **Implementation:** `d1d73e7f`, `a4452c73`, `5e37d10d`; combined in `3851e66b`. A new branch starts with the oldest available price list. Services Write can fill an existing empty branch. Concurrent copies insert each name once. A failed initial copy rolls back the branch and its main-branch change.
- **Server gate:** 38 price-list, branch, branch-settings, multibranch entitlement and limit-guard tests passed. The final five price-list and four OpenAPI tests passed. The 2,070 RBAC, 74 audit and 428 authentication matrix tests passed, as did tenant scope, layering, routing, envelope, transaction and security guards.
- **Browser:** at 1366 px, creating a branch copied its service and category without its source code. The Services action filled an old empty branch and hid the copy control afterwards.
- **Follow-up design:** propagating future service edits between branches remains open.

### [x] 2026-11-21 — Queue 7 — Provider branch access

- **Owner request:** "run browser walk as last step and then merge to master" for queue 7 and 8.
- **Implementation:** `3420089f`, combined in `9960d50d`. Booking, walk-in and visit reassignment require the provider to work in the branch. The calendar and walk-in pickers follow the active branch.
- **Server gate:** 17 branch, 132 appointment and 154 encounter tests passed. The additional scoped walk-in and reassignment tests passed during branch review. Server and client lint and typechecks passed.
- **Client gate for both entries:** 3,800 tests passed in 410 files across all four shards, with the existing conditional Cairo PDF renderer skip. The bundle was 234.9 KB against 267 KB. `33cd997b` made the encounter suggestions test wait for the same fetched button before asserting the insert and save.
- **Browser:** at 1366 px, the booking picker showed the provider assigned to North and omitted the Main-only provider. At 390 px, the walk-in dialog fit the viewport and checked the patient in at North with the assigned provider.

### [x] 2026-11-10 — Audit leftovers (coverage check of the 2026-10-25 audit)
- **Asked by the owner (verbatim):** "now i want to check if all notes from last audmit is covared", after "ok finish all" (2026-11-09).
- **Lane / why:** Lanes 1-2 unless marked; the planner checked the four P2 items and four P3 items in the code (2026-11-10).
- **What was done:** two read-only checks of every finding against master `0b88ac17`: P0-P2 63 fixed, 12 owner, 4 partial, 0 open;
  P3 74 fixed, 9 partial, 5 open, 1 owner, 1 parked, 2 N/A. The status file's 2026-10-31 sections are stale; its first table overrides them.
- **Security/ops/docs lane (6b):**
  - SEC-08 (P2): the `api` service gets its own environment without `DATABASE_MIGRATION_URL`, `DB_APP_PASSWORD`, `DB_BYPASS_PASSWORD` (only `migrate` needs them); `compose.yaml`, `deployment.md:133`.
  - AUDT-01 (P2): audit durability - an alert on "Audit entry lost" (Grafana rule), failed queue jobs reconciled instead of dropped after 3 attempts, and a runbook note.
  - OPS-03 (P1) and MSG-09 (P2), docs: `deployment.md` §5 requires bucket versioning; go-live rows for the S3 document bucket versioning, approved WhatsApp template names, SMS sender IDs (incl. promotional) and SPF/DKIM/DMARC.
  - C2-06: platform `login` counts the attempt before bcrypt; platform `changePassword` counts failures.
  - C2-09: refresh, logout and switch require the request's own origin; a host check on `logout {all}`; no CORS credentials for custom-domain origins.
  - C1-17: bind the tenant-export download token to the session that minted it.
  - C2-11 (planner decision 2026-11-10, amend spec §6 r22): the second factor is required by privileged grants (`users:write`, `roles:write` and the owner-only pairs), not by role slug.
  - C2-16 (planner decision): the code follows spec r31, so only the platform owner resets a shared factor (drop `staff:factor_reset` from platform_support); fix the `auth.routes.ts:53` comment.
  - T2-7 (planner decision): keep reading an unsigned callback only to describe the refusal, size-limited; record it in the spec B5 note.
  - C7-23 resource limits, `read_only` and `cap_drop` on web and backup, api restarted when unhealthy; C7-24 mount only the master-key file into api; C7-26 a boot warning and an alert when production has no `SMTP_HOST`; C7-29 landing tests in `ci.yml`; C7-31 `backup-restore.md` says Redis is not backed up; C7-28 the five wrong doc lines; `status-report.md` 055/060 "NOT merged" lines and `specs/055-dev-clock/tasks.md` ticks; small: C1-11 export builder org check, C2-07 forgot-password timing.
- **Billing/clinical lane (69):**
  - C6-11 **merged 2026-11-10** (acbd0fc5): `marketing_sender` on the clinic's own SMS setting, passed in `channel.driver.ts` (the owner registers the ID).
  - C5-17 follow-up **merged 2026-11-10** (f7cf497c): reverse and re-record is the documented remedy (billing runbook, Help topic `insurer_payments`, regression test).
- **Waiting on the owner:** C4-15 (do photos uploaded through *Documents* need the dermatology photo consent? Recommended: no, consent stays on lesion photos); C6-16 SMS and e-mail providers; BKP-03 / L-7 landing wording after the S-4 document-encryption decision; the owner items of BKP-02, LEG-01, REL-01, OPS-01/02/04, CLN-07, FIN-15, MSG-05 and OPS-09 (go-live checklist).

- **Finished 2026-11-10 (security/ops/docs lane, 6b):** every engineering item merged after its own tests, each ID ticked in `16-status-2026-10-31.md`: SEC-08, AUDT-01 (reconcile gives up after five rounds), C2-06 (atomic lock step, the code step counted too), C2-09 (host-only comparison; the dev proxy keeps the browser's Host), C1-17, C2-11, C2-16 (OpenAPI regenerated), C1-11 + C2-07, C7-29, C7 hardening (proven on the e2e stack: web `ReadonlyRootfs`, limits, key file only), and the docs fixes; the billing lane's C6-11 and C5-17 are above. The billing lane's review found real defects before merge (an uncompilable test, a racing lock, a scheme comparison); each was fixed with a test that fails without it. Still the owner's: the items under *Waiting on the owner*, and telling custom roles with `users:write` / `roles:write` to set up a second factor (C2-11).

### [x] 2026-10-31 — Full check of master after the 054–061 merges

- **Asked by the owner (verbatim):** "i ok with all" (the planner's list of 2026-10-31: 058, the early check-in test, a full check of master, then the audit's Wave 2 remainder).
- **Finished 2026-11-10:** the full check ran as the Phase 6 automated retest. 6b: static checks and builds, client 4 shards (3,798 tests), admin 259, kit 237, landing 105, 344 server steps (at least 7,679 tests), `rls-check`, `identity-check`, migration safety, the full e2e 22 of 22 on master `21b29a22`, and the backup rehearsal passed; the billing lane ran the money and clinical server folders (1,604 tests, 0 failing). Totals and every fix commit are in the 16-status row *Phase 6 automated retest* (`fbd3ad5a`); the earlier server and client check was 2026-11-05 (1,690 of 1,691, the one failure fixed in `ac73f3f1`). What remains is not part of this task: the owner's browser walk, 12 to 15 November (`docs/operations/phase6-retest.md`).

### [x] 2026-10-31 — Implement feature 062 export quality

- **Finished 2026-11-09:** every tranche of spec Amendment A6 merged (tranches 1-7, FR-030, FR-031, FR-045); the layer A harness has no known gaps (1069 expected, 0 unexpected). Layer B (`e2e/exports-ui.spec.ts`, 7 checks) passed 7/7 on the built e2e stack (clinic-system-6b); two locator guesses fixed in the spec (branch `062-exports-ui-spec-fixes`).

### [x] 2026-11-05 — Prepare the bilingual dental service and category catalogue

- **Asked by the owner (verbatim):**

  > بنائا علي هذا التقرير هل تستطيع تعديل و اضافة هذه التصنيفات والخدمات في قوائمة المشروع مع الالتزام بعدم التكرار وربط التصنيفات بخدمات طب الاسنان حتي يكون جاهز للطبيب بدون اضافتها بواسطة كل عميل يدوي ؟

- **Source material:** the 13-category table in the owner’s message, the pasted 85-row `DENT-1`–`DENT-85` report with approximate SAR ranges, and screenshots `Screenshot 2026-11-05 141542.png` and `Screenshot 2026-11-05 145920.png`. The report has additional pediatric and cosmetic entries and a few different category assignments. The screenshots show an existing `Preventive` category and uncategorized services. Use the original attachments in the owner’s chat to reconcile the catalogues.
- **Owner approval (2026-11-05):** “i take confirm from the project manger make it this time and he will review it after finish make pull request to master for reivew and merge”. Pricing decision (verbatim) “أسعار افتراضية من التقرير قابلة للتعديل”. Work on `ali/dental-service-catalogue` and open a PR to `master` after the implementation and gate, for the project manager to review and merge.
- **Lane / why blocked:** Lane 3 H1 for automatic dental-specific catalogue setup and H5 for assigning categories to existing service rows, approved above. AGENTS.md §2 requires overlapping branches to finish first. `git fetch origin`, `git branch -r --no-merged origin/master`, path-limited `git diff --stat`, and `git cherry` confirmed independent, unmerged changes in `docs/mvp-specification-v1.md` on `bugfix/063-hardening`, `bugfix/audit-c4-18-recorded-by`, `bugfix/audit-c4-20-pseudonymised`, `bugfix/audit-cln11-patient-record`, `bugfix/audit-fin07-vat-defaults`, `bugfix/audit-fin11-recovery-period`, and `bugfix/audit-fin15-issued-never-void`. The spec amendment must precede application changes. The 063 hardening and C4-18 branches also touch `server/prisma/schema.prisma`. `bugfix/audit-g12-dates` touches the branch service and repository, and `bugfix/audit-fin07-vat-defaults` touches tenant provisioning.
- **What was done:** reviewed MVP §§12 and 27.1 DM3, the screenshots and report, `server/src/modules/service/service.seed.ts`, `service.service.ts`, and `server/src/shared/specialty-seeders.ts`. The existing branch seed has 23 entries and inserts only by exact English name. Service categories are organization-wide, services are branch-specific, and service codes are unique per organization. Alias matching is needed for items such as `Periapical X-ray` / `Periapical Radiograph`, `Fissure sealant` / `Pit and Fissure Sealant`, and `Tooth extraction (simple)` / `Simple Extraction`.
- **Where it stopped:** `ali/dental-service-catalogue` at `deca38b9` before this queue update, based on `origin/master` at `f591c523`. Spec Kit and the relevant code paths were reviewed. The conflict check succeeded and identified the overlapping open work above. Application code, schema and data untouched. The first `git fetch origin` in the earlier review failed with `error: cannot open '.git/FETCH_HEAD': Permission denied`; later authorized fetches succeeded.
- **Next steps for Claude:** once the overlapping work is resolved, update the review branch from `origin/master`, amend MVP §12, and use the next free feature number (064 is reserved on a remote branch). Specify installation for new and existing dental clinics using the specialty seeder path in §27 and handle new branches. Reconcile the two inputs before coding. Reuse existing categories and services when the match is unambiguous, add missing entries once per relevant organization or branch, and fill only empty category links for matching existing services. Preserve existing service IDs, prices, statuses, and clinic-selected category links. Use editable defaults derived from the report where it supplies a SAR price. Document the chosen range-to-price rule and treatment of unpriced services and non-SAR clinics. Keep ambiguous matches for review. Resolve `DENT-*` code usage against organization-wide uniqueness, and consider stable internal keys so a rename does not recreate a starter row. Test old and new clinics, multiple branches, repeated and concurrent runs, bilingual matching, and non-dental isolation. Complete the Spec Kit flow and local gate, then open the requested PR.
- **Commands it could not run:** application work did not start, so server `npm run typecheck`, `npm run lint`, and `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit` for affected suites are pending. Browser checks and the implementation PR are pending. The owner’s Cairo test window applies to all heavy verification.
- **Discarded 2026-11-09 by the owner (verbatim):** "discard this act as ali didn't make this assets". The 85-row list and the two
  screenshots were never made, so nothing is built. A new catalogue task starts only from material the owner supplies.

### [x] 2026-11-05 — Clinic tester's notes from WhatsApp (FDH General, 17 messages, 12:17–15:51)
- **Asked by the owner (verbatim):** "i want to collect all note from broser to fix from community FDH General the notes of today", then, after seeing the list with a recommendation on each, "scaudale this to fix". Taken as the owner's go on the recommendations below; the spec amendments still come to the planner before code.
- **Lane / why blocked:** bugs Lane 1–2. Items 1–5 Lane 3 (H1; item 1 also H4). Build in the order below. Names and the tester's photos stay out of the repo.
- **What was done:** read every message and photo, and traced the causes in code. None of the bugs is reproduced yet, so each fix starts from a failing test.
- **Where it stopped:** nothing committed for these notes except this entry. The three bugs are with the security/ops/UI lane.
- **Bugs (security/ops/UI lane, done: 5880bb51, c4252c4d, f438ea17):**
  - Tag filter misses on case (`Vip` vs `VIP`): `patient.repository.ts` `hasSome` is exact.
  - "Unsaved notes" prompt after a save: `Encounter.tsx` `notesDirty`; the server trims and the client never resets `notes`.
  - The current visit's row in *Visits* stays stale: `PatientVisitHistory.tsx` fetches on `patientId` only.
- **Next steps for Claude, billing/money/clinical lane, after its eight branches merge:**
  1. **[Done in 07a0e9d0] Paid services locked (first, before the Phase 6 retest).** Today cancelling a billed service only warns (`billing.credit_note_suggested`, `invoice.hooks.ts`) and nothing stops an edit. Recommended: from the moment the invoice is issued, refuse changes to its service, teeth, quantity and price, and refuse a cancel, until a credit note covers the line. Reception or the doctor requests the return; a holder of the permission approves it, in full or in part, so income and cash custody stay right. Unpaid or cancelled services can be removed from the visit, as a soft delete with the audit kept. Reuse credit notes; the requested step is the only new state. Amends §12 and §21 Billing.
  2. **[Done in b19380bf] 064 compact diagnosis, with the required-entries rule (a separate setting, `services_need_record`, since `services_need_diagnosis` is on in every clinic).** No service until complaint, signs and symptoms, and diagnosis are entered. Extend the `services_need_diagnosis` setting, per clinic, off by default.
  3. **[Done in e649c91f] Patient account statement.** Extend `StatementReport`: numbered tables per provider, by date and time, linked to the visit, with a button on the visit too.
  4. **[Done in c5fd36f6] Small printed ticket after the fee.** Logo, licences, VAT number, ticket and room numbers, doctor, patient, date and time of collection, invoice number, payment details by type (cash, insurance, discount, company discount), QR. The clinic's choice of fields is a second step.
  4a. **[Done in 05849340] Cash count (owner's go 2026-11-05, "yes schedule the cash count after the ticket"; the requirement is the 2026-10-24 clarification in the Done entry on the waiting-room table).** Each payment already names who collected it, and My collections and the slip exist. Not built: comparing counted cash with expected cash. Lane 3 H1 and H4, so the spec amendment comes to the planner before code. It must settle: the period or shift being counted, the opening balance, cash received and cash refunded (card and transfer are never custody), handovers, who records the count and who reviews it, and how a shortage or surplus is recorded and closed. Attribution is the collecting user, kept apart from whoever checked the patient in.
  - **Owner decisions 2026-11-06 (verbatim: "all recommended"), cash count:** the Owner and the Accountant count; the Owner may close any difference and an Admin others, never one they counted or one against themselves; closing records a decision and a required note, with no money moved and no balance owed by staff; each count covers the period since that person's last count, the first being a baseline. Sick leave: not offered for Saudi clinics, pointing to the official Sehhaty service; elsewhere only if a lawyer agrees, so it is not built until then.
  5. **[Done in 3e4e69af, without the sick leave] Visit documents.** Sick leave, review notice, medical report, and a detailed doctor's report with procedures and attachments. Extend `VisitReport`. Counsel reviews the sick-leave wording before go-live.
  6. Then the dental catalogue (waits for its report and screenshots in the repo), then 062 export quality so it covers these new documents.
- **Security/ops/UI lane, done:** summary and notes beside each visit 6daaada3, clearer alerts 9d08bf17.
- **Waiting on the tester:** "Add item" on an invoice seen under a doctor's name. A default Doctor has no `invoices:create`, so the owner asks which role that account has. No change until then.
- **Commands it could not run:** none; this entry is docs only. All verification follows the owner's test window.

## Entry template

```markdown
- **Closed 2026-11-09:** everything is built and merged (commits above). The *Add item* question is answered: the account had
  the Doctor role. The default Doctor role has no Invoices Create, so the button cannot show with it (`client/src/pages/Invoice.tsx`
  shows *Add item* only on a draft with `invoices:create`; `server/src/config/permissions.ts` gives Doctor none). An Owner or Admin can
  tick it on the system Doctor role (`role.service` setPermissions), so that clinic's Doctor role has Invoices Create. No code change:
  the clinic unticks *Invoices — Create* on the Doctor role (Administration, Roles) if doctors should not add invoice lines. The owner
  turns on *No service before the consultation is recorded* in that clinic (Administration, Organisation). Screens walked in Phase 6.

### [x] 2026-10-30 — Specs 056 treatment sessions, 057 pricing agreement, 058 additional cost approval — APPROVED, implement in order — done: 056 be6bf790, 057 6088698d, 058 a8e94685
- **Progress 2026-11-01:** 056 merged in be6bf790, 057 merged in 6088698d. **058 is still open** (phase 2 of the finish plan,
  after package A). Tick this entry when 058 merges.
- **Asked by the owner (verbatim):** "All recommended — with one clarification on #8" + the decisions table #1–#12 (quoted in
  each spec) and «لن أبدأ كتابة الأكواد أو تغيير النظام قبل اكتمال المواصفات ومراجعتها».
- **Lane / why blocked:** Lane 3 (H1, H4, H6) — **approved by the owner 2026-10-30: "all three specs approved"** (each spec's
  "Decided by the planner" list included). Not blocked; merge each after its green gate and the planner's check (owner rule 2026-10-31: merge as soon as the feature is done and its gate is green, after the planner checks the report).
- **What was done:** `specs/056-treatment-sessions/spec.md`, `specs/057-pricing-agreement/spec.md`,
  `specs/058-additional-cost-approval/spec.md`, each on its own pushed branch; source document
  `docs/feedback/2026-10-30-treatment-sessions-followup-billing.md`.
- **Where it stopped:** specs only.
- **Next steps for Claude:** on each branch: `/speckit-plan` →
  `/speckit-tasks` → `/speckit-analyze` → implement in the order 054 → 056 → 057 → 058 (each depends on the one before), gate,
  report, wait for "merge".
- **Commands it could not run:** none.

### [x] 2026-10-31 — `appointments/early-check-in` fails in the clinic's last hour (time-of-day dependent test) — done in 12913b93
- **Asked by the owner (verbatim):** none — found by session `clinic-system-98` in the 054 gate.
- **Lane / why blocked:** Lane 1 (test only); not in 054's scope, the cause is on master (046 `todaysSlot`).
- **What was done:** "confirmed, moves the appointment to today…" books 45 minutes and expects `duration` 45; run in the
  clinic's last hour `todaysSlot` shortens the slot to the end of the day (got 17).
- **Where it stopped:** nothing committed.
- **Next steps for Claude:** pin the clock in that test (a fixed morning time, as other appointment tests do) or assert the
  clipped duration; keep `todaysSlot` unchanged unless the spec says the slot must not be clipped.
- **Commands it could not run:** none.

### [x] 2026-10-31 — Tooth chart: no inner scroll and follows the theme; 12/24-hour switch only in the user menu — done, fix a5a55242
- **Asked by the owner (verbatim):** "make this element in this place or any other places to be not scrollable and also confort
  with the system them" (the pasted element: `DentalChartSection` `data-testid="chart-touch"` around `ToothChart`
  `data-testid="tooth-chart-island"`), and "move the control of time system to setting any one control on his setting" (the
  pasted element: the `time_format` radiogroup, `TimeFormatToggle` in `TopHeader`).
- **Lane / why blocked:** Lane 2 with the owner's decision (it reverses 030's light island for the tooth chart, MVP §3 T4; amend
  the spec text in the same branch). Not blocked.
- **What was done:** read only. `ToothChart.tsx` wraps both renderers in `LIGHT_ISLAND`; `DentalChartSection.tsx` puts the chart in
  `overflow-auto` (needed only while pinch-zoomed, 021 US8); `TimeFormatToggle` is in `TopHeader` (`hidden lg:block`) and also in
  `UserMenu`.
- **Where it stopped:** nothing committed.
- **Next steps for Claude:** assigned to `clinic-system-6f`, branch `bugfix/chart-theme-and-header` from master.
  (1) No inner scrollbar on the tooth chart at normal zoom in any place it shows (patient Chart tab, visit chart, tooth pickers in
  dialogs); scrolling only while pinch-zoomed. (2) The chart follows the light/dark theme: drop the island from `ToothChart`, check
  every chart colour (simple and Advanced renderers, legend, selection, planned layer) is readable in dark, prints stay light,
  update `client/src/test/light-islands.test.tsx` and MVP §3 T4. (3) Remove `TimeFormatToggle` from `TopHeader`; it stays in the
  user menu (already saved per user). Browser check in both themes and both languages, gate, merge (owner instruction 2026-10-31).
- **Commands it could not run:** none yet.

### [x] 2026-11-02 — Compact diagnosis workspace with patient avatar and coverage details — done in b19380bf

- **Progress 2026-11-03 (supersedes the original blockers/next steps below):** owner answered, verbatim,
  «اتفاق خصم للشركة». Company subscription means an existing `discount` coverage, not a new payer or fourth file type.
  No additional financial decision is pending. Show the recorded discount and percentage; the existing model has no
  company-agreement identifier, so do not label every discount as a company agreement or fabricate a company name.
  The original overlapping `bugfix/audit-c2-clinical` is merged. Prepared feature branch `064-compact-diagnosis` from
  `origin/master` `29b1a413`, pushed commit `58f84d60`: spec, plan with Constitution Check, research, data model,
  UI contract, tasks, quickstart, and four preliminary regression cases in `Encounter.051.test.tsx`. No application code
  changed. `git diff --check` passed; runtime tests have **not** run and no red/green is claimed. Do not merge the feature.
- **Current lane / stop:** the presentation amendment to MVP §9 rule 16 remains a Lane 3 item; the owner supplied the
  requested meaning and the scope contains no billing behavior change. Resolve the remaining §2 overlaps before
  applying the amendment or editing shared docs/locales: unmerged `063-clinic-einvoicing` edits MVP, `phases.md`,
  `CLAUDE.md`, status report and both locales; `bugfix/audit-f2-e2e` edits both locales. At 09:10 UTC (11:10 Cairo)
  on 2026-11-03, AGENTS.md §3's test window was closed. No Vitest, typecheck, build, browser walk or dev server was
  started. It opens at 18:00 Cairo / 19:00 Riyadh. Application implementation waits for the required observed red run.
- **Current next steps:** use `specs/064-compact-diagnosis/tasks.md` and `quickstart.md` on the pushed feature branch.
  Recheck conflicts, apply the proposed MVP presentation amendment and unchecked roadmap/index entry once the overlaps
  are resolved, then run `cd client; npx vitest run src/test/pages/Encounter.051.test.tsx --maxWorkers=1 -t '064 compact diagnosis'`
  when permitted and record actual failures. Keep existing 051 expectations until the presentation amendment, then
  update the superseded layout expectations without removing functional assertions. Add remaining photo/coverage/
  permission/draft cases, observe red, implement, run the full client gate and browser scenarios, complete docs and
  planner review, then merge. Current gate not run: client typecheck/lint, four Vitest shards and build:check;
  browser not checked. No production, secrets, or money command required. No further permission question was sent.

- **Asked by the owner (verbatim):**

  > اريد اجراء بعض التعديلات علي صفحة التشخيص في الزيارة
  > لابراز العرض افضل مع عدم تكرار المعلومات الغير ضرورية
  > بحيث نبدء من فوق بظهور كرت بيانات المريض  وابراز صورة ايقونية بجنس المريض لسهولة التعرف البصري اذا لم نضف صورة للمريض في ملف المريض  ,
  > وبجانبه كرت فيه نوع الزيارة (نقدي او نقدي مع خصم او تامين او اشتراك شركات) وبيانات الزيارة وزر لابراز بيانات بوليسة التامين اذا كان المريض مؤمن عليه وله تغطية تامينية
  > وبعدها ابراز القياسات الحوية تحت كروت البيانات السابقة لكن بشكل اصغر وواضح
  > القسم التالي ايظهر فيها الشكوي الرئيسية للمريض وبجانبها الاعراض والعلامات  والتشخيص
  > لاختصار العرض
  > وتحتهم الملاحظات وتفاصيل الزيارة

- **Lane / why blocked:** Lane 3 H1 for the requested company-subscription type: `FileType` currently permits only
  `cash`, `discount`, `insurance` (MVP §7 rule 13). No company-subscription meaning, stored value, or billing rule was
  found; do not invent one or reinterpret an insurance company as a subscription. Changing the visit card's spec-defined
  `file type = visit category` wording also needs a §9 rule 16 clarification. AGENTS.md §0 requires the owner's "go"
  before a spec amendment. Independently, §2's conflict check found the unmerged `origin/bugfix/audit-c2-clinical`
  changing `client/src/pages/Encounter.tsx`, `client/src/components/patients/PatientStrip.tsx`, both translation files,
  and the patient/encounter API types. Wait for that branch or finish it through its existing owner before editing
  those files; do not merge its unfinished clinical/security work into this task.
- **What was done:** inspected the supplied screenshot and MVP §§7, 9, 12; constitution; rules; `Encounter.tsx`,
  `PatientStrip`, `ImageAvatar`, `EncounterIntakeCard`, `IntakeValues`, findings cards, existing page tests and
  `api/coverage.ts`. Fetched origin and checked every unmerged remote branch's diff. No application code or tests changed.
  `EncounterPatient` has gender but no photo URL; `ImageAvatar` already supports the gender-based figure. The visit card
  currently mislabels the consultation/follow-up category as file type. Patient/photo and coverage reads must retain
  Patients Read, with no permission widening. A failed coverage read must never silently display Cash.
- **Concrete layout proposal (pending approval):**
  1. Top row: patient card with photo (existing male/female figure fallback; initials for other/unknown), linked name,
     file number, age, gender and phone; adjacent visit card with date, provider, appointment, consultation/follow-up
     category separately from the recorded coverage type, and the existing visit actions. Consolidate the duplicate
     identity/appointment/intake strip while preserving clinical alerts, running medication courses and read-only notice.
  2. Insurance only: one button opens a kit Modal showing recorded insurer, class, policy name/number, member number,
     expiry/status and copay values. Preserve expired-coverage warnings and distinguish recorded coverage from an
     invoice explicitly sent as cash; do not change billing calculations or infer a financing type from a discount amount.
  3. Compact vitals directly below the two cards: recorded values and units, BMI and the existing record/edit action;
     retain notes and recorder information through accessible details. Keep one intake loader/editor and preserve drafts.
  4. Next row on wide screens: Chief complaint, Signs and symptoms, Diagnosis in three columns; Notes below, with
     clinical/examination fields side by side when space permits. Single-column reading order on mobile, no lost actions,
     no duplicate values, and no hidden clinical warnings. Retain the section bar and existing visit-detail actions.
  5. Arabic/English, RTL/LTR, both themes; verify at 390 px and 1366 px using existing kit components and tokens.
- **Where it stopped:** documentation branch `codex/diagnosis-layout-review`, based on `origin/master` `e1391363`;
  only this queue entry changed. Initial sandboxed `git fetch origin` failed with `error: cannot open '.git/FETCH_HEAD':
  Permission denied`; elevated retry succeeded. This is not an outstanding network/sandbox blocker.
- **Next steps for Claude:** obtain the owner's "go" and clarify whether company subscription means an existing discount
  agreement or a new corporate payer/contract (no billing design approved). Resolve the overlapping clinical branch,
  then re-size the complete task, amend the spec if approved, and create the next free numbered feature with spec,
  Constitution Check, plan and tasks. Update page/layout tests first and observe red; cover real photo and all avatar
  fallbacks, each approved coverage state, missing permissions, failed coverage reads, policy modal, clinical warnings,
  drafts surviving panel/language changes, and the new card order. Implement, run the client gate, update feature docs,
  and merge only after the required gate and Lane 3 planner check. Any newly required server change needs its own scope
  and the appropriate server gate.
- **Commands it could not run:** implementation not started, so red/green and client gate not run:
  `npm run typecheck --workspace client`, `npm run lint --workspace client`,
  `npx vitest run --maxWorkers=1 --shard=k/4` from `client/` for k=1..4, and
  `npm run build:check --workspace client`. Browser layout not checked. No production, money, or secret command required.

### [x] 2026-10-30 — Farida's three visits → built as feature 054 (follow-up policy) — done in f088e4e0
- **Done:** built as 054 and merged 2026-11-01 (054 merge f088e4e0; 056 be6bf790; 057 6088698d), on test evidence (057 server batch 154 files / 1827 tests green on d1937588, client shards green) under the owner rule "merge when green"; the fresh browser walk runs on merged master.
- **Asked by the owner (verbatim):** "فتحت كشف لفريدة ٣ مرات ٢٤-١٠ ٢٧-١٠ ٢٩-١٠ بدون ما السيستم يرفض" — the tester's scenario and
  the owner's decisions D1–D4 of 2026-10-30 are quoted in `specs/054-follow-up-policy/spec.md`.
- **Lane / why blocked:** none now — Lane 3 with the owner's go; handed to an implementer session (owner, 2026-10-30: "use
  other session for implementation to save quota").
- **Where it stopped:** branch `054-follow-up-policy` (spec, plan, tasks — no code).
- **Next steps for Claude:** see the 054 entry below. Tick this entry with 054's merge commit.

### [x] 2026-10-30 — Implement feature 054 follow-up policy (MVP v1.54) — done in f088e4e0
- **Done:** implemented by clinic-system-98 (head abf9002c), merged 2026-11-01 by the planner session after the green gate.
- **Assigned (2026-10-30):** session `clinic-system-98`; then 056 → 057 → 058.
- **Asked by the owner (verbatim):** see `specs/054-follow-up-policy/spec.md` *Owner decisions*.
- **Lane / why blocked:** Lane 3 with the owner's go; handed to the implementer session.
- **What was done:** spec, plan and tasks on branch `054-follow-up-policy`.
- **Where it stopped:** no code.
- **Next steps for Claude:** follow `specs/054-follow-up-policy/tasks.md` T001–T024 (merge `bugfix/clinic-feedback-2026-10-30`
  first or stack on it — v1.54 follows v1.53). Decided 2026-10-30: new clinics keep 14 days / 1 follow-up; treatment sessions
  never use a follow-up (D5); policy snapshot + single use (D6) — source `docs/feedback/2026-10-30-treatment-sessions-followup-billing.md`.
- **Commands it could not run:** none yet.

### [x] 2026-10-30 — Several teeth for one service — waiting for the scenario — done in 015/051 (already built)
- **Done:** the owner confirmed on 2026-10-31 that it is already implemented ("several teeth for one sevice this implemented already"); what is left is the chart polish entry of 2026-10-31.
- **Asked by the owner (verbatim):** "عند اختيار خدمة يجب السماح بتحديد اكثر من سن وليس فقط سن واحد" — then: "Wait for the scenario"
- **Lane / why blocked:** on hold by the owner until the tester says which screen.
- **What was done:** read only. A new visit service (`ProcedureDialog` `ToothNumbersInput`, *Pick on chart* multiple) and a
  planned procedure already take several teeth (one row per tooth, §21 Encounter 10); editing a service and a manual invoice
  line (`InvoiceLineDialog`) take one. The tester's build may predate 2026-10-23.
- **Where it stopped:** nothing committed.
- **Next steps for Claude:** the screen named by the tester → extend that dialog (Lane 1 or 2).
- **Commands it could not run:** none.

### [x] 2026-10-30 — Implement feature 059: a doctor reopens their own finished visit — done in cec05d71
- **Done:** built and gated by clinic-system-6f (head 3e0bccec); merged on the owner's "merge 059" (2026-10-31).
- **Asked by the owner (verbatim):** "is in plam if the visit finished the doc can reopen to change or update or add tretmint
  or sevice" — decision: "Always".
- **Lane / why blocked:** Lane 3 with the owner's go; not blocked. Merge only on "merge".
- **Assigned (2026-10-30):** session `clinic-system-6f`, after 055 and before the 056–058 plans (managed by `clinic-system-64`).
- **What was done:** spec on branch `059-doctor-reopen-visits` (`specs/059-doctor-reopen-visits/spec.md`).
- **Next steps for Claude:** plan + tasks, tests first, build, gate, report.
- **Commands it could not run:** none.

### [x] 2026-10-30 — Implement feature 060: desk bill alerts (home card, pop-up with sound, bell, badge) — done in d60888d9
- **Done:** built and gated by clinic-system-6f (head 760db85a); merged on the owner's "merge 060" (2026-10-31).
- **Asked by the owner (verbatim):** "i want to make resiptionest know there is bill of pations it show in tab of bills make it
  show in home or pop up to make it more visible and notification" — decisions in `specs/060-desk-bill-alerts/spec.md`.
- **Lane / why blocked:** Lane 3 with the owner's go; not blocked. Merge only on "merge".
- **Assigned (2026-10-30):** session `clinic-system-6f`, after 059 (then the 056–058 plans; if `clinic-system-98` reaches 056
  first it writes that plan itself).
- **What was done:** spec on branch `060-desk-bill-alerts`.
- **Next steps for Claude:** plan + tasks, tests first, build, gate, report.
- **Commands it could not run:** none.

### [x] 2026-10-30 — Implement feature 055 dev clock (MVP v1.55) — done in fda6c818
- **Assigned (2026-10-30):** session `clinic-system-6f` (MVP v1.55); afterwards it writes plan.md / tasks.md for 056–058.
- **Asked by the owner (verbatim):** "also i want to add for dev operatoins make in header controller for data like to sumiltat
  the future or past this for dev only" — scope "API + app".
- **Lane / why blocked:** Lane 3 (H7 security switch) with the owner's go; handed to the implementer session.
- **What was done:** built and gated by `clinic-system-6f` (head 98bd7f87); merged by `clinic-system-64` on the owner's
  word of 2026-10-31 ("055 يمكن دمجه مستقلًا بعد مراجعة اختباره وتعارضاته").
- **Commands it could not run:** none.

### [x] 2026-10-30 — Gate and merge `bugfix/clinic-feedback-2026-10-30` — done in ba9c8c43 (MVP v1.53)
- **Asked by the owner (verbatim):** "لا يجب السماح بإضافة اي خدمة بدون اضافة تشخيص اولا" → "make it by defult on"; "يجب
  إتاحة ظهور الاسنان اللبنية والدائمة معا ولا ترتبط بعمر الشخص" → "Picker shows both"; "تقرير التحصيل عند موظف الاستقبال يجب أن
  يسمح له بعرض او طباعة المدة من تاريخ معين الي تاريخ اخر" → "Build it".
- **Lane / why blocked:** Lane 3 (H1, H5 data step) with the owner's go; the planning session stopped to save quota before
  the full gate.
- **What was done:** 3 commits on the branch (0dfd3ba1 services need a diagnosis by default + migration
  `20261030100000_services_need_diagnosis_on` + rollback; 5ac12df3 *My collections* `from`–`to`; 3b6c89db tooth pickers open
  on *Mixed*), spec v1.53 entry, status-report row. Verified: the server and client files listed in that status row.
- **Where it stopped:** branch pushed at 3b6c89db; full gate not run.
- **Next steps for Claude:** 1. `git merge origin/master` into the branch. 2. Full gate (AGENTS §3): server typecheck, lint,
  Jest one file per process for `billing`, `cli`, `encounters`, `modules`, `organizations`, `platform`, `signup`, `onboarding`,
  `workspace`, `migrations`, `architecture`, `dental` and any folder whose tests create a clinic through
  `createOrganization` / `provisionTenant` and then add a service (the setting is now on for those clinics — link a diagnosis
  in the test or the fixture, never turn the rule off in production code); migration safety; client typecheck, lint, 4 shards,
  build:check. 3. Update the status-report row with the numbers. 4. Report and wait for the owner's "merge"; then merge
  `--no-ff`, push, tick this entry.
- **Commands it could not run:** the full gate (quota).
- **Done 2026-10-30:** full gate green (server Jest 168 files / 0 failures, client Vitest 341 files / 3296 tests, build:check 264.0 KB, migration safety OK); merged `--no-ff` on the owner's go.

### [x] 2026-10-26 — Wave 0 of the 2026-10-25 production readiness audit (pilot blockers) — done in f59e103
- **Asked by the owner (verbatim):** "save as plan to start it in new session"
- **Lane / why blocked:** Lane 3 (H5 backups/restore, H6 audit/logging, H7 deploy/deps; H1 for CLN-01 if §7 does not
  already say where medical notes show). Saved as a plan at the end of the audit session; build on a branch, merge only
  after the owner's "merge".
- **What was done:** audit only — reports `docs/audits/2026-10-25-production-readiness/00…14` + `evidence/`; no code
  changed. Pilot NO-GO (P0: BKP-01 backup image unbuildable, BKP-02 no restore proven, LEG-01 no legal approval).
- **Where it stopped:** nothing committed; the audit folder is untracked on branch `042-production-readiness-audit`.
- **Next steps for Claude:** follow `docs/audits/2026-10-25-production-readiness/15-next-session-plan.md` — §0 start
  (ask whether to commit the audit folder first), §1 tasks 1–9 in order on branch `043-pilot-blockers`, §3 exit criteria;
  owner items of §2 run in parallel.
- **Commands it could not run:** Playwright E2E, drill K1 (restore from the real remote with the key holder), drill K2
  (alert delivery), performance timing — need a staging VM / the owner (`05` §5).
- **Progress (Claude, 2026-10-26):** engineering tasks 1–9 built on branch `043-pilot-blockers` (spec, plan, tasks in
  `specs/043-pilot-blockers/`, MVP v1.41); waiting for the owner's "merge" (Lane 3). Tick this entry with the merge commit;
  the owner items of `15` §2 stay in `docs/todo-later.md` *043 pilot blockers follow-ups*.
- **Done:** merged to `master` 2026-10-26 in f59e103 (branch `043-pilot-blockers`) on the owner's go.

### [x] 2026-10-24 — جدول منظم لقائمة انتظار الحاضرين مع التذاكر والإجراءات وإسناد التحصيل

- **Asked by the owner (verbatim):**

  > اريد عمل جدول في قائمة الانتظار كشكل اكثر تنظيما يحتوي علي
  > ترتيب المرضي( برقم التذكرة - والخانة الثانية يتم فيها اضافة ازرار بايقونات توضح العمليات مثل زر استدعاء المريض المرغوب دخوله غرفة الكشف وزر اختيار لفتح الزيارة  واذا كان هناك ازرار اخري مفيدة اقترح عليا لتنفيزها  - رقم الملف - اسم المريض - كود اليوزر الذي ادخل المريض او من قام بتسجيل وتحصيل مبلغ الكشف سواء كان ال ريسبشن او طبيب او مساعد حتي يتم معرفة من قام بتحصيل القيمة المالية للكشف - تاريخ التسجيل -وقت التسجيل - حالة الدفع -كشف جديد او متابعة- وغيرها من البيانات المهمة المقترحة اذا كانت ضرورية )

- **Owner clarification (verbatim, 2026-10-24):**

  > اي تفاصيل مالية يتم تسجيلها بكود صاحب اليوزر الذي قام بتحصيل المبالغ حتي يتم عمل حصر من قبل المحاسب لمعرفة قيمة العهدة واكتشاف اي عجز مالي ان وجد

- **Confirmed financial requirement:** إسناد التحصيل إلى كود صاحب حساب المستخدم الذي قام بتحصيل المبلغ، سواء كان استقبالًا أو طبيبًا أو مساعدًا، وتمكين المحاسب من حصر حركة كل مستخدم ومعرفة عهدته واكتشاف العجز إن وجد. هذا متطلب يتجاوز عمود اسم الموظف في جدول الانتظار؛ يلزم تتبع كل دفعة على حدة، بما فيها الدفعات الجزئية، مع المبلغ وطريقة الدفع والتاريخ والوقت ومرجع الإيصال والزيارة/الفاتورة. يظل منشئ الحجز ومسجّل الحضور ومنشئ الفاتورة ومسؤول التحصيل مفاهيم منفصلة؛ لا يُستنتج مسؤول التحصيل من أحدهم افتراضيًا.
- **Reconciliation proposal (details not yet approved):** كشف للمحاسب حسب المستخدم والفرع والفترة، يفصل النقد عن البطاقة والتحويل؛ إجمالي غير النقدي لا يدخل في العهدة النقدية. حصر العهدة المتوقعة يستلزم تحديد الرصيد الافتتاحي والمقبوضات النقدية والمرتجعات النقدية والتسليمات/التحويلات المعتمدة للعهدة. مقارنة النقد الفعلي المعدود بالعهدة المتوقعة هي التي تظهر العجز أو الزيادة؛ إجمالي التحصيل وحده لا يثبت وجود عجز. تُحسم آلية الجرد والتسليم والمراجعة وصلاحياتها في المواصفة قبل التنفيذ. تحديد إسناد المرتجعات والتصحيحات ومن نفّذها دون محو إسناد الدفعة الأصلية أو إعادة نسبتها إلى مستخدم آخر. الحساب يحدد المسؤولية المسجلة، ويتطلب ذلك استخدام كل محصّل لحسابه الشخصي؛ لا تثبت السجلات وحدها من تسلّم النقد فعليًا خارج النظام.
- **Lane / why blocked:** Lane 3: H1 لتحديد قواعد رقم التذكرة والاستدعاء والحصر، وH4 للعهدة والتسوية المالية. يلزم اعتماد التصميم وتحديث المواصفة قبل تنفيذ السلوك الجديد. بيانات القائمة الحالية لا تتضمن مسجّل الحضور أو تفاصيل مسجّل التحصيل، ولذلك يلزم توسيع عقد API ومراجعة صلاحيات عرض بيانات التحصيل. متطلب إسناد التحصيل والحصر موضح أعلاه بطلب المالك؛ تفاصيل الاقتراحات غير المحسومة لم تُعتمد أو تُنفّذ بعد.
- **What was done:** قُرئت `client/src/components/dashboard/WaitingList.tsx` و`TodayCard` في `client/src/api/appointments.ts` و`client/src/api/payments.ts` والمواصفة §8 قواعد 18–22 و§12. القائمة الحالية تعرض `TodayBoard`؛ البيانات تتضمن رقم الموعد ورقم الملف ووقت الحضور والطبيب والغرفة ونوع الزيارة وحالتها وملخص فاتورة الحضور، دون رقم تذكرة مستقل أو بيانات الموظفين المطلوبة. سجل الدفع يتضمن `received_by`، وقائمة المدفوعات تعرض `received_by_user`. هذا يحدد الحساب الذي سجّل الدفعة، ولا يثبت وحده من استلم النقد فعليًا. لم يُغيّر كود التطبيق ولم تُنشأ بيانات مرضى أو دفعات.
- **Where it stopped:** فرع توثيق `codex/waiting-room-table-task` من `origin/master` عند `af29e306`. لا تنفيذ للميزة ولا اختبارات مكتوبة لها؛ لم يفشل أمر تنفيذ. طلب المالك لاحقًا حفظ المهمة ورفعها إلى GitHub: «احفظ المهمة وارسلها الي github».
- **Proposed layout (not yet approved):** صف لكل زيارة، والأعمدة بالترتيب: التذكرة؛ الإجراءات؛ رقم الملف؛ اسم المريض والتنبيهات الموجودة؛ الطبيب/الغرفة؛ كشف جديد أو متابعة؛ تاريخ ووقت الحضور لهذه الزيارة؛ مدة الانتظار؛ حالة الزيارة؛ حالة الدفع؛ اسم ومعرّف مسجّل الحضور؛ اسم ومعرّف مسجّل التحصيل. رقم التذكرة مستقل عن رقم الملف ورقم الموعد. تفاصيل الدفعات المتعددة في نافذة تفاصيل مع إسناد كل دفعة إلى مسجّلها، لا اختزالها في موظف واحد. أعمدة أساسية ظاهرة على الشاشات الصغيرة مع إمكانية فتح بقية التفاصيل.
- **Proposed actions (not yet approved):** استدعاء المريض؛ بدء زيارة أو فتح الزيارة القائمة بحسب حالتها؛ تحصيل المبلغ أو عرض الإيصال؛ معاينة ملف المريض؛ قائمة «المزيد» للإجراءات الأقل استخدامًا. الأيقونات لها أسماء ميسرة ووصف ظاهر عند المرور أو التركيز، وتظهر الإجراءات وفق الصلاحيات والحالة. الاستدعاء مستقل عن بدء الكشف؛ لا يبدأ زيارة أو يغيّر قاعدة الدفع ضمنيًا.
- **Next steps for Claude:**
  1. تأكيد أن المقصود قائمة الحاضرين بغرفة الانتظار في لوحة العيادة، وليس قائمة انتظار الحصول على موعد.
  2. حسم نطاق تسلسل التذاكر (للفرع أم للطبيب، وهل يبدأ من جديد يوميًا)، وثبات الرقم، وترتيب الحضور مقابل أولوية يدوية أو استثناءات.
  3. حسم معنى الاستدعاء: علامة داخل الجدول، أم شاشة انتظار، أم صوت؛ وتحديد من يستدعي المريض وكيف تظهر إعادة الاستدعاء والغائب عن النداء. لا تفترض إضافة شاشات أو صوت دون موافقة.
  4. حسم معنى تاريخ/وقت التسجيل: إنشاء ملف المريض أم حجز الموعد أم الحضور لهذه الزيارة؛ المقترح هو وقت الحضور مع فصل بقية التواريخ عند الحاجة.
  5. تنفيذ قرار المالك بإسناد التحصيل إلى كود المستخدم المحصّل وفصله عن مسجّل الحضور؛ تحديد المقصود بالكود (المعرّف الموجود أم كود وظيفي جديد). تصميم كشف المحاسب وحصر العهدة مع حسم فترة/وردية الجرد والرصيد الافتتاحي والتسليمات والمعدود الفعلي ومعالجة العجز والزيادة وصلاحيات التسجيل والمراجعة. مراجعة البيانات التاريخية والدفعات الجزئية والمتعددة والمستردة وإسناد كل حركة، وفصل النقد عن غير النقد. لا تنسب التحصيل إلى منشئ الحجز أو الطبيب افتراضيًا ولا تغيّر السجلات المالية لتعبئة العرض.
  6. اعتماد الأعمدة والأزرار، ثم تحديث المواصفة والخطة قبل التنفيذ. الحفاظ على قواعد الدفع قبل الانتظار، والصلاحيات ونطاق الطبيب، والعربية والإنجليزية، والقراءة فقط للأيام السابقة.
  7. تنفيذ الجدول باستخدام مكونات النظام الموجودة، وتوسيع البيانات اللازمة في طبقتها الصحيحة، مع اختبارات الترتيب والتذاكر والاستدعاء والصلاحيات وإسناد الدفعات والعرض العربي والشاشات الصغيرة. أي تغييرات قاعدة بيانات تستلزم الترحيلات وضوابطها المعتمدة.
- **Commands it could not run:** لا توجد أوامر فشلت أو مُنعت؛ لم تُشغّل اختبارات أو ترحيلات للميزة لأنها لم تُنفّذ. التغيير الحالي توثيق فقط.
- **Done by Claude (feature 041, MVP v1.40 §8 rules 24–27):** the owner decided on 2026-10-24 — a ticket per branch per day given
  at the first arrival; the call mode chosen by the Owner per branch (table only / sound / sound and a waiting-hall screen);
  the table by default with the cards behind a *Table / Cards* switch; *Fee taken by* for payment readers only. Built on branch
  `041-waiting-room-table` (spec `specs/041-waiting-room-table/`); finishing commit: `5f46c5b` (merge into `master`, 2026-10-24; gate 251/251).
