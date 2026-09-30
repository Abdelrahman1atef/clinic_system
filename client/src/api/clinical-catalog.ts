import api from './client';
import type { ToothConditionType, ToothStatus } from './dental';
import type { FindingKind } from './encounters';

export type CatalogCodeSystem = 'icd10_cm' | 'local';

export interface CatalogItem {
  id: string;
  kind: FindingKind;
  code_system: CatalogCodeSystem;
  code: string | null;
  name: string;
  name_ar: string;
  synonyms: string[];
  dental_condition: ToothConditionType | null;
  tooth_status: ToothStatus | null;
  is_system: boolean;
  is_active: boolean;
}

export interface CatalogListQuery {
  q?: string;
  kind?: FindingKind;
  /** `inactive` and `all` are honoured by the API only for clinical_catalog:write holders. */
  status?: 'active' | 'inactive' | 'all';
  include_inactive?: boolean;
  page?: number;
  limit?: number;
}

export interface CatalogListResult {
  items: CatalogItem[];
  total: number;
  page: number;
  limit: number;
}

export interface CatalogInput {
  kind: FindingKind;
  code_system?: CatalogCodeSystem;
  code?: string | null;
  name: string;
  name_ar: string;
  synonyms?: string[];
  dental_condition?: ToothConditionType | null;
  tooth_status?: ToothStatus | null;
}

const clean = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null));

/** At most 20 active items matching `q` (code prefix first) — the visit page's search box. */
export const search = async (q: string, kind?: FindingKind): Promise<CatalogItem[]> =>
  (await api.get<{ items: CatalogItem[] }>('/clinical-catalog', { params: clean({ q, kind }) })).data.items;

/** The organisation's 10 most used active items of a kind over the last 90 days (empty `q`). */
export const mostUsed = async (kind?: FindingKind): Promise<CatalogItem[]> =>
  (await api.get<{ items: CatalogItem[] }>('/clinical-catalog', { params: clean({ kind }) })).data.items;

/** Paginated admin listing (`all=true`). */
export const list = async (query: CatalogListQuery = {}): Promise<CatalogListResult> =>
  (await api.get<CatalogListResult>('/clinical-catalog', { params: { all: true, ...clean({ ...query }) } })).data;

export const create = async (input: CatalogInput): Promise<CatalogItem> => (await api.post<CatalogItem>('/clinical-catalog', input)).data;

export const update = async (id: string, input: Partial<CatalogInput>): Promise<CatalogItem> =>
  (await api.put<CatalogItem>(`/clinical-catalog/${id}`, input)).data;

export const deactivate = async (id: string): Promise<CatalogItem> => (await api.post<CatalogItem>(`/clinical-catalog/${id}/deactivate`, {})).data;

export const activate = async (id: string): Promise<CatalogItem> => (await api.post<CatalogItem>(`/clinical-catalog/${id}/activate`, {})).data;
