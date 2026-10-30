# Claude queue — tasks another agent could not finish

Codex (or any other agent) writes a task here when it is **blocked** and stops (AGENTS.md §0a). Claude reads this file at
the start of every session, takes the open entries in order, and ticks them with the commit that finished them. The owner
may add entries too. Newest at the bottom; never delete an entry — tick it.

**Blocked** means any of: a Lane 3 rule (H1–H8) or the owner's "go" is needed; the task outgrew its lane while working; a
tool, permission, sandbox or network limit stopped the work; the local gate fails and the cause is outside the task; the
spec and the code disagree; the agent ran out of time or context.

## Entry template

```markdown
### [ ] YYYY-MM-DD — <task in one line>
- **Asked by the owner (verbatim):** "<the request as written>"
- **Lane / why blocked:** <lane; the rule or limit that stopped it, e.g. "Lane 3 H4 billing math" or "sandbox: no Docker">
- **What was done:** <files read or changed; tests written; findings>
- **Where it stopped:** <branch `codex/<slug>` or "nothing committed"; last commit; failing command and its first error line>
- **Next steps for Claude:** <what is left, in order; decisions the owner already gave>
- **Commands it could not run:** <exact commands, e.g. `cd server; npm test -- tests/billing` — also listed in docs/owner-actions.md when only the owner may run them>
```

## Open

### [ ] 2026-10-30 — Farida's three visits (24-10, 27-10, 29-10) opened without a refusal — waiting for the scenario
- **Asked by the owner (verbatim):** "فتحت كشف لفريدة ٣ مرات ٢٤-١٠ ٢٧-١٠ ٢٩-١٠ بدون ما السيستم يرفض" — then: "hold this point until by brother give me the senario correct"
- **Lane / why blocked:** Lane 3 H1 (and H4 if the follow-up anchor changes); on hold by the owner until the tester's exact scenario.
- **What was done:** read only. A new visit is refused only on the same appointment (`encounter.service createEncounter` →
  `findActiveByAppointment`); nothing checks another open visit of the patient. §9 rule 23 anchors a follow-up only on a
  **completed** new consultation (`shared/visit-category.ts`), so an earlier visit left In progress makes each later visit a
  new consultation (window default 14 days). Past-day lists had no *Close visit* until 2d617b6f (MVP v1.52).
- **Where it stopped:** nothing committed.
- **Next steps for Claude:** get the scenario (were the earlier visits closed? which fee was charged? the clinic's
  `free_follow_ups`); then the owner picks: refuse check-in / *Open visit* while an earlier-day visit with that doctor is open,
  warn only, or count an open consultation as the follow-up anchor (H4).
- **Commands it could not run:** the tester's data (not on this machine; Docker was not running).

### [ ] 2026-10-30 — Several teeth for one service — waiting for the scenario
- **Asked by the owner (verbatim):** "عند اختيار خدمة يجب السماح بتحديد اكثر من سن وليس فقط سن واحد" — then: "Wait for the scenario"
- **Lane / why blocked:** on hold by the owner until the tester says which screen.
- **What was done:** read only. A new visit service (`ProcedureDialog` `ToothNumbersInput`, *Pick on chart* multiple) and a
  planned procedure already take several teeth (one row per tooth, §21 Encounter 10); editing a service and a manual invoice
  line (`InvoiceLineDialog`) take one. The tester's build may predate 2026-10-23.
- **Where it stopped:** nothing committed.
- **Next steps for Claude:** the screen named by the tester → extend that dialog (Lane 1 or 2).
- **Commands it could not run:** none.

## Done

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

