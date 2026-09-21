import api from './client';

export interface Appointment {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  type: string;
  status: string;
}

export interface Patient {
  id: string;
  patient_number: string;
  first_name: string;
  last_name: string;
  phone: string;
  email?: string | null;
  date_of_birth?: string | null;
  gender?: 'male' | 'female' | 'other' | null;
  blood_type?: string | null;
  tags?: string[];
  last_visit_date?: string | null;
  status: 'active' | 'inactive' | 'deceased';
  appointments?: Appointment[];
}

export interface CreatePatientInput {
  branch_id: string;
  first_name: string;
  last_name: string;
  phone: string;
  email?: string;
  date_of_birth?: string;
  gender?: 'male' | 'female' | 'other';
}

export const list = async (params: { branch_id?: string; skip?: number; take?: number } = {}): Promise<Patient[]> =>
  (await api.get<Patient[]>('/patients', { params })).data;

export const search = async (q: string, branch_id?: string): Promise<Patient[]> =>
  (await api.get<Patient[]>('/patients/search', { params: { q, branch_id } })).data;

export const get = async (id: string): Promise<Patient> => (await api.get<Patient>(`/patients/${id}`)).data;

export const create = async (input: CreatePatientInput): Promise<Patient> =>
  (await api.post<Patient>('/patients', input)).data;

export const update = async (id: string, input: Partial<CreatePatientInput>): Promise<Patient> =>
  (await api.put<Patient>(`/patients/${id}`, input)).data;

export const remove = async (id: string): Promise<Patient> => (await api.delete<Patient>(`/patients/${id}`)).data;
