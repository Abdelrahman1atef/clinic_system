import api from './client';
import type { DoseFrequency, DoseUnit, DrugForm } from '../components/prescriptions/dose';
import type { DrugRoute } from './prescriptions';

/**
 * 053 phase 1b (MVP v1.51 §28 RX18): favourite prescription sets — the visit's chips (the caller's own and the clinic's, those
 * naming the visit's diagnosis codes first), *Save as my set*, and the clinic-wide sets of Administration (Drug Catalog Write).
 */

export type SetScope = 'personal' | 'clinic';

/** One line as a set keeps it: a catalogue entry (by id, or a starter's seed key) or a typed drug, and its regimen. */
export interface SetItemInput {
  drug_catalog_item_id?: string | null;
  drug_seed_key?: string | null;
  generic_name?: string | null;
  generic_name_ar?: string | null;
  form?: DrugForm | null;
  strength?: string | null;
  route?: DrugRoute | null;
  dose?: number | null;
  dose_unit?: DoseUnit | null;
  frequency?: DoseFrequency | null;
  duration_days?: number | null;
  prn?: boolean;
  prn_reason?: string | null;
  mg_per_kg?: number | null;
  instructions_en?: string | null;
  instructions_ar?: string | null;
}

/** A line as the server answers it: named as the catalogue names it now, and why it cannot be used (if so). */
export interface SetItem extends SetItemInput {
  position: number;
  generic_name: string;
  generic_name_ar: string | null;
  strength: string | null;
  form: DrugForm | null;
  drug_catalog_item_id: string | null;
  unavailable: 'inactive' | 'controlled' | 'missing' | null;
}

export interface PrescriptionSet {
  id: string;
  scope: SetScope;
  owner_user_id: string | null;
  name: string | null;
  name_ar: string | null;
  diagnosis_codes: string[];
  seed_key: string | null;
  position: number;
  is_active: boolean;
  /** RX18: the set names one of the visit's diagnosis codes (it comes first). */
  matches: boolean;
  items: SetItem[];
  created_at: string;
  updated_at: string;
}

export interface SetInput {
  scope?: SetScope;
  name?: string | null;
  name_ar?: string | null;
  diagnosis_codes?: string[];
  items?: SetItemInput[];
  position?: number;
  is_active?: boolean;
}

/** The set's name in the reader's language (the other one when it has none). */
export const setName = (set: Pick<PrescriptionSet, 'name' | 'name_ar'>, arabic: boolean): string => (arabic ? set.name_ar || set.name : set.name || set.name_ar) ?? '';

export const prescriptionSetsApi = {
  /** The caller's usable sets, in the visit's order (matching codes, then personal, then clinic-wide). */
  forVisit: async (encounterId?: string): Promise<PrescriptionSet[]> =>
    (await api.get<PrescriptionSet[]>('/prescription-sets', { params: encounterId ? { encounter_id: encounterId } : {} })).data,
  /** The clinic-wide sets, switched-off ones too (Drug Catalog Write). */
  manage: async (): Promise<PrescriptionSet[]> => (await api.get<PrescriptionSet[]>('/prescription-sets/manage')).data,
  create: async (input: SetInput): Promise<PrescriptionSet> => (await api.post<PrescriptionSet>('/prescription-sets', input)).data,
  update: async (id: string, input: SetInput): Promise<PrescriptionSet> => (await api.put<PrescriptionSet>(`/prescription-sets/${id}`, input)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`/prescription-sets/${id}`);
  },
};
