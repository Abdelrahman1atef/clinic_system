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

/** The shipped fields of one catalogue entry: what an update writes, and what the clinic may have changed. */
export interface CatalogContent {
  kind: CatalogKind;
  code_system: CatalogCodeSystem;
  code: string | null;
  name: string;
  name_ar: string;
  synonyms: string[];
  dental_condition: ToothConditionType | null;
  tooth_status: ToothStatus | null;
}

/**
 * #604 (docs/agents/content-packs.md): an entry where the installed version ships new content and the clinic had
 * already changed it, so nothing was overwritten. `current` is the clinic's, `shipped` is what this version carries.
 * `unknown-base` means the row predates the fingerprint: it may be an edit or an older release, and the product cannot
 * tell, so it is offered rather than applied.
 */
export interface CatalogContentUpdate {
  seed_key: string;
  reason: 'edited' | 'unknown-base';
  shipped: CatalogContent;
  current: CatalogContent | null;
}

/** The entries waiting for the owner's decision (Clinical Catalogue Write). */
export const contentUpdates = async (): Promise<CatalogContentUpdate[]> =>
  (await api.get<{ items: CatalogContentUpdate[] }>('/clinical-catalog/content-updates')).data.items;

/** The owner chose the new wording: the shipped content replaces the clinic's. */
export const applyContentUpdate = async (seedKey: string): Promise<void> => {
  await api.post(`/clinical-catalog/content-updates/${encodeURIComponent(seedKey)}/apply`, {});
};

/** The owner keeps their own wording: nothing changes, and the entry stops being raised for this version. */
export const keepContentUpdate = async (seedKey: string): Promise<void> => {
  await api.post(`/clinical-catalog/content-updates/${encodeURIComponent(seedKey)}/keep`, {});
};
