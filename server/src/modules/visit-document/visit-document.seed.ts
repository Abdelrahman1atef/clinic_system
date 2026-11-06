import type { TemplateKind } from './visit-document.constants';

/**
 * v1.63.14 (MVP §29 VD7): the neutral, factual starting wording of the two templates. Inserted once per organisation (insert-only), never confirmed: until the Owner confirms
 * the medical report's wording every report carries the *Sample - wording not confirmed* mark. Nothing here grants leave, certifies fitness or names a ministry.
 */
export const SEED_WORDING: Record<TemplateKind, { body_en: string; body_ar: string }> = {
  medical_report: {
    body_en: 'This report concerns {{patient_name}}, who was examined at {{clinic_name}} on {{date}} by {{doctor_name}}.\n\n{{statement}}\n\nThis report states what was found and done at the examination only.',
    body_ar: 'يتعلق هذا التقرير بالمريض {{patient_name}} الذي فُحص في {{clinic_name}} بتاريخ {{date}} لدى {{doctor_name}}.\n\n{{statement}}\n\nيبيّن هذا التقرير ما وُجد وما أُجري عند الفحص فقط.',
  },
  review_notice: {
    body_en: 'Dear {{patient_name}}, you are kindly asked to attend {{clinic_name}} for a review visit with {{doctor_name}} on {{follow_up_date}}.\n\nPlease bring this notice with you.',
    body_ar: 'عزيزي المريض {{patient_name}}، نرجو حضورك إلى {{clinic_name}} لزيارة المراجعة لدى {{doctor_name}} بتاريخ {{follow_up_date}}.\n\nنرجو إحضار هذا الإشعار معك.',
  },
};
