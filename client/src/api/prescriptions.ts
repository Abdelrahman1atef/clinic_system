import api from './client';
import type { DocumentAssetSelection, DocumentAssetSnapshot } from './users';
import type { Message, MessagePreview } from './messages';
import type { DoseFrequency, DoseUnit, DrugForm, QuantityUnit } from '../components/prescriptions/dose';
import type { AllergyStatus, Warning } from '../components/prescriptions/safety';
import type { MessageChannelName } from '../components/messages/placeholders';

export type { AllergyStatus };

/**
 * 053 (MVP v1.51 §28.3): prescriptions drafted and issued in a visit — the visit's list (with the window, the caller's issue
 * rights and the print's letterhead), a draft's create / edit / discard, issue (with the acknowledged high warnings), cancel
 * and *Correct*; the patient's issued and cancelled ones.
 */

export type PrescriptionStatus = 'draft' | 'issued' | 'cancelled';
export type PaymentRoute = 'cash' | 'insurance';
export type DrugRoute = 'oral' | 'oromucosal' | 'topical' | 'sublingual' | 'other';
export type PrintLanguage = 'ar' | 'en';
export type PaperSize = 'a5' | 'a4';

export const DRUG_ROUTES: readonly DrugRoute[] = ['oral', 'oromucosal', 'topical', 'sublingual', 'other'];

