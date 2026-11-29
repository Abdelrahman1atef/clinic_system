import api from './client';
import type { ToothConditionType, ToothStatus } from './dental';
import type { FindingKind } from './encounters';

export type CatalogCodeSystem = 'icd10_cm' | 'local';

export type CatalogKind = FindingKind | 'allergy';

export interface CatalogItem<Kind extends CatalogKind = FindingKind> {
  id: string;
  kind: Kind;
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

export interface CatalogListQuery<Kind extends CatalogKind = FindingKind> {
  q?: string;
  kind?: Kind;
  /** `inactive` and `all` are honoured by the API only for clinical_catalog:write holders. */
  status?: 'active' | 'inactive' | 'all';
  include_inactive?: boolean;
  page?: number;
  limit?: number;
}

export interface CatalogListResult<Kind extends CatalogKind = FindingKind> {
  items: CatalogItem<Kind>[];
  total: number;
  page: number;
  limit: number;
}

export interface CatalogInput {
  kind: CatalogKind;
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
export const list = async <Kind extends CatalogKind = CatalogKind>(query: CatalogListQuery<Kind> = {}): Promise<CatalogListResult<Kind>> =>
  (await api.get<CatalogListResult<Kind>>('/clinical-catalog', { params: { all: true, ...clean({ ...query }) } })).data;

export const patientOptions = async (kind: 'allergy' | 'chronic_condition', page: number) =>
  (await api.get<CatalogListResult<CatalogKind>>('/clinical-catalog/patient-options', { params: { kind, page, limit: 100 } })).data;

export const create = async (input: CatalogInput): Promise<CatalogItem<CatalogKind>> => (await api.post<CatalogItem<CatalogKind>>('/clinical-catalog', input)).data;

export const update = async (id: string, input: Partial<CatalogInput>): Promise<CatalogItem<CatalogKind>> =>
  (await api.put<CatalogItem<CatalogKind>>(`/clinical-catalog/${id}`, input)).data;

export const deactivate = async (id: string): Promise<CatalogItem<CatalogKind>> =>
  (await api.post<CatalogItem<CatalogKind>>(`/clinical-catalog/${id}/deactivate`, {})).data;

export const activate = async (id: string): Promise<CatalogItem<CatalogKind>> =>
  (await api.post<CatalogItem<CatalogKind>>(`/clinical-catalog/${id}/activate`, {})).data;
