import api from './client';
import type { DentalProcedureKind } from './dental';

export type ServiceLineKind = 'procedure' | 'medication' | 'other';

export interface ServiceCategory {
  id: string;
  name: string;
  name_ar: string | null;
  sort_order: number;
}

export interface Service {
  id: string;
  name: string;
  duration: number;
  /** 022: the stored price (was `price`); status is the `active` / `inactive` enum. */
  default_price: string;
  status: 'active' | 'inactive';
  dental_kind: DentalProcedureKind | null;
  /** Owner decision 2026-12-24: two services that are one clinical choice per visit share a group (`sedation`). */
  exclusive_group?: string | null;
  /** 022 (MVP v1.17 §12): price-list fields — absent on older fixtures. */
  code?: string | null;
  /** Organisation-wide source code, shown on branch copies without duplicating the unique stored code. */
  catalogue_code?: string | null;
  name_ar?: string | null;
  description?: string | null;
  specialty?: string | null;
  line_kind?: ServiceLineKind;
  vat_exempt?: boolean;
  category_id?: string | null;
  category?: Pick<ServiceCategory, 'id' | 'name' | 'name_ar'> | null;
}

export interface ServiceInput {
  code?: string | null;
  name?: string;
  name_ar?: string | null;
  description?: string | null;
  duration?: number;
  default_price?: number | string;
  status?: 'active' | 'inactive';
  line_kind?: ServiceLineKind;
  vat_exempt?: boolean;
  category_id?: string | null;
  exclusive_group?: string | null;
}

export const list = async (
  q: { status?: 'active' | 'inactive'; include_inactive?: boolean; category_id?: string; q?: string } = {}
): Promise<{ items: Service[] }> => (await api.get<{ items: Service[] }>('/services', { params: q })).data;

/** Services Write (Owner, Admin): the code is unique in the organisation (409 on `code`). */
export const create = async (input: ServiceInput): Promise<Service> => (await api.post<Service>('/services', input)).data;

export const update = async (id: string, input: ServiceInput): Promise<Service> => (await api.put<Service>(`/services/${id}`, input)).data;

export const listCategories = async (): Promise<ServiceCategory[]> => (await api.get<ServiceCategory[]>('/service-categories')).data;

export interface ServiceCategoryInput {
  name?: string;
  name_ar?: string | null;
  sort_order?: number;
}

export const createCategory = async (input: ServiceCategoryInput): Promise<ServiceCategory> => (await api.post<ServiceCategory>('/service-categories', input)).data;

export const updateCategory = async (id: string, input: ServiceCategoryInput): Promise<ServiceCategory> =>
  (await api.put<ServiceCategory>(`/service-categories/${id}`, input)).data;

/** Services Write: fills the active branch's price list from another branch (insert-only by name); answers how many were added. */
export const copyFromBranch = async (from_branch_id: string): Promise<{ added: number }> => (await api.post<{ added: number }>('/services/copy-from-branch', { from_branch_id })).data;
