import { hubPath, isHubTab, type HubTab } from './hub/hubTabs';

/**
 * 021 FR-032 (research R11): where *Back* goes from a visit, a periodontal exam or a treatment plan. Links into those
 * pages carry `?from=` — a hub tab (`visits`, `overview`, `timeline`, `perio`, `plans`, …), `today` (the Today board)
 * or `list` (the page's own list) — and *Back* returns there.
 */
export type BackKind = 'patient' | 'today' | 'list';

export interface BackLink {
  to: string;
  /** Picks the label: *Back to patient*, *Back to Today* or the list's own label. */
  kind: BackKind;
}

export interface BackFallback {
  /** The hub tab the page belongs to (perio exam → `perio`, plan → `plans`). */
  tab?: HubTab;
  /** The page's own list (`/encounters`, `/treatment-plans`): the target of `from=list`, and the default without a tab. */
  list?: string;
}

export const backLink = (from: string | null | undefined, patientId: string, fallback: BackFallback): BackLink => {
  if (from === 'today') return { to: '/today', kind: 'today' };
  if (isHubTab(from)) return { to: hubPath(patientId, from), kind: 'patient' };
  if (from === 'list' && fallback.list) return { to: fallback.list, kind: 'list' };
  if (fallback.tab) return { to: hubPath(patientId, fallback.tab), kind: 'patient' };
  return fallback.list ? { to: fallback.list, kind: 'list' } : { to: hubPath(patientId), kind: 'patient' };
};

/** `path` with `from=<value>` added to its query. */
export const withFrom = (path: string, from: string) => `${path}${path.includes('?') ? '&' : '?'}from=${encodeURIComponent(from)}`;
