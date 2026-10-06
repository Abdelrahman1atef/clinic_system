import { useEffect, useSyncExternalStore } from 'react';
import * as organizationsApi from '../api/organizations';

/**
 * 021 research R33: the logo image of each organisation, fetched once per page load through the API client (it needs
 * the session) and kept as an object URL. `null` while loading and when the organisation has none (404).
 */
type Entry = { url: string | null };

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const load = (organizationId: string) => {
  const pending: Entry = { url: null };
  entries.set(organizationId, pending);
  organizationsApi
    .fetchLogo(organizationId)
    .then((blob) => {
      if (entries.get(organizationId) !== pending) return; // replaced meanwhile
      entries.set(organizationId, { url: URL.createObjectURL(blob) });
      emit();
    })
    .catch(() => {
      // No logo (404) or not reachable: the bar shows the name.
    });
};

/** After an upload: every view of this organisation's logo fetches it again. */
export const invalidateOrgLogo = (organizationId: string) => {
  const entry = entries.get(organizationId);
  if (entry?.url) URL.revokeObjectURL(entry.url);
  entries.delete(organizationId);
  emit();
};

/** The object URL of the organisation's logo, or `null` (none, or still loading). */
export const useOrgLogo = (organizationId: string | undefined): string | null => {
  const entry = useSyncExternalStore(subscribe, () => (organizationId ? entries.get(organizationId) : undefined));
  useEffect(() => {
    if (organizationId && !entries.has(organizationId)) load(organizationId);
  }, [organizationId, entry]);
  return entry?.url ?? null;
};
