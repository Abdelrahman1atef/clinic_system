import { useEffect, useSyncExternalStore } from 'react';
import { fetchImage } from '../api/images';

/**
 * 021 US18 (research R33): people's photos, fetched once per session through the API client and kept as object URLs —
 * every card that shows the same photo shares one request. A replaced photo has a new address (its `?v=`), so it is
 * fetched again; an address that failed (no photo, no access) stays failed for the session and shows the initials.
 */
type Entry = { url: string | null; failed: boolean };

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const load = (src: string) => {
  const pending: Entry = { url: null, failed: false };
  entries.set(src, pending);
  fetchImage(src)
    .then((blob) => {
      if (entries.get(src) !== pending) return; // forgotten meanwhile
      entries.set(src, { url: URL.createObjectURL(blob), failed: false });
      emit();
    })
    .catch(() => {
      if (entries.get(src) !== pending) return;
      entries.set(src, { url: null, failed: true });
      emit();
    });
};

/** Forgets one address (e.g. after an upload replaced the photo it showed). */
export const invalidateImage = (src: string) => {
  const entry = entries.get(src);
  if (entry?.url) URL.revokeObjectURL(entry.url);
  entries.delete(src);
  emit();
};

/** Forgets every photo (sign-out, tests). */
export const clearImageCache = () => {
  for (const entry of entries.values()) if (entry.url) URL.revokeObjectURL(entry.url);
  entries.clear();
  emit();
};

/** The object URL of an image the API serves, or `null` (none, still loading, or not readable). */
export const useImageUrl = (src: string | null | undefined): string | null => {
  const entry = useSyncExternalStore(subscribe, () => (src ? entries.get(src) : undefined));
  useEffect(() => {
    if (src && !entries.has(src)) load(src);
  }, [src, entry]);
  return entry?.url ?? null;
};
