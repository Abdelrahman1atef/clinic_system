import api from './client';

/**
 * T139: the clinic's own control surface. A module is a capability the clinic runs; a specialty is what kind of clinic it is. Both are switched by the
 * Owner, both hold until changed, and the server answers with the whole state after every write so a screen never has to guess what changed.
 */
export interface ModuleState {
  key: string;
  kind: 'essential' | 'records' | 'tool';
  specialty: 'core' | 'dentistry' | 'dermatology';
  /** Locale key of the module's name (`modules.<key>.name`), so the screen never carries a second list of names. */
  name_key: string;
  enabled: boolean;
  /** Who switched it, and when - null when the state comes from the plan or the specialty rather than from a decision made here. */
  set_by: string | null;
  set_at: string | null;
  reason: string | null;
}

export interface SpecialtyState {
  slug: string;
  name: string;
  name_ar: string;
  enabled: boolean;
  is_primary: boolean;
  /** The primary specialty cannot be switched off: a clinic with no specialty has no catalogue to work from. */
  switchable: boolean;
  set_by: string | null;
  set_at: string;
  module_keys: string[];
}

export interface ControlState {
  modules: ModuleState[];
  specialties: SpecialtyState[];
}

export const getControlState = async (): Promise<ControlState> => (await api.get<ControlState>('/entitlements/modules')).data;

export const setModule = async (key: string, enabled: boolean): Promise<ControlState> =>
  (await api.post<ControlState>(`/entitlements/modules/${encodeURIComponent(key)}`, { enabled })).data;

export const setSpecialty = async (slug: string, enabled: boolean): Promise<ControlState> =>
  (await api.post<ControlState>(`/entitlements/specialties/${encodeURIComponent(slug)}`, { enabled })).data;
