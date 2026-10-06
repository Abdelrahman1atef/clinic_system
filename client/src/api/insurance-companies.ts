import api from './client';

/** 021 US19 (MVP v1.16 §7 `InsuranceCompany`): the organisation's insurance companies — deactivated, never deleted. */
export interface InsuranceCompany {
  id: string;
  name: string;
  name_ar: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface InsuranceCompanyInput {
  name?: string;
  name_ar?: string | null;
  is_active?: boolean;
}

/** Active companies by name (Insurance Companies Read); `includeInactive` adds the deactivated ones (the admin page). */
export const list = async (includeInactive?: boolean): Promise<InsuranceCompany[]> =>
  (await api.get<InsuranceCompany[]>('/insurance-companies', includeInactive ? { params: { include_inactive: true } } : undefined)).data;

/** Insurance Companies Write: the English name is unique in the organisation (409 on `name`). */
export const create = async (input: InsuranceCompanyInput): Promise<InsuranceCompany> => (await api.post<InsuranceCompany>('/insurance-companies', input)).data;

/** Names and `is_active` (deactivate / reactivate). */
export const update = async (id: string, input: InsuranceCompanyInput): Promise<InsuranceCompany> =>
  (await api.put<InsuranceCompany>(`/insurance-companies/${id}`, input)).data;
