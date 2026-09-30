import { useSyncExternalStore } from 'react';
import * as usersApi from '../api/users';
import { USER_KEY } from '../api/client';
import { APPOINTMENT_SOURCES, type AppointmentSource } from '../api/appointments';
import { LABEL_MODES, type LabelMode } from '../components/dental/teeth';
import { CHART_STYLES, type ChartStyle, type WorkView } from '../components/dental/chartView';

/**
 * 014 research R5 (MVP v1.6 §6 rule 9): the signed-in user's remembered interface choices. One module-level
 * store — like 013's notation hook — so every view (pages, dialogs, the chart in a modal) reads the same value
 * and re-renders at once. The account is the source of truth: values arrive with the login payload, are refreshed
 * on a restored session, and each change is sent back (coalesced). Failures never block the UI (FR-047).
 */
export interface Preferences {
  last_booking_source?: AppointmentSource;
  tooth_label_mode?: LabelMode;
  chart_work_view?: WorkView;
  /** 016: Basic arch or Advanced side views + top view. */
  chart_style?: ChartStyle;
  /** Display + input only; storage and the API stay HH:mm 24-hour. */
  time_format?: TimeFormat;
}
export type PreferenceKey = keyof Preferences;

export type TimeFormat = '12h' | '24h';
export const TIME_FORMATS: readonly TimeFormat[] = ['12h', '24h'];
const WORK_VIEWS: readonly WorkView[] = ['existing', 'planned', 'both'];

export const PREFERENCE_VALUES: { [K in PreferenceKey]-?: readonly NonNullable<Preferences[K]>[] } = {
  last_booking_source: APPOINTMENT_SOURCES,
  tooth_label_mode: LABEL_MODES,
  chart_work_view: WORK_VIEWS,
  chart_style: CHART_STYLES,
  time_format: TIME_FORMATS,
};

export const PREFERENCE_DEFAULTS: { [K in PreferenceKey]-?: NonNullable<Preferences[K]> } = {
  last_booking_source: 'walk_in',
  tooth_label_mode: 'universal',
  chart_work_view: 'both',
  chart_style: 'basic',
  time_format: '12h',
};

/** The per-browser keys used before 014, copied to the account once (research R5). */
const LEGACY_KEYS: [string, PreferenceKey][] = [
  ['dental.labelMode', 'tooth_label_mode'],
  ['dental.workView', 'chart_work_view'],
];

const SAVE_DELAY_MS = 300;

const isAllowed = <K extends PreferenceKey>(key: K, value: unknown): value is NonNullable<Preferences[K]> =>
  typeof value === 'string' && (PREFERENCE_VALUES[key] as readonly string[]).includes(value);

/** Keeps only known keys with allowed values — the same rule the server applies. */
export const cleanPreferences = (raw: unknown): Preferences => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const key of Object.keys(PREFERENCE_VALUES) as PreferenceKey[]) {
    const value = (raw as Record<string, unknown>)[key];
    if (isAllowed(key, value)) out[key] = value;
  }
  return out as Preferences;
};

let state: Preferences = {};
let signedIn = false;
let pending: Preferences = {};
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Keeps the stored session user in step, so a page reload starts from the latest values. */
const persistLocalUser = () => {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return;
    localStorage.setItem(USER_KEY, JSON.stringify({ ...JSON.parse(raw), preferences: state }));
  } catch {
    // convenience only
  }
};

/** Sends the queued changes now (also used by tests). */
export const flushPreferences = (): Promise<unknown> => {
  if (timer) clearTimeout(timer);
  timer = null;
  const patch = pending;
  pending = {};
  if (!signedIn || Object.keys(patch).length === 0) return inFlight;
  inFlight = usersApi.updateMyPreferences(patch).catch(() => {
    // FR-047: keep working with the value on screen; the next change or sign-in tries again
  });
  return inFlight;
};

/** Signed-in state from the account (login payload, restored session, refresh). `null` = signed out. */
export const hydratePreferences = (raw: unknown) => {
  signedIn = raw != null;
  state = cleanPreferences(raw);
  emit();
};

export const resetPreferences = () => {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = {};
  signedIn = false;
  state = {};
  emit();
};

export const snapshotPreferences = (): Preferences => ({ ...state });

export const getPreference = <K extends PreferenceKey>(key: K): NonNullable<Preferences[K]> =>
  (state[key] ?? PREFERENCE_DEFAULTS[key]) as NonNullable<Preferences[K]>;

export const setPreference = <K extends PreferenceKey>(key: K, value: NonNullable<Preferences[K]>) => {
  if (!isAllowed(key, value) || state[key] === value) return;
  state = { ...state, [key]: value };
  emit();
  persistLocalUser();
  if (!signedIn) return;
  pending = { ...pending, [key]: value };
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushPreferences(), SAVE_DELAY_MS);
};

export const usePreference = <K extends PreferenceKey>(key: K): NonNullable<Preferences[K]> =>
  useSyncExternalStore(
    subscribe,
    () => getPreference(key),
    () => PREFERENCE_DEFAULTS[key] as NonNullable<Preferences[K]>
  );

/** Re-reads the account (another computer may have changed it); ignores anything that is not an object. */
export const refreshPreferences = async () => {
  try {
    const fresh = await usersApi.getMyPreferences();
    if (signedIn && fresh && typeof fresh === 'object') {
      state = { ...cleanPreferences(fresh), ...pending };
      emit();
      persistLocalUser();
    }
  } catch {
    // keep what we have
  }
};

/** Research R5: values chosen on this browser before 014 move to the account when it has none; the old keys go. */
export const migrateLegacyPreferences = () => {
  for (const [legacyKey, key] of LEGACY_KEYS) {
    try {
      const value = localStorage.getItem(legacyKey);
      if (state[key] === undefined && isAllowed(key, value)) setPreference(key, value);
      localStorage.removeItem(legacyKey);
    } catch {
      // storage unavailable — nothing to migrate
    }
  }
};
