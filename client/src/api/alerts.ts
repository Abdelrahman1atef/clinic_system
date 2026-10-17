import api from './client';

/** 021 US17 (MVP v1.16 §6 rule 12): what the bell can list — US19 adds the coverage kinds, US11 the recalls. */
export type AlertKind = 'waiting' | 'recall_due' | 'follow_up_due' | 'coverage_expired' | 'coverage_expiring';
export type AlertSeverity = 'info' | 'warning' | 'danger';

export interface AlertItem {
  kind: AlertKind | (string & {});
  severity: AlertSeverity;
  /** A locale key of `alerts.*`; `params` fill it (`name` / `name_ar`, `date` as `YYYY-MM-DD`, `minutes`, ids). */
  title_key: string;
  params: Record<string, string | number | null>;
  /** The client route of the alert's source, e.g. `/today` or `/encounters/:id`. */
  link: string;
  /** 028 US14: an announcement carries its own text (already in the reader's language) and the id *Dismiss* needs. */
  id?: string;
  title?: string;
  body?: string;
  dismissible?: boolean;
}

export interface Alerts {
  /** Every alert; `items` holds the 50 most urgent. */
  count: number;
  items: AlertItem[];
}

/** Worked out by the server on every read from the caller's own grants — nothing is stored. */
export const list = async (): Promise<Alerts> => (await api.get<Alerts>('/users/me/alerts')).data;

/** 028 US14: hides an announcement for the signed-in user (only a dismissible one that reaches them). */
export const dismiss = async (id: string): Promise<void> => {
  await api.post(`/announcements/${id}/dismiss`);
};

export const alertsApi = { list, dismiss };
