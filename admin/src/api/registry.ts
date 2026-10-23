import api from './client';

export type SpecialtyStatus = 'requested' | 'planned' | 'in_development' | 'beta' | 'partial' | 'available' | 'declined';
export const SPECIALTY_STATUSES: SpecialtyStatus[] = ['requested', 'planned', 'in_development', 'beta', 'partial', 'available', 'declined'];
/** Statuses a clinic can hold (MVP v1.23 §26 G1). */
export const ASSIGNABLE_STATUSES: SpecialtyStatus[] = ['available', 'partial', 'beta'];

export interface BodyRegion {
  id: string;
  slug: string;
  name: string;
  name_ar: string;
  parent_id: string | null;
  anchor_key: string | null;
  sort_order: number;
  children?: BodyRegion[];
}

export interface CoverageLine {
  text: string;
  text_ar: string;
  included: boolean;
  /** 033 (MVP v1.28 §26 G28): ties the line to a module, an icon and a tour step on the public site. */
  key?: string | null;
}

/** 033 (G28): the keys a coverage line may carry (server `specialty.constants.ts` COVERAGE_KEYS). */
export const COVERAGE_KEYS = [
  'appointments', 'patients', 'visits', 'intake', 'dental_chart', 'perio', 'treatment_plans', 'documents', 'billing', 'insurance', 'messaging', 'follow_ups', 'reports',
  // 038 (MVP v1.34 §27.1 DM2): the dermatology module's lines.
  'skin_map', 'lesion_photos', 'biopsies',
] as const;

/** 033 (G29): where a region sits on the public body explorer (server BODY_ANCHORS). */
export const BODY_ANCHORS = [
  'head', 'brain', 'ent', 'eyes', 'face', 'mouth', 'teeth', 'gums', 'jaw', 'chest', 'lungs', 'abdomen', 'kidneys', 'pelvis', 'joints', 'skin', 'whole',
] as const;

export interface Specialty {
  id: string;
  slug: string;
  name: string;
  name_ar: string;
  parent_id: string | null;
  body_region_ids: string[];
  status: SpecialtyStatus;
  module_keys: string[];
  summary: string;
  summary_ar: string;
  coverage: CoverageLine[];
  is_featured: boolean;
  sort_order: number;
  notes: string | null;
  fit_rating: number | null;
  market_rating: number | null;
  risk_rating: number | null;
  /** Module keys that do not match the module registry (or none for an available / partial specialty). */
  inconsistent: boolean;
  updated_at: string;
  children?: Specialty[];
}

export interface RegionInput {
  slug?: string;
  name: string;
  name_ar: string;
  parent_id?: string | null;
  anchor_key?: string | null;
  sort_order?: number;
}

export interface SpecialtyInput {
  slug?: string;
  name: string;
  name_ar: string;
  parent_id?: string | null;
  body_region_ids?: string[];
  module_keys?: string[];
  summary?: string;
  summary_ar?: string;
  coverage?: CoverageLine[];
  is_featured?: boolean;
  sort_order?: number;
  notes?: string | null;
  fit_rating?: number | null;
  market_rating?: number | null;
  risk_rating?: number | null;
}

export interface Assignment {
  id: string;
  slug: string;
  name: string;
  name_ar: string;
  status: SpecialtyStatus;
  is_primary: boolean;
}

export const regions = async (): Promise<BodyRegion[]> => (await api.get<BodyRegion[]>('/body-regions')).data;
export const createRegion = async (input: RegionInput): Promise<BodyRegion> => (await api.post<BodyRegion>('/body-regions', input)).data;
export const updateRegion = async (id: string, input: Omit<RegionInput, 'slug'>): Promise<BodyRegion> => (await api.patch<BodyRegion>(`/body-regions/${id}`, input)).data;

export const specialties = async (): Promise<Specialty[]> => (await api.get<Specialty[]>('/specialties')).data;
export const createSpecialty = async (input: SpecialtyInput): Promise<Specialty> => (await api.post<Specialty>('/specialties', input)).data;
export const updateSpecialty = async (id: string, input: Omit<SpecialtyInput, 'slug'>): Promise<Specialty> => (await api.patch<Specialty>(`/specialties/${id}`, input)).data;

/** A status change always carries a note (it is recorded in the specialty's history). */
export const changeStatus = async (id: string, status: SpecialtyStatus, note: string): Promise<Specialty> =>
  (await api.post<Specialty>(`/specialties/${id}/status`, { status, note })).data;

/** Replaces a clinic's specialties: at least one, exactly one primary, only available / partial / beta ones. */
export const setTenantSpecialties = async (tenantId: string, items: { specialty_id: string; is_primary: boolean }[]): Promise<Assignment[]> =>
  (await api.put<Assignment[]>(`/tenants/${tenantId}/specialties`, { specialties: items })).data;
