import { lazy } from 'react';
import { bySlug, type Snapshot, type Specialty } from '../data/site';

/**
 * 033 (MVP v1.28 G27–G28; LANDING §12 budgets): the journey's heavy parts load only when the visitor reaches them —
 * each is its own chunk, fetched on demand and warmed up when the visitor points at or focuses a way in (or when the
 * browser is idle, never under Save-Data). The workspace scene is chosen by the specialty's top-level family
 * (Dentistry → the dental arch); anything else gets the generic region scene until it has its own.
 */
const loaders = {
  explorer: () => import('./BodyExplorer'),
  list: () => import('./SpecialtyList'),
  status: () => import('./StatusScreen'),
  tour: () => import('./Tour'),
  dental: () => import('./DentalArchScene'),
  region: () => import('./RegionScene'),
};

export const BodyExplorer = lazy(() => loaders.explorer().then((m) => ({ default: m.BodyExplorer })));
export const SpecialtyList = lazy(() => loaders.list().then((m) => ({ default: m.SpecialtyList })));
export const StatusScreen = lazy(() => loaders.status().then((m) => ({ default: m.StatusScreen })));
export const Tour = lazy(() => loaders.tour().then((m) => ({ default: m.Tour })));
export const DentalArchScene = lazy(() => loaders.dental().then((m) => ({ default: m.DentalArchScene })));
export const RegionScene = lazy(() => loaders.region().then((m) => ({ default: m.RegionScene })));

/** The family a specialty belongs to: its top-level ancestor's slug. */
export const familyOf = (specialty: Specialty, snapshot: Snapshot): string => {
  let current = specialty;
  for (let i = 0; i < 10 && current.parent; i += 1) {
    const parent = bySlug(current.parent, snapshot);
    if (!parent) break;
    current = parent;
  }
  return current.slug;
};

/** Scenes registered per family; a family without one uses the generic region scene. */
const SCENES: Record<string, 'dental'> = { dentistry: 'dental' };

export const sceneOf = (specialty: Specialty, snapshot: Snapshot): 'dental' | 'region' => SCENES[familyOf(specialty, snapshot)] ?? 'region';

let warmed = false;

/** Starts loading every journey chunk once (cheap — they are small and cached). */
export const prefetchJourney = (): void => {
  if (warmed) return;
  warmed = true;
  for (const load of Object.values(loaders)) void load().catch(() => (warmed = false));
};

const saveData = (): boolean => {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
};

/** Warms the chunks when the browser is idle, unless the visitor asked to save data. Returns a cancel function. */
export const prefetchWhenIdle = (): (() => void) => {
  if (typeof window === 'undefined' || saveData()) return () => undefined;
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(prefetchJourney, { timeout: 8000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(prefetchJourney, 4000);
  return () => window.clearTimeout(id);
};
