import api from './client';

export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'demo_scheduled' | 'trial' | 'won' | 'lost' | 'nurture';
export type LeadSource = 'demo_request' | 'specialty_request' | 'trial' | 'manual' | 'referral';
export type LawfulBasis = 'consent' | 'own_request' | 'legitimate_interest';
export type DemoChannel = 'call' | 'whatsapp' | 'video';
export type DemoStatus = 'requested' | 'scheduled' | 'done' | 'no_show' | 'cancelled';
export type ConsentKind = 'contact' | 'marketing' | 'progress';

export const LEAD_STATUSES: LeadStatus[] = ['new', 'contacted', 'qualified', 'demo_scheduled', 'trial', 'won', 'lost', 'nurture'];
export const LEAD_SOURCES: LeadSource[] = ['demo_request', 'specialty_request', 'trial', 'manual', 'referral'];
export const LAWFUL_BASES: LawfulBasis[] = ['consent', 'own_request', 'legitimate_interest'];
export const DEMO_CHANNELS: DemoChannel[] = ['call', 'whatsapp', 'video'];

const CHAIN: LeadStatus[] = ['new', 'contacted', 'qualified', 'demo_scheduled', 'trial', 'won'];

/** Mirror of the server's lead state machine (MVP §26 G5): forward along the chain, lost / nurture from any open status. */
export const nextStatuses = (from: LeadStatus): LeadStatus[] => {
  if (from === 'won' || from === 'lost') return [];
  if (from === 'nurture') return ['contacted', 'lost'];
  return [...CHAIN.slice(CHAIN.indexOf(from) + 1), 'nurture', 'lost'];
};

export interface SpecialtyRef {
  id: string;
  slug: string;
  name: string;
  name_ar: string;
}

export interface LeadRow {
  id: string;
  source: LeadSource;
  status: LeadStatus;
  name: string | null;
  clinic_name: string | null;
  email: string | null;
  phone: string | null;
  phone_e164: string | null;
  country: string | null;
  language: string | null;
  specialty: SpecialtyRef | null;
  requested_specialty_text: string | null;
  plan_interest: string | null;
  assigned_to: string | null;
  assigned_name: string | null;
  organization_id: string | null;
  review_flag: boolean;
  erased: boolean;
  last_activity_at: string;
  created_at: string;
}

export interface LeadList {
  items: LeadRow[];
  total: number;
  page: number;
  page_size: number;
}

export interface LeadQuery {
  q?: string;
  status?: LeadStatus | '';
  source?: LeadSource | '';
  assigned?: string;
  review?: boolean;
  /** Leads that stated or requested this specialty (the demand view's drill-down). */
  specialty?: string;
  page?: number;
}

export interface Consent {
  at: string | null;
  withdrawn_at: string | null;
}

export interface LeadEvent {
  id: string;
  kind: 'created' | 'status' | 'note' | 'call' | 'assigned' | 'request' | 'demo' | 'merged' | 'converted' | 'consent' | 'erased' | 'anonymised';
  payload: Record<string, unknown>;
  admin_name: string | null;
  created_at: string;
}

export interface LeadRequest {
  id: string;
  specialty: SpecialtyRef | null;
  free_text: string | null;
  design_partner_interest: boolean;
  notify_on_progress: boolean;
  created_at: string;
}

export interface LeadDemo {
  id: string;
  preferred_slot: string | null;
  channel: DemoChannel;
  status: DemoStatus;
  scheduled_at: string | null;
  created_at: string;
}

export interface LeadDetail extends Omit<LeadRow, 'erased'> {
  lost_reason: string | null;
  role: string | null;
  city: string | null;
  branches: number | null;
  staff_size: number | null;
  consents: { contact: Consent; marketing: Consent; progress: Consent; text_version: string | null };
  lawful_basis: LawfulBasis;
  contact_origin: string | null;
  entered_by_name: string | null;
  utm: Record<string, unknown> | null;
  first_touch: Record<string, unknown> | null;
  merged_into_id: string | null;
  erased_at: string | null;
  notes: string | null;
  events: LeadEvent[];
  requests: LeadRequest[];
  demos: LeadDemo[];
}

