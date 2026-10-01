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
  // 021 (MVP v1.16, data-model *Preferences*)
  perio_probing_order?: PerioProbingOrder;
  /** The user's own probing sequence, used while `perio_probing_order` is `custom`. */
  perio_probing_custom?: PerioProbingStep[];
  perio_entry_mode?: PerioEntryMode;
  /** Optional row groups shown in the periodontal grid. */
  perio_indices?: PerioIndexSet[];
  perio_graph_mirror?: boolean;
  hide_wisdom_teeth?: boolean;
  chart_layers?: ChartLayer[];
  chart_summary_grouping?: ChartSummaryGrouping;
  /** The user's own switch; dictation also needs the organisation setting and browser support. */
  voice_dictation?: boolean;
  sidebar_collapsed?: boolean;
}
export type PreferenceKey = keyof Preferences;

export type TimeFormat = '12h' | '24h';
export const TIME_FORMATS: readonly TimeFormat[] = ['12h', '24h'];
const WORK_VIEWS: readonly WorkView[] = ['existing', 'planned', 'both'];

export const PERIO_PROBING_ORDERS = ['standard', 'bern', 'right_to_left', 'custom'] as const;
export type PerioProbingOrder = (typeof PERIO_PROBING_ORDERS)[number];
/** Quadrant + side: upper right/left, lower left/right × buccal (`b`) or oral (`o`). */
export const PERIO_SEGMENTS = ['ur_b', 'ul_b', 'ul_o', 'ur_o', 'll_o', 'lr_o', 'lr_b', 'll_b'] as const;
export type PerioSegment = (typeof PERIO_SEGMENTS)[number];
/** Mesial → distal or distal → mesial. */
export const PERIO_DIRECTIONS = ['md', 'dm'] as const;
export type PerioDirection = (typeof PERIO_DIRECTIONS)[number];
export type PerioProbingStep = { segment: PerioSegment; direction: PerioDirection };
export const PERIO_ENTRY_MODES = ['passes', 'pairs'] as const;
export type PerioEntryMode = (typeof PERIO_ENTRY_MODES)[number];
export const PERIO_INDEX_SETS = ['plaque', 'pi_gi', 'implant_indices', 'recession'] as const;
export type PerioIndexSet = (typeof PERIO_INDEX_SETS)[number];
export const CHART_LAYERS = ['pulp', 'bone', 'ortho'] as const;
export type ChartLayer = (typeof CHART_LAYERS)[number];
export const CHART_SUMMARY_GROUPINGS = ['jaw', 'quadrant', 'sextant'] as const;
export type ChartSummaryGrouping = (typeof CHART_SUMMARY_GROUPINGS)[number];

/** What a key may hold — the same rules as the server (`user.constants.ts`). */
export type PreferenceRule =
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'boolean' }
  /** A list without repeats drawn from `values` (may be empty). */
  | { kind: 'subset'; values: readonly string[] }
  /** Eight segment/direction pairs, each segment once. */
  | { kind: 'probing_order' };

const BOOLEAN: PreferenceRule = { kind: 'boolean' };

export const PREFERENCE_RULES: { [K in PreferenceKey]-?: PreferenceRule } = {
  last_booking_source: { kind: 'enum', values: APPOINTMENT_SOURCES },
  tooth_label_mode: { kind: 'enum', values: LABEL_MODES },
  chart_work_view: { kind: 'enum', values: WORK_VIEWS },
  chart_style: { kind: 'enum', values: CHART_STYLES },
  time_format: { kind: 'enum', values: TIME_FORMATS },
  perio_probing_order: { kind: 'enum', values: PERIO_PROBING_ORDERS },
  perio_probing_custom: { kind: 'probing_order' },
  perio_entry_mode: { kind: 'enum', values: PERIO_ENTRY_MODES },
  perio_indices: { kind: 'subset', values: PERIO_INDEX_SETS },
  perio_graph_mirror: BOOLEAN,
  hide_wisdom_teeth: BOOLEAN,
  chart_layers: { kind: 'subset', values: CHART_LAYERS },
  chart_summary_grouping: { kind: 'enum', values: CHART_SUMMARY_GROUPINGS },
  voice_dictation: BOOLEAN,
  sidebar_collapsed: BOOLEAN,
};

