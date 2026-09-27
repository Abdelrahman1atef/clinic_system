import { useCallback, useSyncExternalStore } from 'react';
import { LABEL_MODES, type LabelMode } from '../components/dental/teeth';

/**
 * The dental notation the viewer works in — Universal, FDI or Palmer (010 FR-021/FR-026) — shared by every
 * view that shows or reads a tooth (013 research R8: B010-1 typed tooth fields, B012-6 document teeth).
 * Persisted per device in localStorage `dental.labelMode`; a change in one component (the chart's select)
 * reaches the others at once in this tab (custom event) and in other tabs (`storage`).
 */
const KEY = 'dental.labelMode';
const EVENT = 'dental:label-mode';
let memory: LabelMode = 'universal';

const valid = (value: string | null): value is LabelMode => (LABEL_MODES as readonly string[]).includes(value ?? '');

const read = (): LabelMode => {
  try {
    const stored = localStorage.getItem(KEY);
    return valid(stored) ? stored : 'universal';
  } catch {
    return memory;
  }
};

const subscribe = (listener: () => void) => {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) listener();
  };
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
};

export const setToothLabelMode = (mode: LabelMode) => {
  memory = mode;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // per-viewer convenience only — the module value still serves this tab
  }
  window.dispatchEvent(new Event(EVENT));
};

export const useToothLabelMode = (): [LabelMode, (mode: LabelMode) => void] => {
  const mode = useSyncExternalStore(subscribe, read, () => 'universal' as LabelMode);
  const set = useCallback((next: LabelMode) => setToothLabelMode(next), []);
  return [mode, set];
};