export interface LeadMatch {
  id: string;
  name: string | null;
  clinic_name: string | null;
  status: LeadStatus;
  source: LeadSource;
  matched_on: 'email' | 'phone';
}

export interface DueLead {
  id: string;
  name: string | null;
  clinic_name: string | null;
  last_activity_at: string;
  due_at: string;
}

export interface NewLeadInput {
  source: LeadSource;
  contact: { name?: string; clinic_name?: string; role?: string; city?: string; country?: string; phone?: string; email?: string; language?: string };
  interest?: { specialty_id?: string; requested_specialty_text?: string; plan_interest?: string; branches?: number; staff_size?: number };
  consents?: { contact?: boolean; marketing?: boolean; progress?: boolean; text_version?: string };
  lawful_basis: LawfulBasis;
  contact_origin?: string;
  request?: { specialty_id?: string; free_text?: string; design_partner_interest?: boolean; notify_on_progress?: boolean };
}

const clean = (query: LeadQuery) => Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined && value !== '' && value !== false));

export const list = async (query: LeadQuery): Promise<LeadList> => (await api.get<LeadList>('/leads', { params: clean(query) })).data;

/** The CSV form: owners only, a fresh authenticator code is asked for first. */
export const exportCsv = async (query: LeadQuery): Promise<Blob> => (await api.get<Blob>('/leads', { params: { ...clean(query), format: 'csv' }, responseType: 'blob' })).data;

export const match = async (params: { email?: string; phone?: string; country?: string }): Promise<LeadMatch | null> =>
  (await api.get<{ lead: LeadMatch | null }>('/leads/match', { params: clean(params as LeadQuery) })).data.lead;

export const due = async (): Promise<DueLead[]> => (await api.get<DueLead[]>('/leads/due-for-anonymisation')).data;

export const create = async (input: NewLeadInput): Promise<{ lead: LeadDetail; matched: boolean }> => (await api.post<{ lead: LeadDetail; matched: boolean }>('/leads', input)).data;

export const get = async (id: string): Promise<LeadDetail> => (await api.get<LeadDetail>(`/leads/${id}`)).data;

export type LeadPatch = Partial<{
  name: string | null; clinic_name: string | null; role: string | null; city: string | null; country: string | null; phone: string | null; email: string | null;
  language: string | null; specialty_id: string | null; requested_specialty_text: string | null; plan_interest: string | null; notes: string | null;
  assigned_to: string | null; status: LeadStatus; lost_reason: string; withdraw_consent: ConsentKind[];
}>;

export const update = async (id: string, patch: LeadPatch): Promise<LeadDetail> => (await api.patch<LeadDetail>(`/leads/${id}`, patch)).data;

export const addEvent = async (id: string, kind: 'note' | 'call', text: string): Promise<void> => {
  await api.post(`/leads/${id}/events`, { kind, text });
};

export const addRequest = async (id: string, input: { specialty_id?: string; free_text?: string; design_partner_interest?: boolean; notify_on_progress?: boolean }): Promise<void> => {
  await api.post(`/leads/${id}/specialty-requests`, input);
};

export const addDemo = async (id: string, input: { channel: DemoChannel; preferred_slot?: string; scheduled_at?: string }): Promise<void> => {
  await api.post(`/leads/${id}/demo-requests`, input);
};

export const updateDemo = async (demoId: string, input: { status: DemoStatus; scheduled_at?: string }): Promise<void> => {
  await api.patch(`/demo-requests/${demoId}`, input);
};

export const merge = async (id: string, otherId: string): Promise<LeadDetail> => (await api.post<LeadDetail>(`/leads/${id}/merge`, { other_id: otherId })).data;

/** Erases the personal data of a lead (owners; a fresh authenticator code is asked for first). */
export const erase = async (id: string, reason: string): Promise<void> => {
  await api.post(`/leads/${id}/erase`, { reason });
};

/** E-mails the requesters of a specialty that reached beta or available; answers how many were sent. */
export const notifyRequesters = async (specialtyId: string): Promise<{ sent: number }> => (await api.post<{ sent: number }>(`/specialties/${specialtyId}/notify-requesters`)).data;
