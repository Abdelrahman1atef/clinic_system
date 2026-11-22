# مهام تنفيذ 066 — تسوية الفواتير بعد الدفع

ترتبط المهام بمتطلبات [المواصفة](spec.md) ومراحل [الخطة](plan.md). تظل مربعات التنفيذ مفتوحة حتى التحقق.

## التجهيز والاختبارات الحمراء

- [X] T001 أكد البيئة المعزولة والمخطط الحالي ومسارات الاختبار في `quickstart.md` و`server/tests/setup/`، وسجّل نتائج التجربة الأولى لكل قصة.
- [X] T002 [US1] أضف الاختبار الأحمر للرد الذي يعيد الدين ولتصحيح الخطأ، بما فيه الفاتورة الجزئية والرد المغطى، في `server/tests/billing/refunds-credits.test.ts` و`client/src/test/pages/Invoice.refund-credit.test.tsx` (FR-001، SC-001).
- [X] T003 [US2] اكتب اختبارات خصم ضمن السقف وفوقه وتجاوزه بالتجزئة، وموافقة المرتجع، والذرية وإعادة الإرسال وتعدد الدفعات وحصص التأمين في `server/tests/billing/post-payment-settlement.test.ts` و`server/tests/billing/paid-services-locked.test.ts` و`server/tests/einvoicing/credit-gate.test.ts` (FR-002–FR-004، FR-008، SC-002 وSC-004).
- [ ] T004 [US3] اكتب اختبارات رصيد 30 ودين 25، فروع ومريض وعملة، سباق الرد والتطبيق، انتظار الاستقبال، التحصيل والعهدة في `server/tests/billing/patient-credit-applications.test.ts` و`server/tests/billing/patient-statement.test.ts` و`server/tests/billing/cash-count.test.ts` (FR-004–FR-006، SC-003).
- [X] T005 [US4] اكتب اختبارات فاتورة أعاد الرد دينها ثم سُدّدت، وحالة غير محسومة، وصلاحية المالك، وتواريخ نسبة الإشعار للطبيب والتحصيل الحقيقي في `server/tests/reports/historical-refund-debt.test.ts` و`server/tests/billing/provider-income.test.ts` و`server/tests/rbac/matrix.test.ts` (FR-006–FR-008، SC-004).

## الأساس المشترك

- [ ] T006 أضف الجداول والروابط وقيود المفاتيح الجديدة في `server/prisma/schema.prisma` و`server/prisma/migrations/` و`server/src/shared/tenant-tables.ts`. اختبر سلامة الترحيل وقواعد العزل في `server/tests/migrations/post-payment-settlement.test.ts` و`server/tests/architecture/` (FR-003، FR-005، FR-008).
- [X] T007 اتبع ترتيب أقفال الفواتير والطلبات والعهدة وسلسلة الفوترة في `server/src/modules/invoice/invoice.repository.ts` و`server/src/modules/invoice/invoice.credit.ts` و`server/src/modules/invoice/invoice.return.ts` و`server/src/modules/payment/payment.service.ts`، بحيث تعمل الأجزاء داخل المعاملة المشتركة وتبقى نقاط الدخول الحالية صالحة (FR-001، FR-003، FR-005).

## US1 — الحارس وتصحيح خطأ الدفعة

- [X] T008 [US1] نفّذ تصنيف الاسترداد والتحقق والحارس تحت قفل الفاتورة، واحتفظ بسقف كل دفعة والعهدة، في `server/src/modules/payment/payment.validator.ts` و`server/src/modules/payment/payment.service.ts` (FR-001).
- [X] T009 [US1] اعرض سبب الخطأ وخيار التصحيح ورابط التسوية، مع حفظ الإدخال والترجمة، في `client/src/pages/Invoice.tsx` و`client/src/pages/Payments.tsx` و`client/src/api/billing.ts` وملفات اللغة في الخادم والعميل (FR-001، FR-008).

## US2 — الموافقة والإشعار الدائن والاسترداد

