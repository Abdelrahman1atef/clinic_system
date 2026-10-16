import api from './client';

/** A global feature switch (MVP v1.23 §25 P44): on or off for everyone, optionally starting at a future time. */
export interface FeatureFlag {
  key: string;
  description: string;
  description_ar: string;
  default_enabled: boolean;
  starts_at: string | null;
  updated_at: string;
  /** Clinics with a live override of this switch. */
  overrides: number;
}

export const list = async (): Promise<FeatureFlag[]> => (await api.get<FeatureFlag[]>('/feature-flags')).data;

/** Sets the global state; a reason is required and a fresh authenticator code is asked for first. */
export const setFlag = async (key: string, input: { default_enabled: boolean; starts_at: string | null; reason: string }): Promise<FeatureFlag> =>
  (await api.put<FeatureFlag>(`/feature-flags/${key}`, input)).data;

/** A clinic's own switch for one key. */
export interface FeatureOverride {
  key: string;
  enabled: boolean;
  reason: string;
  ends_at: string;
  set_by: string;
  updated_at: string;
}

/** Turns a feature on or off for one clinic until `ends_at`, with a reason; replaces an earlier override of the key. */
export const setFeatureOverride = async (id: string, key: string, input: { enabled: boolean; reason: string; ends_at: string }): Promise<FeatureOverride> =>
  (await api.put<FeatureOverride>(`/tenants/${id}/features/${key}`, input)).data;

export const removeFeatureOverride = async (id: string, key: string, reason: string): Promise<void> => {
  await api.delete(`/tenants/${id}/features/${key}`, { data: { reason } });
};
