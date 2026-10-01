import api from './client';

/**
 * MVP v1.15 §9 rule 19 — one row of the follow-up list (020 data-model *Response shapes*). It carries no visit
 * content: `id` is only the row key.
 */
export interface FollowUpRow {
  /** 021 adds `recall`. */
  kind: 'follow_up' | (string & {});
  id: string;
  follow_up_date: string | null;
  follow_up_notes: string | null;
  overdue: boolean;
  patient: {
    id: string; patient_number: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null; phone: string;
  };
  provider: { id: string; first_name: string; last_name: string };
  booking: { appointment_id: string; date: string; start_time: string } | null;
}

export interface FollowUpQuery {
  provider_id?: string;
  not_booked?: boolean;
  older?: boolean;
  skip?: number;
  take?: number;
}

export interface FollowUpPage {
  items: FollowUpRow[];
  total: number;
  skip: number;
  take: number;
}

const clean = (q: FollowUpQuery) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null && v !== false));

export const list = async (query: FollowUpQuery = {}): Promise<FollowUpPage> =>
  (await api.get<FollowUpPage>('/follow-ups', { params: clean(query) })).data;

export const followUpsApi = { list };