- [X] T010 [US2] احسب الخصم التراكمي قبل اتخاذ القرار، وأضف دورة طلب الخصم والموافق المستقل وإشعارات الفروع في `server/src/modules/invoice/invoice.discount-request.ts` و`server/src/modules/invoice/invoice.routes.ts` و`server/src/modules/invoice/invoice.validator.ts` (FR-002، FR-008).
- [X] T011 [US2] نفّذ إصدار الإشعار ثم تسجيل أي حركة نقد أو خيار الإبقاء، وقرار الموافقة، وإغلاق مفتاح إعادة الإرسال؛ حافظ على المسار السابق لمرتجع 065 في `server/src/modules/invoice/invoice.settlement.ts` و`server/src/modules/invoice/invoice.return.ts` و`server/src/modules/payment/payment.service.ts` (FR-002–FR-004).
- [X] T012 [US2] أضف واجهة التسوية ومراجعة طلب الخصم مع ترجمة الحقول والرسائل في `client/src/pages/Invoice.tsx` و`client/src/pages/ProcedureReturns.tsx` و`client/src/components/billing/SettlementDialog.tsx` و`client/src/api/billing.ts` (FR-002، FR-004، FR-008).

## US3 — تطبيق رصيد المريض

- [X] T013 [US3] أضف تسجيل التطبيق والتحقق من الفاتورتين وتحديث وضعيهما وإعادة تقييم الانتظار. افصل النقد عن الرصيد المطبق في `server/src/modules/invoice/invoice.settlement.ts` و`server/src/modules/invoice/invoice.service.ts` و`server/src/shared/billing-math.ts` و`client/src/components/billing/math.ts` (FR-003–FR-005).
- [X] T014 [US3] اعرض المصدر والهدف وحركة التطبيق والأرصدة، واحترم نطاق القارئ في `server/src/modules/invoice/invoice.statement.ts` و`client/src/components/billing/SettlementDialog.tsx` و`client/src/pages/Invoice.tsx` و`client/src/reports/StatementReport.tsx` (FR-004–FR-006، FR-008).

## US4 — التقارير والسجل التاريخي

- [X] T015 [US4] نفّذ قراءة التقرير بمصفاة العيادة والفرع والفترة والتصفح، وحالات الدليل والرصيد الحالي، في `server/src/modules/report/report.routes.ts` و`server/src/modules/report/report.repository.ts` و`server/src/modules/report/report.historical-refunds.ts` (FR-007، FR-008).
- [ ] T016 [US4] تحقق من صافي الفوترة حسب وقت الإشعار والطبيب، ومن التحصيل والعهدة بتاريخ حركة النقد، في `server/src/modules/report/report.revenue.ts` و`server/src/modules/billing/billing.service.ts` و`server/src/modules/cash-count/cash-count.service.ts` (FR-006).
- [X] T017 [US4] أضف تقرير المالك مع حالة «غير محسوم» ومبالغ واضحة في `client/src/pages/Reports.tsx` و`client/src/api/reports.ts` و`client/src/test/pages/Reports.scopes.test.tsx` (FR-007، FR-008).

## التدقيق والتوثيق وبوابات الدمج

- [ ] T018 سجّل مسارات التدقيق والحركات والقراءة الحساسة وأضف حالات السماح والرفض في `server/src/modules/audit/audit.registry.ts` و`server/tests/rbac/matrix.test.ts` و`server/tests/architecture/auth-matrix.test.ts`. تحقق من عدم تكرار الحركة أو حدثها المالي عند إعادة الإرسال (FR-003، FR-008).
- [X] T019 حدّث إجراءات المستخدم بالعربية والإنجليزية في `docs/user-stories-and-workflows.ar.md` و`docs/user-stories-and-workflows.md` ومواضيع المساعدة، وحدّث تشغيل الفوترة في `docs/operations/billing.md`.
- [ ] T020 شغّل كل بوابات الخادم والترحيل والعميل المحددة في `quickstart.md` ضمن النافذة. سجّل الاختبارات الحمراء والخضراء وفحص الواجهات ونتيجة مراجعة المخطط.
- [ ] T021 بعد اكتمال الاختبارات ومراجعة المخطط، حدّث `phases.md` و`specs/README.md`، ثم انقل بند 6 من `docs/agents/claude-queue.md` إلى `docs/agents/claude-queue-done.md` مع مرجع الدمج.

## ترتيب الاعتماد

يبدأ T001 ثم اختبارات كل قصة قبل كودها. T006 وT007 يهيئان معاملات التسوية. US1 يستعمل مسار الدفع الحالي ويُمكن التحقق منه قبل بقية القصص. تليها US2 ثم US3. يمكن إعداد قراءة التاريخ بالتوازي مع تنفيذ تطبيق الرصيد، ثم التحقق من تقارير US4 بعد استقرار الحساب. ينتهي العمل بالتدقيق والبوابات والمراجعة. تُسلّم القصص الأربع قبل إغلاق بند 6.
