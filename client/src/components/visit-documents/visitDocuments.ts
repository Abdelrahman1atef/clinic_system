import type { VisitDocumentTemplate } from '../../api/visit-documents';

/**
 * v1.63.14 (MVP §29 VD5, VD10, VD12): the rules of the visit documents' dialogs as data - the mirror of the server's limits and of the menu's grants.
 * The clinic's country-specific recommendation is exposed on visit rows when the reader can access visit documents.
 */

export type DocumentKind = 'review_notice' | 'medical_report' | 'detailed_report' | 'medical_rest_recommendation';

/** VD5: the doctor's text of a medical report, per language (the server's BODY_MIN / BODY_MAX). */
export const BODY_MIN = 20;
export const BODY_MAX = 4000;
/** VD11: a cancel or correct reason. */
export const REASON_MIN = 3;
export const REASON_MAX = 300;
/** VD10: the detailed report embeds at most this many ticked images. */
export const MAX_IMAGES = 10;
/** VD7: a wording template's text. */
export const TEMPLATE_MAX = 4000;

export type CanFn = (resource: string, action: string) => boolean;

/** VD12: the Documents button is for holders of Visit Documents Read or Print. */
export const canUseDocumentsMenu = (can: CanFn): boolean => can('visit_documents', 'read') || can('visit_documents', 'print');

/** VD12: the menu's items in order - the review notice needs Print, the medical report Read or Print, the detailed report Encounters Read. */
export const documentsMenuItems = (can: CanFn, restAvailable = false): DocumentKind[] => {
  if (!canUseDocumentsMenu(can)) return [];
  const items: DocumentKind[] = [];
  if (can('visit_documents', 'print')) items.push('review_notice');
  items.push('medical_report');
  if (restAvailable && can('visit_documents', 'read')) items.push('medical_rest_recommendation');
  if (can('encounters', 'read')) items.push('detailed_report');
  return items;
};

/** The trimmed length the server counts. */
export const bodyLength = (text: string): number => text.trim().length;

export type BodyProblem = 'too_short' | 'too_long' | null;

/** One language's text: empty is fine (the other may carry it), 1-19 characters is too short, over 4000 too long. */
export const bodyProblem = (text: string): BodyProblem => {
  const length = bodyLength(text);
  if (length === 0) return null;
  if (length < BODY_MIN) return 'too_short';
  return length > BODY_MAX ? 'too_long' : null;
};

/** At least one language must be written, and neither may be out of range. */
export const canIssueBody = (en: string, ar: string): boolean => (bodyLength(en) > 0 || bodyLength(ar) > 0) && bodyProblem(en) === null && bodyProblem(ar) === null;

/** VD7: the placeholders of a template, `statement` only in the medical report's. */
export const TEMPLATE_PLACEHOLDERS = ['patient_name', 'patient_id', 'doctor_name', 'clinic_name', 'date', 'follow_up_date', 'statement'] as const;
export type TemplatePlaceholder = (typeof TEMPLATE_PLACEHOLDERS)[number];

export const placeholdersFor = (kind: VisitDocumentTemplate['kind']): TemplatePlaceholder[] =>
  TEMPLATE_PLACEHOLDERS.filter((name) => kind === 'medical_report' || name !== 'statement');

/** The live preview of a wording: known placeholders filled from the sample values, unknown ones left out (the server does the same). */
export const renderSample = (template: string, values: Partial<Record<TemplatePlaceholder, string>>): string =>
  template
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_match, name: string) => ((TEMPLATE_PLACEHOLDERS as readonly string[]).includes(name) ? (values[name as TemplatePlaceholder] ?? '').trim() : ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
