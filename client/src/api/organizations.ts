import api from './client';

export interface Organization {
  id: string;
  name: string;
  name_ar?: string | null;
  email?: string | null;
  phone?: string | null;
  currency: string;
  timezone: string;
  locale: string;
  status: 'active' | 'suspended';
  patient_number_prefix?: string;
}

export const get = async (id: string): Promise<Organization> => (await api.get<Organization>(`/organizations/${id}`)).data;

export const update = async (
  id: string,
  input: Partial<Pick<Organization, 'name' | 'name_ar' | 'email' | 'phone' | 'patient_number_prefix'>>
): Promise<Organization> => (await api.put<Organization>(`/organizations/${id}`, input)).data;
