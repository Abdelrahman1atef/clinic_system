/** Country-specific clinic templates for non-statutory medical rest recommendations. */
export interface MedicalRestTemplate {
  id: string;
  country: 'EG' | 'SA';
  document_type: 'medical_rest_recommendation';
  layout: 'standard' | 'compact';
  title_en: string;
  title_ar: string;
  purpose_en: string;
  purpose_ar: string;
  required_fields_en: string[];
  required_fields_ar: string[];
  use_notes_en: string;
  use_notes_ar: string;
  wording_en: string;
  wording_ar: string;
  sections: { patient: true; recommendation_period: true; treating_clinician: true };
}

const sections = { patient: true, recommendation_period: true, treating_clinician: true } as const;

export const MEDICAL_REST_TEMPLATES: readonly MedicalRestTemplate[] = [
  {
    id: 'EG_MEDICAL_REST_RECOMMENDATION_V1', country: 'EG', document_type: 'medical_rest_recommendation', layout: 'standard',
    title_en: 'Egypt · Medical rest recommendation', title_ar: 'مصر · توصية بالراحة الطبية',
    purpose_en: 'Record the treating clinician’s recommendation that the patient rest for a stated period.',
    purpose_ar: 'تسجيل توصية الطبيب المعالج براحة المريض خلال فترة محددة.',
    required_fields_en: ['Patient name', 'Inclusive rest period', 'Treating clinician name and licence'],
    required_fields_ar: ['اسم المريض', 'فترة الراحة شاملة يومي البداية والنهاية', 'اسم الطبيب المعالج ورقم ترخيصه'],
    use_notes_en: 'A clinic-issued recommendation is not by itself proof of statutory sick leave. Applicable Egyptian rules refer to designated treatment facilities; verify the facility’s authority and any required process before relying on it for statutory purposes.',
    use_notes_ar: 'التوصية الصادرة من العيادة لا تُعد بذاتها إثباتاً لإجازة مرضية قانونية. تشير القواعد المصرية ذات الصلة إلى جهات علاج محددة؛ يجب التحقق من صفة جهة العلاج والإجراءات المطلوبة قبل استخدامها لأغراض قانونية.',
    wording_en: 'The treating clinician recommends rest for the period shown.',
    wording_ar: 'يوصي الطبيب المعالج بالراحة خلال الفترة الموضحة.', sections,
  },
  {
    id: 'EG_MEDICAL_REST_PATIENT_COPY_V1', country: 'EG', document_type: 'medical_rest_recommendation', layout: 'compact',
    title_en: 'Egypt · Patient copy', title_ar: 'مصر · نسخة المريض',
    purpose_en: 'A concise patient handover layout for the same non-statutory rest recommendation.',
    purpose_ar: 'تنسيق مختصر لتسليم المريض توصية الراحة غير القانونية نفسها.',
    required_fields_en: ['Patient name', 'Inclusive rest period', 'Treating clinician name and licence'],
    required_fields_ar: ['اسم المريض', 'فترة الراحة شاملة يومي البداية والنهاية', 'اسم الطبيب المعالج ورقم ترخيصه'],
    use_notes_en: 'This is still an ordinary clinic recommendation, not proof of statutory sick leave. Egyptian rules refer to designated treatment facilities; verify authority and process before statutory use.',
    use_notes_ar: 'تظل هذه توصية عادية من العيادة وليست إثباتاً لإجازة مرضية قانونية. تشير القواعد المصرية إلى جهات علاج محددة؛ تحقق من الصفة والإجراءات قبل الاستخدام القانوني.',
    wording_en: 'This patient copy records the treating clinician’s recommendation to rest for the period shown.',
    wording_ar: 'تسجل نسخة المريض توصية الطبيب المعالج بالراحة خلال الفترة الموضحة.', sections,
  },
  {
    id: 'SA_MEDICAL_REST_RECOMMENDATION_V1', country: 'SA', document_type: 'medical_rest_recommendation', layout: 'standard',
    title_en: 'Saudi Arabia · Medical rest recommendation', title_ar: 'السعودية · توصية بالراحة الطبية',
    purpose_en: 'Record the treating clinician’s recommendation that the patient rest for a stated period.',
    purpose_ar: 'تسجيل توصية الطبيب المعالج براحة المريض خلال فترة محددة.',
    required_fields_en: ['Patient name', 'Inclusive rest period', 'Treating clinician name and licence'],
    required_fields_ar: ['اسم المريض', 'فترة الراحة شاملة يومي البداية والنهاية', 'اسم الطبيب المعالج ورقم ترخيصه'],
    use_notes_en: 'This clinic document is a recommendation, not an officially authorized sick-leave certificate. The Ministry of Health identifies Sehhaty as the regular sick-leave route; do not present this template as statutory leave.',
    use_notes_ar: 'هذه الوثيقة توصية من العيادة وليست شهادة إجازة مرضية معتمدة رسمياً. تحدد وزارة الصحة صحتي كالمسار المعتاد للإجازات المرضية؛ لا تُقدّم هذا النموذج على أنه إجازة قانونية.',
    wording_en: 'The treating clinician recommends rest for the period shown.',
    wording_ar: 'يوصي الطبيب المعالج بالراحة خلال الفترة الموضحة.', sections,
  },
  {
    id: 'SA_MEDICAL_REST_PATIENT_COPY_V1', country: 'SA', document_type: 'medical_rest_recommendation', layout: 'compact',
    title_en: 'Saudi Arabia · Patient copy', title_ar: 'السعودية · نسخة المريض',
    purpose_en: 'A concise patient handover layout for the same non-statutory rest recommendation.',
    purpose_ar: 'تنسيق مختصر لتسليم المريض توصية الراحة غير القانونية نفسها.',
    required_fields_en: ['Patient name', 'Inclusive rest period', 'Treating clinician name and licence'],
    required_fields_ar: ['اسم المريض', 'فترة الراحة شاملة يومي البداية والنهاية', 'اسم الطبيب المعالج ورقم ترخيصه'],
    use_notes_en: 'This remains a clinic recommendation, not an officially authorized sick-leave certificate. The Ministry of Health identifies Sehhaty as the regular sick-leave route.',
    use_notes_ar: 'تظل هذه توصية من العيادة وليست شهادة إجازة مرضية معتمدة رسمياً. تحدد وزارة الصحة صحتي كالمسار المعتاد للإجازات المرضية.',
    wording_en: 'This patient copy records the treating clinician’s recommendation to rest for the period shown.',
    wording_ar: 'تسجل نسخة المريض توصية الطبيب المعالج بالراحة خلال الفترة الموضحة.', sections,
  },
];

export const medicalRestTemplate = (id: string | null | undefined, country?: string | null) =>
  MEDICAL_REST_TEMPLATES.find((template) => template.id === id && template.country === country) ?? null;

export const medicalRestTemplatesFor = (country?: string | null) =>
  MEDICAL_REST_TEMPLATES.filter((template) => template.country === country);
