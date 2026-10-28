/**
 * Suggestions for the patient's medical-history lists. Entries are stored bilingually, "English / العربية", the same
 * form the clinical findings use for chronic conditions (017 research R4), so either language finds them.
 */
const pair = (en: string, ar: string) => `${en} / ${ar}`;

export const ALLERGY_OPTIONS = [
  pair('Penicillin', 'البنسلين'), pair('Amoxicillin', 'الأموكسيسيلين'), pair('Sulfa drugs', 'أدوية السلفا'), pair('Aspirin', 'الأسبرين'),
  pair('Ibuprofen', 'الإيبوبروفين'), pair('Codeine', 'الكودايين'), pair('Local anesthetic (lidocaine)', 'المخدر الموضعي (ليدوكايين)'),
  pair('Latex', 'اللاتكس'), pair('Iodine', 'اليود'), pair('Nickel', 'النيكل'), pair('Acrylic / methacrylate', 'الأكريليك / الميثاكريلات'),
  pair('Eugenol', 'اليوجينول'), pair('Nuts', 'المكسرات'), pair('Seafood', 'المأكولات البحرية'), pair('Eggs', 'البيض'), pair('Pollen / dust', 'حبوب اللقاح / الغبار'),
];

export const CHRONIC_OPTIONS = [
  pair('Diabetes mellitus', 'داء السكري'), pair('Hypertension', 'ارتفاع ضغط الدم'), pair('Heart disease', 'أمراض القلب'), pair('Asthma', 'الربو'),
  pair('Bleeding disorder', 'اضطراب النزف'), pair('Chronic kidney disease', 'مرض الكلى المزمن'), pair('Liver disease', 'أمراض الكبد'),
  pair('Hypothyroidism', 'قصور الغدة الدرقية'), pair('Epilepsy', 'الصرع'), pair('Osteoporosis', 'هشاشة العظام'), pair('Rheumatoid arthritis', 'التهاب المفاصل الروماتويدي'),
  pair('Anemia', 'فقر الدم'), pair('Hepatitis B/C', 'التهاب الكبد B/C'), pair('HIV', 'فيروس نقص المناعة'), pair('Cancer under treatment', 'سرطان تحت العلاج'),
  pair('Pregnancy', 'حمل'), pair('Heart valve / pacemaker', 'صمام قلب / منظم ضربات'),
];

export const MEDICATION_OPTIONS = [
  pair('Aspirin', 'الأسبرين'), pair('Warfarin', 'الوارفارين'), pair('Clopidogrel', 'كلوبيدوجريل'), pair('Metformin', 'الميتفورمين'), pair('Insulin', 'الإنسولين'),
  pair('Amlodipine', 'أملوديبين'), pair('Lisinopril', 'ليسينوبريل'), pair('Atorvastatin', 'أتورفاستاتين'), pair('Levothyroxine', 'ليفوثيروكسين'),
  pair('Salbutamol inhaler', 'بخاخ سالبوتامول'), pair('Prednisolone', 'بريدنيزولون'), pair('Bisphosphonates', 'البايفوسفونيت'), pair('Antibiotics', 'مضادات حيوية'),
  pair('Painkillers (NSAIDs)', 'مسكنات الألم (مضادات الالتهاب)'), pair('Antidepressants', 'مضادات الاكتئاب'), pair('Contraceptive pill', 'حبوب منع الحمل'),
];

export const TAG_OPTIONS = [pair('VIP', 'مميز'), pair('Anxious', 'قلق'), pair('Special needs', 'احتياجات خاصة'), pair('Elderly', 'كبير السن'), pair('Orthodontic', 'تقويم'), pair('Insurance', 'تأمين')];

/**
 * 053 phase 1b (MVP v1.51 §7, §28 RX21): the dated pregnancy flag of a female patient — the prescription checks read it (a
 * pregnancy recorded more than 42 weeks ago asks to be confirmed). The chronic-condition entry "Pregnancy / حمل" above stays
 * for clinics that record it there; the flag is the structured answer.
 */
export const PREGNANCY_STATUSES = ['pregnant', 'breastfeeding'] as const;
