import api from './client';
import type { DoseFrequency, DoseUnit, DrugForm } from '../components/prescriptions/dose';
import type { PregnancyAdvice } from '../components/prescriptions/safety';
import type { DrugRoute } from './prescriptions';

/** 053 (MVP v1.51 §28 RX12–RX13): the clinic's drug list — the prescriber's search and most used, the administration list. */

export interface Drug {
  id: string;
  seed_key: string | null;
  generic_name: string;
  generic_name_ar: string | null;
  brand_names: string[];
  form: DrugForm;
  route: DrugRoute;
  strength: string;
  strength_mg: number | null;
  strength_per_ml: number | null;
  atc_code: string | null;
  default_dose: number | null;
  dose_unit: DoseUnit | null;
  default_frequency: DoseFrequency | null;
  default_duration_days: number | null;
  default_instructions_en: string | null;
  default_instructions_ar: string | null;
  max_daily_mg_adult: number | null;
  min_age_years: number | null;
  paed_mg_per_kg_dose_min: number | null;
  paed_mg_per_kg_dose_max: number | null;
  paed_max_mg_per_kg_day: number | null;
  paed_max_single_mg: number | null;
  safety_classes: string[];
  pregnancy: PregnancyAdvice;
  controlled: boolean;
  is_system: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type DrugInput = Partial<Omit<Drug, 'id' | 'seed_key' | 'is_system' | 'is_active' | 'created_at' | 'updated_at'>>;

export type DrugStatus = 'active' | 'inactive' | 'all';

export interface DrugList {
  items: Drug[];
  total: number;
  page: number;
  limit: number;
}

const clean = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null));

export const drugCatalogApi = {
  /** Up to 20 offerable entries matching `q` (active, never controlled). */
  search: async (q: string): Promise<Drug[]> => (await api.get<{ items: Drug[] }>('/drug-catalog', { params: clean({ q }) })).data.items,
  /** RX13: the ten most used entries of the last 180 days (filled up for a new clinic). */
  mostUsed: async (): Promise<Drug[]> => (await api.get<{ items: Drug[] }>('/drug-catalog')).data.items,
  /** The administration list (Drug Catalog Write). */
  list: async (query: { q?: string; status?: DrugStatus; page?: number; limit?: number } = {}): Promise<DrugList> =>
    (await api.get<DrugList>('/drug-catalog', { params: { all: true, ...clean(query) } })).data,
  create: async (input: DrugInput): Promise<Drug> => (await api.post<Drug>('/drug-catalog', input)).data,
  update: async (id: string, input: DrugInput): Promise<Drug> => (await api.put<Drug>(`/drug-catalog/${id}`, input)).data,
  activate: async (id: string): Promise<Drug> => (await api.post<Drug>(`/drug-catalog/${id}/activate`, {})).data,
  deactivate: async (id: string): Promise<Drug> => (await api.post<Drug>(`/drug-catalog/${id}/deactivate`, {})).data,
};
