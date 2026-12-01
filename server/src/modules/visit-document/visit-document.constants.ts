/**
 * MVP §29: medical reports and country-specific non-statutory rest recommendations are issued documents.
 * Review notices and detailed reports are rendered from the visit.
 */
export const ENTITY_TYPE = 'visit_document';
export const TEMPLATE_ENTITY_TYPE = 'visit_document_template';

/** The kinds that are issued (numbered, signed, immutable). */
export const REST_KIND = 'medical_rest_recommendation';
export const DOCUMENT_KINDS = ['medical_report', REST_KIND] as const;
export const REST_FIXED_LINE = {
  en: 'The treating clinician recommends rest for the period shown. This document does not grant statutory sick leave or determine entitlement to sick pay.',
  ar: 'يوصي الطبيب المعالج بالراحة خلال الفترة الموضحة. هذه الوثيقة لا تمنح إجازة مرضية قانونية ولا تحدد استحقاق الأجر عنها.',
};
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** The kinds of wording template. */
export const TEMPLATE_KINDS = ['medical_report', 'review_notice'] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

/** VD7: a template's placeholders. `{{statement}}` is where the doctor's own text of a medical report goes (the medical report template must hold it). */
export const PLACEHOLDERS = ['patient_name', 'patient_id', 'doctor_name', 'clinic_name', 'date', 'follow_up_date', 'statement'] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];
export const STATEMENT_PLACEHOLDER = '{{statement}}';

/** VD5: the doctor's text of a medical report - Arabic, English or both (at least one), 20-4000 characters each. */
export const BODY_MIN = 20;
export const BODY_MAX = 4000;
/** VD7: a template's text. */
export const TEMPLATE_MAX = 4000;
/** VD11: cancel and correct reasons. */
export const REASON_MIN = 3;
export const REASON_MAX = 300;

/** VD7: `MR-YYYY-NNNNN`, yearly per organisation (the year of `issued_at` in the organisation's time zone). */
export const NUMBER_PREFIX = 'MR-';
export const SEQUENCE_BASE = 'visit_document:MR';
export const NUMBER_WIDTH = 5;

/** VD5: printed on every medical report in both languages, never part of the template and never editable - a medical report can never serve as a sick leave. */
export const NOT_A_SICK_LEAVE_EN = 'This is a medical report. It is not a sick leave and does not grant leave from work.';
export const NOT_A_SICK_LEAVE_AR = 'هذا تقرير طبي وليس إجازة مرضية ولا يمنح إجازة من العمل.';

/** VD10: the detailed report embeds the images the doctor ticks - at most this many, each under this size; other file types are listed by name. */
export const MAX_EMBEDDED_IMAGES = 10;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const EMBEDDABLE_MIME_TYPES = ['image/jpeg', 'image/png'] as const;
