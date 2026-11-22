# مهام الميزة 065

## الإعداد

- [X] T001 توثيق قرارات المالك وتعديل مواصفة المنتج في docs/mvp-specification-v1.md وتسجيل المرحلة في phases.md.

## الاختبارات أولًا

- [X] T002 تثبيت سلوك خيارات فلتر الجنس في client/src/test/pages/PatientsList.test.tsx.
- [X] T003 إعادة إنتاج البحث بالوسوم والهاتف في server/tests/patients/ واختبارات المرضى في client/src/test/pages/PatientsList.test.tsx.
- [X] T004 إضافة قبول المرتجعات وفاتورة الصفر والمحادثة في server/tests/billing/ وserver/tests/rbac/ وserver/tests/architecture/، واختبار ترتيب اللوحة في client/src/test/.

## الخادم

- [X] T005 تنفيذ بحث الوسوم والهاتف في server/src/modules/patient/ ومساعد الهاتف عند الحاجة.
- [X] T006 عرض طلبات المرتجع ضمن الصلاحية وإنشاء فاتورة المتابعة الصفرية في server/src/modules/invoice/.
- [X] T007 إضافة محادثة الموظفين وترحيلها في server/src/modules/staff-chat/ وserver/prisma/، وتحديث تصنيف العزل والتدقيق والصلاحيات.

## العميل

- [X] T008 تطبيق خيارات الجنس في client/src/pages/PatientsList.tsx دون تغيير قيم المرضى المحفوظة.
- [X] T012 دعم الفاصلتين في إدخال الوسوم في client/src/pages/PatientsList.tsx.
- [X] T009 تطبيق الانتظار والإعدادات ومدخل المرتجعات في client/src/components/dashboard/ClinicDashboard.tsx وclient/src/layout/ وclient/src/pages/ProcedureReturns.tsx.
- [X] T010 إضافة واجهة المحادثات والفاتورة الصفرية ومفاتيح اللغتين في client/src/ وclient/public/locales/.

## الإغلاق

- [X] T011 تشغيل البوابات وفحص 390 و1366 بكسل، ثم تسجيل النتائج في specs/065-clinic-feedback/quickstart.md وتحديث قصص المستخدم والمساعدة وطابور Claude.