export interface PersonName {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface PrescriptionItem {
  id: string;
  position: number;
  drug_catalog_item_id: string | null;
  generic_name: string;
  generic_name_ar: string | null;
  form: DrugForm;
  strength: string | null;
  route: DrugRoute;
  safety_classes: string[];
  dose: number;
  dose_unit: DoseUnit;
  frequency: DoseFrequency;
  prn: boolean;
  prn_reason: string | null;
  duration_days: number | null;
  quantity: number | null;
  quantity_unit: QuantityUnit | null;
  mg_per_kg: number | null;
  instructions_en: string | null;
  instructions_ar: string | null;
  substitution_allowed: boolean;
  indication: string | null;
  /** Phase 1b (RX14): a draft line's catalogue strength and paediatric limits — the child-dose hint (`null` otherwise). */
  limits: DoseLimits | null;
}

/** Phase 1b (RX14): what a child's weight dose is worked out with. */
export interface DoseLimits {
  strength_mg: number | null;
  strength_per_ml: number | null;
  paed_mg_per_kg_dose_min: number | null;
  paed_mg_per_kg_dose_max: number | null;
  paed_max_mg_per_kg_day: number | null;
  paed_max_single_mg: number | null;
}

export interface PrescriptionDiagnosis {
  diagnosis_id: string;
  code: string | null;
  name: string;
  name_ar: string | null;
  /** An issued prescription keeps the copy of a finding removed later. */
  removed: boolean;
}

export interface CoverageSnapshot {
  insurer_id: string | null;
  insurer_name: string | null;
  insurer_name_ar: string | null;
  member_number: string | null;
  policy_number: string | null;
  policy_name: string | null;
  card_expiry: string | null;
}

export interface PrescriberSnapshot {
  assets?: DocumentAssetSnapshot | null;
  id: string;
  name: string;
  name_ar: string | null;
  specialty: string | null;
  license_number: string;
}

export interface SafetyAcknowledgements {
  shown: Warning[];
  acknowledged: string[];
  reason: string | null;
}

export interface Prescription {
  id: string;
  encounter_id: string;
  encounter_number: string;
  patient_id: string;
  branch_id: string;
  status: PrescriptionStatus;
  number: string | null;
  verification_code: string | null;
  issued_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  cancelled_by: PersonName | null;
  supersedes_id: string | null;
  superseded_by_id: string | null;
  payment_route: PaymentRoute;
  coverage_snapshot: CoverageSnapshot | null;
  patient_age_months: number | null;
  weight_kg: number | null;
  weight_on: string | null;
  allergies_snapshot: string[];
  /** Phase 1b (RX21): the allergy status at issue — the print's "None known" / "Not recorded" (`null` before 1b and on drafts). */
  allergy_status_snapshot: AllergyStatus | null;
  prescriber: PersonName | null;
  prescriber_snapshot: PrescriberSnapshot | null;
  print_language: PrintLanguage;
  notes: string | null;
  safety_acknowledgements: SafetyAcknowledgements | null;
  /** §21 Prescriptions 2: the visit was cancelled after this prescription was issued. */
  visit_cancelled: boolean;
  items: PrescriptionItem[];
  diagnoses: PrescriptionDiagnosis[];
  /** RX9: the current warnings of a draft (empty once issued — see `safety_acknowledgements`). */
  warnings: Warning[];
  /** RX2: whether the visit takes drafts, edits, issues and corrections now. */
  in_window: boolean | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** RX15: what the print's letterhead and patient box say. */
export interface Letterhead {
  clinic: { id: string; name: string; name_ar: string | null; license_number: string | null; phone: string | null; paper_size: PaperSize; has_logo: boolean } | null;
  branch: { id: string; name: string; name_ar: string | null; address: string | null; city: string | null; phone: string | null } | null;
  patient: {
    id: string;
    patient_number: string;
    first_name: string;
    last_name: string;
    first_name_ar: string | null;
    last_name_ar: string | null;
    date_of_birth: string | null;
    gender: string | null;
    national_id: string | null;
    national_id_type: string | null;
    /** The patient's allergies now (the panel's line); the print uses the copy taken at issue. */
    allergies: string[];
    /** Phase 1b (RX21): "None known" / "Not recorded" / the list. */
    allergy_status: AllergyStatus;
  } | null;
}

/** Phase 1b (RX14): how a child is dosed in this visit — the age, the latest intake weight, its day and whether it is recent. */
export interface Dosing {
  age_years: number | null;
  child: boolean;
  weight_kg: number | null;
  weight_on: string | null;
  weight_age_days: number | null;
  weight_fresh: boolean;
}

/** Phase 1b (RX20): an issued course still running (the *On course* chip). */
export interface OnCourse {
  number: string;
  generic_name: string;
  /** `YYYY-MM-DD` — the last day of the course. */
  ends_on: string;
}

export interface VisitPrescriptions {
  prescriptions: Prescription[];
  window_open: boolean;
  /** RX3: whether the signed-in member may issue (a provider with a licence number). */
  issuer: { is_provider: boolean; has_license: boolean };
  letterhead: Letterhead;
  /** Phase 1b (RX14): the child's dosing context (age, weight). */
  dosing: Dosing;
  /** Phase 1b (RX20): the patient's courses still running — the visit strip's chip. */
  on_course: OnCourse[];
}

/** Phase 1b (RX18, RX19): a line of a set or a repeat that was not put on the new draft, and why. */
export interface SkippedLine {
  position: number;
  generic_name: string;
  reason: 'inactive' | 'controlled' | 'missing';
}

/** Phase 1b (RX17): the send preview — the message preview, and whether the clinic lacks a template on the channel. */
export type SendPreview = MessagePreview & { template_missing: boolean; prescription: { id: string; number: string | null } };

export interface ItemInput {
  drug_catalog_item_id?: string | null;
  generic_name?: string | null;
  generic_name_ar?: string | null;
  form?: DrugForm | null;
  strength?: string | null;
  route?: DrugRoute | null;
  dose?: number | null;
  dose_unit?: DoseUnit | null;
  frequency?: DoseFrequency | null;
  prn?: boolean;
  prn_reason?: string | null;
  duration_days?: number | null;
  quantity?: number | null;
  quantity_unit?: QuantityUnit | null;
  instructions_en?: string | null;
  instructions_ar?: string | null;
  substitution_allowed?: boolean;
  indication?: string | null;
  /** Phase 1b (RX14): a child's weight dose in mg/kg. */
  mg_per_kg?: number | null;
}

export interface DraftInput {
  items?: ItemInput[];
  diagnosis_ids?: string[];
  payment_route?: PaymentRoute;
  print_language?: PrintLanguage;
  notes?: string | null;
  /** Phase 1b (RX18): a new draft from a set (one source only: lines, a set or a repeat). */
  set_id?: string;
  /** Phase 1b (RX19): a new draft repeating an earlier prescription of the patient. */
  repeat_of?: string;
}

/** RX10: a 409 `warnings_unacknowledged` carries the current list and the keys still to acknowledge. */
export interface UnacknowledgedDetails {
  code: 'warnings_unacknowledged';
  warnings: Warning[];
  missing: string[];
}

export const isUnacknowledged = (details: unknown): details is UnacknowledgedDetails =>
  !!details && typeof details === 'object' && (details as { code?: string }).code === 'warnings_unacknowledged';

/** A line of a saved prescription as the input of an edit (the server copies the catalogue again). */
export const itemInputOf = (item: PrescriptionItem): ItemInput =>
  item.drug_catalog_item_id
    ? {
        drug_catalog_item_id: item.drug_catalog_item_id, dose: item.dose, dose_unit: item.dose_unit, frequency: item.frequency, prn: item.prn,
        prn_reason: item.prn_reason, duration_days: item.duration_days, quantity: item.quantity, quantity_unit: item.quantity_unit,
        instructions_en: item.instructions_en, instructions_ar: item.instructions_ar, substitution_allowed: item.substitution_allowed, indication: item.indication,
        mg_per_kg: item.mg_per_kg,
      }
    : {
        generic_name: item.generic_name, generic_name_ar: item.generic_name_ar, form: item.form, strength: item.strength, route: item.route, dose: item.dose,
        dose_unit: item.dose_unit, frequency: item.frequency, prn: item.prn, prn_reason: item.prn_reason, duration_days: item.duration_days,
        quantity: item.quantity, quantity_unit: item.quantity_unit, instructions_en: item.instructions_en, instructions_ar: item.instructions_ar,
        substitution_allowed: item.substitution_allowed, indication: item.indication,
      };

export const prescriptionsApi = {
  forVisit: async (encounterId: string): Promise<VisitPrescriptions> => (await api.get<VisitPrescriptions>(`/encounters/${encounterId}/prescriptions`)).data,
  forPatient: async (patientId: string): Promise<Prescription[]> => (await api.get<Prescription[]>(`/patients/${patientId}/prescriptions`)).data,
  get: async (id: string): Promise<Prescription & { letterhead: Letterhead }> => (await api.get<Prescription & { letterhead: Letterhead }>(`/prescriptions/${id}`)).data,
  /** A new draft (phase 1b: from a set or a repeat too — `skipped` names the lines that could not go on it). */
  create: async (encounterId: string, input: DraftInput): Promise<Prescription & { skipped?: SkippedLine[] }> =>
    (await api.post<Prescription & { skipped?: SkippedLine[] }>(`/encounters/${encounterId}/prescriptions`, input)).data,
  update: async (id: string, expectedUpdatedAt: string, input: DraftInput): Promise<Prescription> =>
    (await api.put<Prescription>(`/prescriptions/${id}`, { ...input, expected_updated_at: expectedUpdatedAt })).data,
  discard: async (id: string): Promise<void> => {
    await api.delete(`/prescriptions/${id}`);
  },
  issue: async (id: string, input: DocumentAssetSelection & { acknowledged: string[]; ack_reason?: string | null; expected_updated_at?: string }): Promise<Prescription> =>
    (await api.post<Prescription>(`/prescriptions/${id}/issue`, input)).data,
  cancel: async (id: string, reason: string): Promise<Prescription> => (await api.post<Prescription>(`/prescriptions/${id}/cancel`, { reason })).data,
  correct: async (id: string, reason: string): Promise<{ cancelled: Prescription; draft: Prescription }> =>
    (await api.post<{ cancelled: Prescription; draft: Prescription }>(`/prescriptions/${id}/correct`, { reason })).data,
  /** Phase 1b (RX17): the text the patient would get on a channel, and every channel's state (Prescriptions Print + Messages Send). */
  sendPreview: async (id: string, channel: MessageChannelName): Promise<SendPreview> =>
    (await api.post<SendPreview>(`/prescriptions/${id}/send/preview`, { channel })).data,
  /** Phase 1b (RX17): the issued prescription sent to the patient as text (a queued message). */
  send: async (id: string, channel: MessageChannelName): Promise<Message> => (await api.post<Message>(`/prescriptions/${id}/send`, { channel })).data,
};
