import api from './client';
import type { LeadSource } from './leads';
import type { SpecialtyStatus } from './registry';

export interface DemandQuery {
  from?: string;
  to?: string;
  country?: string;
}

export interface DemandRow {
  specialty: { id: string; slug: string; name: string; name_ar: string; status: SpecialtyStatus };
  requests_30d: number;
  requests_total: number;
  qualified: number;
  design_partners: number;
  countries: string[];
  trend: { last_30: number; previous_30: number; direction: 'up' | 'down' | 'flat' };
  score: number;
  unrated: ('fit' | 'market' | 'risk')[];
}

export interface FreeTextRequest {
  id: string;
  lead_id: string;
  free_text: string;
  country: string | null;
  created_at: string;
}

export interface Demand {
  specialties: DemandRow[];
  free_text_requests: FreeTextRequest[];
}

const clean = <T extends object>(query: T) => Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined && value !== ''));

export const demand = async (query: DemandQuery = {}): Promise<Demand> => (await api.get<Demand>('/specialty-demand', { params: clean(query) })).data;

/** Points a free-text request at a registry specialty (leads:write). */
export const mapRequest = async (requestId: string, specialtyId: string): Promise<void> => {
  await api.post(`/specialty-requests/${requestId}/map`, { specialty_id: specialtyId });
};

export type FunnelStepKey = 'new' | 'contacted' | 'qualified' | 'demo_scheduled' | 'trial' | 'trial_started' | 'first_appointment' | 'activated' | 'won';

export interface FunnelQuery extends DemandQuery {
  specialty?: string;
  source?: LeadSource | '';
  campaign?: string;
  language?: 'ar' | 'en' | '';
}

/** 031 (§26 G20): the public site's anonymous steps, before anyone leaves a contact. */
export type VisitorStepKey = 'visit' | 'engaged' | 'explored' | 'specialty_chosen' | 'fit_shown' | 'demand_captured' | 'proof' | 'proof_completed' | 'intent';

export interface Funnel {
  period: { from: string; to: string };
  steps: { key: FunnelStepKey; count: number; conversion: number | null }[];
  biggest_drop: { from: FunnelStepKey; to: FunnelStepKey; lost: number; conversion: number } | null;
  /** 031: distinct site sessions per step (period and language filters only); absent from an older API. */
  visitor_steps?: { step: VisitorStepKey; sessions: number }[];
  /** 031 (G23): median minutes from self-service sign-up to the first appointment, `null` when no such clinic booked. */
  minutes_to_first_appointment?: number | null;
}

export const funnel = async (query: FunnelQuery = {}): Promise<Funnel> => (await api.get<Funnel>('/funnel', { params: clean(query) })).data;