- **Lane / why blocked:** Lane 3: H1 لتحديد قواعد رقم التذكرة والاستدعاء؛ يلزم اعتماد التصميم وتحديث المواصفة قبل تنفيذ السلوك الجديد. بيانات القائمة الحالية لا تتضمن مسجّل الحضور أو تفاصيل مسجّل التحصيل، ولذلك يلزم توسيع عقد API ومراجعة صلاحيات عرض بيانات التحصيل. لم تُعتمد الاقتراحات التالية أو تُنفّذ بعد.
- **What was done:** قُرئت `client/src/components/dashboard/WaitingList.tsx` و`TodayCard` في `client/src/api/appointments.ts` و`client/src/api/payments.ts` والمواصفة §8 قواعد 18–22 و§12. القائمة الحالية تعرض `TodayBoard`؛ البيانات تتضمن رقم الموعد ورقم الملف ووقت الحضور والطبيب والغرفة ونوع الزيارة وحالتها وملخص فاتورة الحضور، دون رقم تذكرة مستقل أو بيانات الموظفين المطلوبة. سجل الدفع يتضمن `received_by`، وقائمة المدفوعات تعرض `received_by_user`. هذا يحدد الحساب الذي سجّل الدفعة، ولا يثبت وحده من استلم النقد فعليًا. لم يُغيّر كود التطبيق ولم تُنشأ بيانات مرضى أو دفعات.
- **Where it stopped:** فرع توثيق `codex/waiting-room-table-task` من `origin/master` عند `af29e306`. لا تنفيذ للميزة ولا اختبارات مكتوبة لها؛ لم يفشل أمر تنفيذ. طلب المالك لاحقًا حفظ المهمة ورفعها إلى GitHub: «احفظ المهمة وارسلها الي github».
- **Proposed layout (not yet approved):** صف لكل زيارة، والأعمدة بالترتيب: التذكرة؛ الإجراءات؛ رقم الملف؛ اسم المريض والتنبيهات الموجودة؛ الطبيب/الغرفة؛ كشف جديد أو متابعة؛ تاريخ ووقت الحضور لهذه الزيارة؛ مدة الانتظار؛ حالة الزيارة؛ حالة الدفع؛ اسم ومعرّف مسجّل الحضور؛ اسم ومعرّف مسجّل التحصيل. رقم التذكرة مستقل عن رقم الملف ورقم الموعد. تفاصيل الدفعات المتعددة في نافذة تفاصيل مع إسناد كل دفعة إلى مسجّلها، لا اختزالها في موظف واحد. أعمدة أساسية ظاهرة على الشاشات الصغيرة مع إمكانية فتح بقية التفاصيل.
- **Proposed actions (not yet approved):** استدعاء المريض؛ بدء زيارة أو فتح الزيارة القائمة بحسب حالتها؛ تحصيل المبلغ أو عرض الإيصال؛ معاينة ملف المريض؛ قائمة «المزيد» للإجراءات الأقل استخدامًا. الأيقونات لها أسماء ميسرة ووصف ظاهر عند المرور أو التركيز، وتظهر الإجراءات وفق الصلاحيات والحالة. الاستدعاء مستقل عن بدء الكشف؛ لا يبدأ زيارة أو يغيّر قاعدة الدفع ضمنيًا.
- **Next steps for Claude:**
  1. تأكيد أن المقصود قائمة الحاضرين بغرفة الانتظار في لوحة العيادة، وليس قائمة انتظار الحصول على موعد.
  2. حسم نطاق تسلسل التذاكر (للفرع أم للطبيب، وهل يبدأ من جديد يوميًا)، وثبات الرقم، وترتيب الحضور مقابل أولوية يدوية أو استثناءات.
  3. حسم معنى الاستدعاء: علامة داخل الجدول، أم شاشة انتظار، أم صوت؛ وتحديد من يستدعي المريض وكيف تظهر إعادة الاستدعاء والغائب عن النداء. لا تفترض إضافة شاشات أو صوت دون موافقة.
  4. حسم معنى تاريخ/وقت التسجيل: إنشاء ملف المريض أم حجز الموعد أم الحضور لهذه الزيارة؛ المقترح هو وقت الحضور مع فصل بقية التواريخ عند الحاجة.
  5. فصل مسجّل الحضور عن مسجّل الدفع؛ تحديد المقصود بكود المستخدم (المعرّف الموجود أم كود وظيفي جديد)؛ مراجعة البيانات التاريخية، والدفعات الجزئية والمتعددة والمستردة، ومن يحق له رؤية بيانات التحصيل. لا تنسب التحصيل إلى منشئ الحجز أو الطبيب افتراضيًا ولا تغيّر السجلات المالية لتعبئة العرض.
  6. اعتماد الأعمدة والأزرار، ثم تحديث المواصفة والخطة قبل التنفيذ. الحفاظ على قواعد الدفع قبل الانتظار، والصلاحيات ونطاق الطبيب، والعربية والإنجليزية، والقراءة فقط للأيام السابقة.
  7. تنفيذ الجدول باستخدام مكونات النظام الموجودة، وتوسيع البيانات اللازمة في طبقتها الصحيحة، مع اختبارات الترتيب والتذاكر والاستدعاء والصلاحيات وإسناد الدفعات والعرض العربي والشاشات الصغيرة. أي تغييرات قاعدة بيانات تستلزم الترحيلات وضوابطها المعتمدة.
- **Commands it could not run:** لا توجد أوامر فشلت أو مُنعت؛ لم تُشغّل اختبارات أو ترحيلات للميزة لأنها لم تُنفّذ. التغيير الحالي توثيق فقط.
- **Done by Claude (feature 041, MVP v1.40 §8 rules 24–27):** the owner decided on 2026-10-24 — a ticket per branch per day given
  at the first arrival; the call mode chosen by the Owner per branch (table only / sound / sound and a waiting-hall screen);
  the table by default with the cards behind a *Table / Cards* switch; *Fee taken by* for payment readers only. Built on branch
  `041-waiting-room-table` (spec `specs/041-waiting-room-table/`); finishing commit: `5f46c5b` (merge into `master`, 2026-10-24; gate 251/251).
