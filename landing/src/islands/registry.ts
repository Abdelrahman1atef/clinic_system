import { useEffect, useState } from 'react';
import type { Region, Snapshot, Specialty } from '../data/site';
import { baseOf } from './base';

/**
 * 033 (MVP v1.28 G27): the journey starts from the build snapshot (instant first render, no layout shift) and then
 * swaps in the live registry from `/api/public/specialties` — read once, after the browser is idle or at the first
 * interaction, with a 4-second limit and a shape check. Any failure keeps the snapshot silently. Static pages and
 * plans keep the snapshot; only the journey's specialties and regions are refreshed.
 */
const TIMEOUT_MS = 4000;

const isRegistry = (value: unknown): value is Snapshot['specialties'] => {
  if (!value || typeof value !== 'object') return false;
  const v = value as { regions?: unknown; specialties?: unknown };
  return (
    Array.isArray(v.regions) &&
    Array.isArray(v.specialties) &&
    (v.specialties as Specialty[]).every((s) => typeof s?.slug === 'string' && typeof s?.status === 'string' && Array.isArray(s?.coverage)) &&
    (v.regions as Region[]).every((r) => typeof r?.slug === 'string' && Array.isArray(r?.specialties))
  );
};

export const fetchRegistry = async (apiBase: string, signal?: AbortSignal): Promise<Snapshot['specialties'] | null> => {
  try {
    const res = await fetch(`${baseOf(apiBase)}/api/public/specialties`, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: unknown };
    return isRegistry(body?.data) ? body.data : null;
  } catch {
    return null;
  }
};

const whenIdle = (fn: () => void): (() => void) => {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(fn, { timeout: 3000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 1500);
  return () => window.clearTimeout(id);
};

export function useLiveRegistry(snapshot: Snapshot, apiBase: string): Snapshot {
  const [current, setCurrent] = useState(snapshot);
  useEffect(() => {
    if (!apiBase) return;
    const controller = new AbortController();
    let started = false;
    const load = () => {
      if (started) return;
      started = true;
      const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
      void fetchRegistry(apiBase, controller.signal).then((live) => {
        window.clearTimeout(timer);
        if (live) setCurrent((prev) => ({ ...prev, specialties: live }));
      });
    };
    const cancelIdle = whenIdle(load);
    window.addEventListener('pointerdown', load, { once: true });
    window.addEventListener('keydown', load, { once: true });
    return () => {
      cancelIdle();
      controller.abort();
      window.removeEventListener('pointerdown', load);
      window.removeEventListener('keydown', load);
    };
  }, [apiBase]);
  return current;
}
