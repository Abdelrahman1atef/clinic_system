import api from './client';

/**
 * 040 (MVP v1.36 §3 S1): the kinds of field a suggestion is for — mirror of the server's `TextSuggestionContext` enum
 * (`server/prisma/schema.prisma`), in the order the administration page lists them.
 */
export const TEXT_SUGGESTION_CONTEXTS = [
  'chief_complaint', 'clinical_notes', 'examination_notes', 'follow_up_notes', 'procedure_notes', 'plan_notes', 'intake_note',
  'appointment_notes', 'cancellation_reason', 'perio_notes', 'derm_notes', 'document_notes', 'message_text', 'billing_notes',
  // 053 (MVP v1.51 §28): a prescription line's directions and a prescription's notes.
  'prescription_instructions', 'prescription_notes',
] as const;
export type TextSuggestionContext = (typeof TEXT_SUGGESTION_CONTEXTS)[number];

export type TextSuggestionLanguage = 'ar' | 'en';
/** `clinic` = everyone's (Text Suggestions Write maintains it), `mine` = the signed-in user's own (S6). */
export type TextSuggestionScope = 'clinic' | 'mine';

export interface TextSuggestion {
  id: string;
  context: TextSuggestionContext;
  language: TextSuggestionLanguage;
  title: string;
  body: string;
  sort_order: number;
  is_active: boolean;
  scope: TextSuggestionScope;
}

export interface TextSuggestionInput {
  context: TextSuggestionContext;
  language: TextSuggestionLanguage;
  title: string;
  body: string;
  scope: TextSuggestionScope;
}

export type TextSuggestionPatch = Partial<Pick<TextSuggestion, 'context' | 'language' | 'title' | 'body' | 'sort_order' | 'is_active'>>;

/** The active clinic suggestions of the kind of field and the user's own (clinic first, in order) — the dialog's list. */
export const list = async (context: TextSuggestionContext): Promise<TextSuggestion[]> =>
  (await api.get<{ items: TextSuggestion[] }>('/text-suggestions', { params: { context } })).data.items;

/** The clinic-wide suggestions, switched-off ones included (Text Suggestions Write). */
export const manage = async (context?: TextSuggestionContext): Promise<TextSuggestion[]> =>
  (await api.get<{ items: TextSuggestion[] }>('/text-suggestions/manage', { params: context ? { context } : {} })).data.items;

export const create = async (input: TextSuggestionInput): Promise<TextSuggestion> =>
  (await api.post<TextSuggestion>('/text-suggestions', input)).data;

export const update = async (id: string, patch: TextSuggestionPatch): Promise<TextSuggestion> =>
  (await api.put<TextSuggestion>(`/text-suggestions/${id}`, patch)).data;

export const remove = async (id: string): Promise<void> => {
  await api.delete(`/text-suggestions/${id}`);
};