/** What `getPreference` answers: the stored value or the default — only the custom probing order has none. */
export type PreferenceValue<K extends PreferenceKey> = K extends 'perio_probing_custom' ? PerioProbingStep[] | null : NonNullable<Preferences[K]>;

// The list defaults are shared objects on purpose: `usePreference` must hand back the same reference each time.
export const PREFERENCE_DEFAULTS: { [K in PreferenceKey]-?: PreferenceValue<K> } = {
  last_booking_source: 'walk_in',
  tooth_label_mode: 'universal',
  chart_work_view: 'both',
  chart_style: 'basic',
  time_format: '12h',
  perio_probing_order: 'standard',
  perio_probing_custom: null,
  perio_entry_mode: 'passes',
  perio_indices: [],
  perio_graph_mirror: false,
  hide_wisdom_teeth: false,
  chart_layers: ['ortho'],
  chart_summary_grouping: 'quadrant',
  voice_dictation: false,
  sidebar_collapsed: false,
};

/** The per-browser keys used before 014, copied to the account once (research R5). */
const LEGACY_KEYS: [string, PreferenceKey][] = [
  ['dental.labelMode', 'tooth_label_mode'],
  ['dental.workView', 'chart_work_view'],
];

const SAVE_DELAY_MS = 300;

const isPlainObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

const isSubset = (value: unknown, allowed: readonly string[]) =>
  Array.isArray(value) && value.every((v) => typeof v === 'string' && allowed.includes(v)) && new Set(value).size === value.length;

const isProbingOrder = (value: unknown) =>
  Array.isArray(value) &&
  value.length === PERIO_SEGMENTS.length &&
  value.every(
    (step) =>
      isPlainObject(step) &&
      Object.keys(step).length === 2 &&
      (PERIO_SEGMENTS as readonly unknown[]).includes(step.segment) &&
      (PERIO_DIRECTIONS as readonly unknown[]).includes(step.direction)
  ) &&
  new Set(value.map((step) => step.segment)).size === PERIO_SEGMENTS.length;

const isAllowed = <K extends PreferenceKey>(key: K, value: unknown): value is NonNullable<Preferences[K]> => {
  const rule = PREFERENCE_RULES[key];
  if (rule.kind === 'enum') return typeof value === 'string' && rule.values.includes(value);
  if (rule.kind === 'boolean') return typeof value === 'boolean';
  if (rule.kind === 'subset') return isSubset(value, rule.values);
  return isProbingOrder(value);
};

/** Lists and the custom order are compared by content, so saving an equal list is not a change. */
const sameValue = (a: unknown, b: unknown) => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** Keeps only known keys with allowed values — the same rule the server applies. */
export const cleanPreferences = (raw: unknown): Preferences => {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(PREFERENCE_RULES) as PreferenceKey[]) {
    const value = raw[key];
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

export const getPreference = <K extends PreferenceKey>(key: K): PreferenceValue<K> => (state[key] ?? PREFERENCE_DEFAULTS[key]) as PreferenceValue<K>;

export const setPreference = <K extends PreferenceKey>(key: K, value: NonNullable<Preferences[K]>) => {
  if (!isAllowed(key, value) || sameValue(state[key], value)) return;
  state = { ...state, [key]: value };
  emit();
  persistLocalUser();
  if (!signedIn) return;
  pending = { ...pending, [key]: value };
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushPreferences(), SAVE_DELAY_MS);
};

export const usePreference = <K extends PreferenceKey>(key: K): PreferenceValue<K> =>
  useSyncExternalStore(
    subscribe,
    () => getPreference(key),
    () => PREFERENCE_DEFAULTS[key] as PreferenceValue<K>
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
