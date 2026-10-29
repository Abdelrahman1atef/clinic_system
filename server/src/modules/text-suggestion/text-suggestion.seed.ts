/**
 * 040 (MVP v1.36 §3 S8): the starter sentences every clinic receives — short, general dental-clinic phrases (no patient
 * data), each in English and Arabic, for every kind of field. `seed_key` is `<context>.<NN>.<language>`. Seeding is
 * insert-only per clinic (`seedOrganization` in the service): a sentence the clinic edited, switched off or deleted is
 * never written again, so it runs at clinic creation, at every boot and from `scripts/seed.ts`. The clinic reviews the
 * wording (`docs/todo-later.md`).
 */
import type { TextSuggestionContext, TextSuggestionLanguage } from '@prisma/client';

export interface TextSuggestionSeed {
  seed_key: string;
  context: TextSuggestionContext;
  language: TextSuggestionLanguage;
  title: string;
  body: string;
  sort_order: number;
}

/** One sentence in both languages: `[title, text]` in English, then in Arabic. */
type Pair = readonly [en: readonly [string, string], ar: readonly [string, string]];

const SETS: Readonly<Record<TextSuggestionContext, readonly Pair[]>> = {
  chief_complaint: [
    [['Pain on chewing', 'Pain on chewing on the lower left side for one week.'], ['ألم عند المضغ', 'ألم عند المضغ في الجهة اليسرى السفلية منذ أسبوع.']],
    [['Sensitivity to cold', 'Sensitivity to cold drinks on the upper right teeth for two weeks.'], ['حساسية من البارد', 'حساسية من المشروبات الباردة في الأسنان العلوية اليمنى منذ أسبوعين.']],
    [['Bleeding gums', 'Bleeding gums when brushing, for about a month.'], ['نزيف اللثة', 'نزيف في اللثة عند تنظيف الأسنان منذ شهر تقريبًا.']],
    [['Broken tooth', 'Broken front tooth after a fall; no pain.'], ['سن مكسور', 'كسر في السن الأمامي بعد سقوط، دون ألم.']],
    [['Facial swelling', 'Swelling of the face on the lower right side since yesterday, with pain.'], ['تورم الوجه', 'تورم في الوجه في الجهة اليمنى السفلية منذ الأمس مع ألم.']],
    [['Routine check-up', 'Routine check-up and cleaning; no complaints.'], ['فحص دوري', 'فحص دوري وتنظيف، لا توجد شكوى.']],
    [['Lost filling', 'A filling fell out of a lower back tooth; food gets stuck.'], ['سقوط حشوة', 'سقطت حشوة من ضرس سفلي ويعلق فيه الطعام.']],
    [['Night pain', 'Throbbing pain that wakes the patient at night, upper left side.'], ['ألم ليلي', 'ألم نابض يوقظ المريض ليلًا في الجهة اليسرى العلوية.']],
  ],
  clinical_notes: [
    [['Medical history reviewed', 'Medical history reviewed; no changes since the last visit.'], ['مراجعة التاريخ الطبي', 'تمت مراجعة التاريخ الطبي، لا تغيير منذ الزيارة السابقة.']],
    [['Treatment explained', 'Treatment options, risks and costs explained; the patient agreed.'], ['شرح العلاج', 'تم شرح خيارات العلاج ومخاطره وتكلفته، ووافق المريض.']],
    [['Oral hygiene instructions', 'Oral hygiene instructions given: brushing twice a day and daily flossing.'], ['تعليمات العناية بالفم', 'أُعطيت تعليمات العناية بالفم: التفريش مرتين يوميًا واستخدام الخيط يوميًا.']],
    [['Anxious patient', 'Anxious patient; treatment done slowly with frequent breaks.'], ['مريض قلق', 'المريض قلق، وأُجري العلاج ببطء مع فترات راحة متكررة.']],
    [['Local anaesthesia', 'Local anaesthesia given without complications.'], ['تخدير موضعي', 'أُعطي تخدير موضعي دون مضاعفات.']],
    [['Post-operative instructions', 'Post-operative instructions given verbally and in writing.'], ['تعليمات ما بعد العلاج', 'أُعطيت تعليمات ما بعد العلاج شفهيًا وكتابيًا.']],
    [['Tolerated well', 'The patient tolerated the procedure well.'], ['تحمّل الإجراء جيدًا', 'تحمّل المريض الإجراء بشكل جيد.']],
  ],
  examination_notes: [
    [['Generalised plaque and calculus', 'Generalised plaque and calculus; gums bleed on probing.'], ['ترسبات عامة', 'لويحات وترسبات جيرية عامة، ونزيف اللثة عند السبر.']],
    [['Deep caries', 'Deep caries on the distal surface, close to the pulp.'], ['تسوس عميق', 'تسوس عميق على السطح الخلفي قريب من العصب.']],
    [['Tender to percussion', 'Tooth tender to percussion; no swelling, no mobility.'], ['ألم عند الطرق', 'السن مؤلم عند الطرق، لا يوجد تورم ولا حركة.']],
    [['Soft tissues normal', 'Soft tissues within normal limits.'], ['الأنسجة الرخوة طبيعية', 'الأنسجة الرخوة ضمن الحدود الطبيعية.']],
    [['Fractured restoration', 'Fractured old restoration with secondary caries at the margin.'], ['حشوة مكسورة', 'حشوة قديمة مكسورة مع تسوس ثانوي عند الحافة.']],
    [['Gingival recession', 'Gingival recession on the lower front teeth.'], ['انحسار اللثة', 'انحسار في اللثة عند الأسنان الأمامية السفلية.']],
    [['Periapical radiograph', 'Periapical radiograph taken; no periapical lesion seen.'], ['صورة أشعة حول الذروة', 'أُخذت صورة أشعة حول الذروة، ولا توجد آفة حول الذروة.']],
  ],
  follow_up_notes: [
    [['Review healing', 'Review the healing in one week.'], ['مراجعة الالتئام', 'مراجعة التئام الجرح بعد أسبوع.']],
    [['Remove sutures', 'Remove the sutures in 7 to 10 days.'], ['إزالة الغرز', 'إزالة الغرز بعد ٧ إلى ١٠ أيام.']],
    [['Next stage of the plan', 'Continue with the next stage of the treatment plan.'], ['المرحلة التالية', 'متابعة المرحلة التالية من خطة العلاج.']],
    [['Six-month check-up', 'Six-month check-up and cleaning.'], ['فحص بعد ستة أشهر', 'فحص دوري وتنظيف بعد ستة أشهر.']],
    [['Call if pain increases', 'Call the clinic if the pain or swelling increases.'], ['الاتصال عند زيادة الألم', 'الاتصال بالعيادة إذا زاد الألم أو التورم.']],
    [['Fit the crown', 'Fit the permanent crown when it arrives from the lab.'], ['تركيب التاج', 'تركيب التاج الدائم عند وصوله من المختبر.']],
    [['Complete the root canal', 'Check the temporary filling and complete the root canal treatment.'], ['إكمال علاج العصب', 'فحص الحشوة المؤقتة وإكمال علاج العصب.']],
  ],
  procedure_notes: [
    [['Composite filling', 'Caries removed, composite filling placed and polished; bite checked.'], ['حشوة تجميلية', 'أُزيل التسوس ووُضعت حشوة تجميلية وصُقلت، وتم فحص الإطباق.']],
    [['Root canal — first visit', 'Access opened, canals cleaned and shaped; calcium hydroxide and a temporary filling placed.'], ['علاج العصب — الجلسة الأولى', 'فُتح السن ونُظفت القنوات وشُكلت، ووُضع هيدروكسيد الكالسيوم وحشوة مؤقتة.']],
    [['Extraction', 'Tooth extracted without complications; bleeding controlled with gauze.'], ['خلع', 'خُلع السن دون مضاعفات، وتوقف النزيف بالشاش.']],
    [['Scaling and polishing', 'Full-mouth scaling and polishing done.'], ['تنظيف وتلميع', 'تم تنظيف الجير وتلميع الأسنان بالكامل.']],
    [['Crown preparation', 'Tooth prepared for a crown, impression taken, temporary crown cemented.'], ['تحضير تاج', 'حُضّر السن للتاج وأُخذ الطبع ولُصق تاج مؤقت.']],
    [['Fluoride varnish', 'Fluoride varnish applied to all teeth.'], ['ورنيش الفلورايد', 'وُضع ورنيش الفلورايد على جميع الأسنان.']],
    [['Sutures placed', 'Two sutures placed; post-operative instructions given.'], ['غرز', 'وُضعت غرزتان وأُعطيت تعليمات ما بعد العملية.']],
  ],
  plan_notes: [
    [['Treatment in phases', 'Treatment in phases: urgent care first, then fillings, then prosthetics.'], ['العلاج على مراحل', 'العلاج على مراحل: الحالات العاجلة أولًا ثم الحشوات ثم التركيبات.']],
    [['Alternatives explained', 'The alternative options and their costs were explained to the patient.'], ['شرح البدائل', 'شُرحت للمريض الخيارات البديلة وتكلفتها.']],
    [['Insurance approval needed', 'Some procedures need insurance approval before they start.'], ['موافقة التأمين', 'بعض الإجراءات تحتاج موافقة التأمين قبل البدء.']],
    [['Patient to decide', 'The patient will decide after discussing the plan with the family.'], ['قرار المريض', 'سيقرر المريض بعد مناقشة الخطة مع العائلة.']],
    [['Estimate valid three months', 'The estimate is valid for three months.'], ['صلاحية التقدير', 'التكلفة التقديرية صالحة لمدة ثلاثة أشهر.']],
    [['Payment per session', 'Payment per session, as each procedure is done.'], ['الدفع حسب الجلسة', 'الدفع حسب الجلسة عند تنفيذ كل إجراء.']],
    [['Review after the first phase', 'Review the plan after the first phase is finished.'], ['مراجعة الخطة', 'مراجعة الخطة بعد انتهاء المرحلة الأولى.']],
  ],
  intake_note: [
    [['Fasting', 'The patient is fasting.'], ['صائم', 'المريض صائم.']],
    [['Usual medication taken', 'The patient took their usual medication this morning.'], ['تناول الدواء', 'تناول المريض أدويته المعتادة صباح اليوم.']],
    [['Measured after rest', 'Blood pressure measured after five minutes of rest.'], ['القياس بعد الراحة', 'قيس ضغط الدم بعد خمس دقائق من الراحة.']],
    [['Measurement repeated', 'High reading; measurement repeated after ten minutes.'], ['إعادة القياس', 'القراءة مرتفعة، وأُعيد القياس بعد عشر دقائق.']],
    [['Doctor informed', 'The doctor was informed of the reading.'], ['إبلاغ الطبيب', 'تم إبلاغ الطبيب بالقراءة.']],
    [['Anxious patient', 'The patient is anxious, which may raise the readings.'], ['المريض متوتر', 'المريض متوتر وقد يرفع ذلك القراءات.']],
    [['Diabetic patient', 'Diabetic patient; last meal two hours ago.'], ['مريض سكري', 'مريض سكري، آخر وجبة قبل ساعتين.']],
  ],
  appointment_notes: [
    [['Prefers mornings', 'The patient prefers morning appointments.'], ['يفضل الصباح', 'يفضل المريض المواعيد الصباحية.']],
    [['Bring previous X-rays', 'Please bring your previous X-rays.'], ['إحضار الأشعة', 'يرجى إحضار صور الأشعة السابقة.']],
    [['Insurance card and ID', 'Bring the insurance card and ID.'], ['بطاقة التأمين والهوية', 'إحضار بطاقة التأمين والهوية.']],
    [['Longer appointment', 'Needs a longer appointment for several procedures.'], ['موعد أطول', 'يحتاج موعدًا أطول لعدة إجراءات.']],
    [['Child with a parent', 'Child patient; to come with a parent.'], ['طفل مع ولي الأمر', 'المريض طفل ويحضر مع ولي الأمر.']],
    [['Needs an interpreter', 'The patient needs an interpreter.'], ['يحتاج مترجمًا', 'يحتاج المريض إلى مترجم.']],
    [['Referred by a patient', 'Referred by another patient of the clinic.'], ['إحالة من مريض', 'تمت الإحالة من مريض آخر في العيادة.']],
  ],
  cancellation_reason: [
    [['Patient asked', 'Cancelled at the patient\'s request.'], ['بطلب المريض', 'أُلغي بطلب من المريض.']],
    [['Patient unwell', 'The patient is unwell.'], ['المريض متوعك', 'المريض متوعك صحيًا.']],
    [['Travelling', 'The patient is travelling.'], ['سفر', 'المريض مسافر.']],
    [['Doctor not available', 'The doctor is not available at this time.'], ['الطبيب غير متاح', 'الطبيب غير متاح في هذا الوقت.']],
    [['Time changed', 'The time was changed at the patient\'s request.'], ['تغيير الموعد', 'تم تغيير الموعد بطلب من المريض.']],
    [['Cost', 'The patient will decide later because of the cost.'], ['التكلفة', 'سيقرر المريض لاحقًا بسبب التكلفة.']],
    [['Another option chosen', 'The patient chose another treatment option.'], ['خيار آخر', 'اختار المريض خيار علاج آخر.']],
    [['Booked by mistake', 'Booked by mistake.'], ['حجز بالخطأ', 'تم الحجز بالخطأ.']],
  ],
  perio_notes: [
    [['Generalised bleeding', 'Generalised bleeding on probing; plaque control is poor.'], ['نزيف عام', 'نزيف عام عند السبر، وإزالة اللويحات ضعيفة.']],
    [['Localised deep pockets', 'Localised deep pockets on the lower molars.'], ['جيوب عميقة موضعية', 'جيوب عميقة موضعية عند الأضراس السفلية.']],
    [['Smoker', 'Smoker; advised to stop smoking.'], ['مدخن', 'المريض مدخن، ونُصح بالإقلاع عن التدخين.']],
    [['Improved', 'Improved since the last exam; less bleeding.'], ['تحسن', 'تحسن منذ الفحص السابق، ونزيف أقل.']],
    [['Furcation involvement', 'Furcation involvement on the lower first molars.'], ['إصابة مفترق الجذور', 'إصابة مفترق الجذور في الأضراس الأولى السفلية.']],
    [['Refer to a periodontist', 'Refer to a periodontist for further treatment.'], ['إحالة لأخصائي اللثة', 'إحالة إلى أخصائي اللثة لمزيد من العلاج.']],
    [['Recall in three months', 'Periodontal recall in three months.'], ['مراجعة بعد ثلاثة أشهر', 'مراجعة اللثة بعد ثلاثة أشهر.']],
  ],
  derm_notes: [
    [['Stable naevus', 'Stable naevus, no change since the last visit.'], ['شامة مستقرة', 'شامة مستقرة، لا تغيير منذ الزيارة السابقة.']],
    [['Irregular border', 'Irregular border and varied colour; dermoscopy recommended.'], ['حدود غير منتظمة', 'حدود غير منتظمة وألوان متعددة، ويُنصح بالفحص بالمنظار الجلدي.']],
    [['Itchy lesion', 'Itchy lesion for two weeks.'], ['حكة', 'آفة مصحوبة بحكة منذ أسبوعين.']],
    [['Sun protection advised', 'Sun protection advised.'], ['الوقاية من الشمس', 'نُصح المريض بالوقاية من الشمس.']],
    [['Photograph for follow-up', 'Photograph taken for follow-up.'], ['صورة للمتابعة', 'التُقطت صورة للمتابعة.']],
    [['Biopsy advised', 'Biopsy advised to confirm the diagnosis.'], ['يُنصح بخزعة', 'يُنصح بأخذ خزعة لتأكيد التشخيص.']],
    [['Healing well', 'The treated area is healing well.'], ['التئام جيد', 'المنطقة المعالجة تلتئم بشكل جيد.']],
  ],
  document_notes: [
    [['Panoramic X-ray', 'Panoramic X-ray before treatment.'], ['أشعة بانورامية', 'صورة أشعة بانورامية قبل العلاج.']],
    [['X-ray after root canal', 'Periapical X-ray after the root canal filling.'], ['أشعة بعد علاج العصب', 'صورة أشعة حول الذروة بعد حشو العصب.']],
    [['Signed consent', 'Signed treatment consent form.'], ['إقرار موقع', 'نموذج موافقة على العلاج موقع من المريض.']],
    [['Laboratory report', 'Laboratory report.'], ['تقرير المختبر', 'تقرير المختبر.']],
    [['Referral letter', 'Referral letter from another clinic.'], ['خطاب إحالة', 'خطاب إحالة من عيادة أخرى.']],
    [['Intraoral photographs', 'Intraoral photographs before treatment.'], ['صور داخل الفم', 'صور داخل الفم قبل العلاج.']],
    [['Insurance approval', 'Insurance approval letter.'], ['موافقة التأمين', 'خطاب موافقة شركة التأمين.']],
  ],
  message_text: [
    [['Results ready', 'Your results are ready. Please contact the clinic.'], ['النتائج جاهزة', 'نتائجك جاهزة، يرجى التواصل مع العيادة.']],
    [['Lab work arrived', 'Your crown has arrived from the lab. Please call us to book the fitting.'], ['وصول التركيبة', 'وصلت تركيبتك من المختبر، يرجى الاتصال بنا لحجز موعد التركيب.']],
    [['After treatment', 'We hope you are feeling well after your treatment. Call us if you have any questions.'], ['الاطمئنان بعد العلاج', 'نتمنى أن تكون بخير بعد العلاج، تواصل معنا إذا كان لديك أي استفسار.']],
    [['Clinic closed', 'The clinic will be closed on the holiday; we reopen on the next working day.'], ['إغلاق العيادة', 'ستكون العيادة مغلقة يوم العطلة، ونعود للعمل في يوم العمل التالي.']],
    [['Bring your documents', 'Please bring your ID and insurance card to your next visit.'], ['إحضار المستندات', 'يرجى إحضار الهوية وبطاقة التأمين في زيارتك القادمة.']],
    [['Choose another time', 'Your doctor is not available at your appointment time. Please call us to choose another time.'], ['اختيار وقت آخر', 'الطبيب غير متاح في وقت موعدك، يرجى الاتصال بنا لاختيار وقت آخر.']],
    [['After an extraction', 'Please avoid hot drinks for 24 hours after the extraction.'], ['بعد الخلع', 'يرجى تجنب المشروبات الساخنة لمدة ٢٤ ساعة بعد الخلع.']],
  ],
  billing_notes: [
    [['Paid in cash', 'Paid in cash at the desk.'], ['دفع نقدي', 'تم الدفع نقدًا في الاستقبال.']],
    [['Bank transfer', 'Paid by bank transfer; the reference is kept with the receipt.'], ['تحويل بنكي', 'تم الدفع بتحويل بنكي، والمرجع محفوظ مع الإيصال.']],
    [['Discount approved', 'Discount approved by the clinic manager.'], ['خصم معتمد', 'الخصم معتمد من مدير العيادة.']],
    [['Entered in error', 'Invoice entered in error.'], ['إدخال بالخطأ', 'تم إدخال الفاتورة بالخطأ.']],
    [['Insurance rejected', 'Rejected by the insurance company; the patient pays the balance.'], ['رفض التأمين', 'رفضت شركة التأمين المطالبة، ويدفع المريض المبلغ المتبقي.']],
    [['Procedure not done', 'Refunded because the procedure was not done.'], ['إجراء لم يُنفذ', 'تم الاسترداد لأن الإجراء لم يُنفذ.']],
    [['Free follow-up visit', 'Free follow-up visit within the clinic\'s follow-up period.'], ['مراجعة مجانية', 'زيارة مراجعة مجانية ضمن فترة المراجعة في العيادة.']],
  ],
  // 053 (MVP v1.51 §28): a prescription line's directions and a prescription's notes (clinical wording reviewed with the drug list).
  prescription_instructions: [
    [['After food', 'Take after food.'], ['بعد الأكل', 'بعد الأكل.']],
    [['Complete the course', 'Complete the full course, even if you feel better.'], ['أكمل الكورس', 'أكمل الكورس كاملًا حتى لو تحسنت.']],
    [['Rinse and spit', 'Rinse for 30 seconds, then spit out; do not swallow.'], ['مضمضة دون بلع', 'مضمضة لمدة ٣٠ ثانية ثم البصق دون البلع.']],
    [['No food after rinsing', 'Nothing to eat or drink for 30 minutes after using it.'], ['لا أكل بعده', 'لا تأكل ولا تشرب لمدة ٣٠ دقيقة بعد استعماله.']],
    [['When needed for pain', 'Only when needed for pain, at least four hours apart.'], ['عند اللزوم للألم', 'عند اللزوم للألم فقط، بفاصل أربع ساعات على الأقل.']],
    [['No alcohol', 'No alcohol during the course and for 48 hours after.'], ['لا كحول', 'لا كحول أثناء العلاج وحتى ٤٨ ساعة بعده.']],
    [['Apply to the sore area', 'Apply a thin layer to the sore area after meals and at bedtime.'], ['يوضع على المنطقة', 'يوضع بطبقة رقيقة على المنطقة المؤلمة بعد الوجبات وقبل النوم.']],
  ],
  prescription_notes: [
    [['Cold compresses', 'Cold compresses on the face for the first day after the extraction.'], ['كمادات باردة', 'كمادات باردة على الوجه في اليوم الأول بعد الخلع.']],
    [['Warm salt water', 'Warm salt-water rinses from the day after the extraction.'], ['ماء دافئ وملح', 'مضمضة بماء دافئ وملح ابتداءً من اليوم التالي للخلع.']],
    [['Return if swelling', 'Return to the clinic if the swelling or the pain increases.'], ['المراجعة عند التورم', 'راجع العيادة إذا زاد التورم أو الألم.']],
    [['Soft diet', 'Soft food and no chewing on the treated side for 24 hours.'], ['طعام لين', 'طعام لين وعدم المضغ على الجهة المعالجة لمدة ٢٤ ساعة.']],
    [['No smoking', 'No smoking for at least 72 hours.'], ['عدم التدخين', 'عدم التدخين لمدة ٧٢ ساعة على الأقل.']],
    [['Follow-up visit', 'Follow-up visit after the course ends.'], ['زيارة متابعة', 'زيارة متابعة بعد انتهاء الكورس.']],
  ],
};

const LANGUAGES = ['en', 'ar'] as const;

export const TEXT_SUGGESTION_SEED: readonly TextSuggestionSeed[] = (Object.entries(SETS) as Array<[TextSuggestionContext, readonly Pair[]]>).flatMap(
  ([context, pairs]) =>
    pairs.flatMap((pair, index) => {
      const number = String(index + 1).padStart(2, '0');
      return LANGUAGES.map((language, at) => ({
        seed_key: `${context}.${number}.${language}`,
        context,
        language,
        title: pair[at][0],
        body: pair[at][1],
        sort_order: (index + 1) * 10,
      }));
    }),
);
