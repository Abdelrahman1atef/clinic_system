/**
 * 069 (client data cache): which API reads the API client keeps without the caller asking, and what a saved change
 * makes stale. Every read not listed here goes to the network exactly as before (a caller may still pass `cache`).
 *
 * Listed only: catalogues and clinic set-up that many screens and dialogs read again and again. Never listed: patient
 * records, appointments, visits, money, reports, files, sign-in — they use the network, or opt in per view through
 * `useCachedQuery` with a policy that refreshes them.
 */
import { CACHE_PRESETS, type CachePolicy, type CachePresetName } from './policy';

interface RouteRule {
  /** Matched against the request path (no query), relative to the API base. */
  pattern: RegExp;
  preset: CachePresetName;
  /** What a change to the resource invalidates (see `tagsForWrite`). */
  tags: readonly string[];
}

export const CACHED_ROUTES: readonly RouteRule[] = [
  { pattern: /^\/services$/, preset: 'reference', tags: ['services'] },
  { pattern: /^\/service-categories$/, preset: 'reference', tags: ['services'] },
  { pattern: /^\/permissions$/, preset: 'reference', tags: ['roles'] },
  { pattern: /^\/roles(\/[^/]+)?$/, preset: 'reference', tags: ['roles'] },
  { pattern: /^\/clinical-catalog$/, preset: 'reference', tags: ['clinical-catalog'] },
  { pattern: /^\/drug-catalog$/, preset: 'reference', tags: ['drug-catalog'] },
  { pattern: /^\/text-suggestions$/, preset: 'reference', tags: ['text-suggestions'] },
  { pattern: /^\/message-templates(\/[^/]+)?$/, preset: 'reference', tags: ['message-templates'] },
  { pattern: /^\/insurance-companies$/, preset: 'reference', tags: ['insurance-companies'] },
  { pattern: /^\/prescription-sets$/, preset: 'reference', tags: ['prescription-sets'] },
  { pattern: /^\/segments\/options$/, preset: 'reference', tags: ['segments'] },
  { pattern: /^\/branches$/, preset: 'settings', tags: ['branches'] },
  { pattern: /^\/branches\/[^/]+\/(rooms|working-hours|holidays)$/, preset: 'settings', tags: ['branches'] },
  { pattern: /^\/providers$/, preset: 'settings', tags: ['providers'] },
  { pattern: /^\/providers\/[^/]+\/schedule$/, preset: 'settings', tags: ['providers'] },
  { pattern: /^\/organizations\/[^/]+$/, preset: 'settings', tags: ['organization'] },
];

/** The request path without the query string, the API base or a trailing slash. */
export const pathOf = (url: string | undefined): string => {
  const path = (url ?? '').split(/[?#]/)[0].replace(/^https?:\/\/[^/]+/, '').replace(/^\/api\/v\d+/, '');
  const withSlash = path.startsWith('/') ? path : `/${path}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, '') : withSlash;
};

/** The first path segment — the resource a request belongs to (`/patients/1/balance` → `patients`). */
export const resourceOf = (url: string | undefined): string => pathOf(url).split('/')[1] ?? '';

export interface RouteCache {
  preset: CachePresetName;
  policy: CachePolicy;
  tags: readonly string[];
}

/** The policy the API client applies by itself to a read, or `null` (the network, as before). */
export const routeCacheFor = (url: string | undefined): RouteCache | null => {
  const path = pathOf(url);
  const rule = CACHED_ROUTES.find((candidate) => candidate.pattern.test(path));
  return rule ? { preset: rule.preset, policy: CACHE_PRESETS[rule.preset], tags: rule.tags } : null;
};

/** A change to one resource that other kept answers are built from. */
const ALSO_INVALIDATES: Record<string, readonly string[]> = {
  users: ['users', 'providers'],
  branches: ['branches', 'providers'],
  'service-categories': ['services'],
  'billing-settings': ['billing-settings', 'services', 'providers'],
  organization: ['organization'],
  organizations: ['organization'],
  // #1146: a branch's rooms, weekly hours and holidays are read as `/branches/:id/rooms` — one answer kept under the
  // `branches` tag — but a single one is changed at the top level (`PUT /rooms/:id`). Without this a saved edit made only
  // its own resource stale, so the list kept answering with the values from before the save until its minute ran out.
  rooms: ['branches'],
  'working-hours': ['branches'],
  holidays: ['branches'],
};

/** The tags a saved change to `url` makes stale: its own resource and what is built from it. */
export const tagsForWrite = (url: string | undefined): string[] => {
  const resource = resourceOf(url);
  if (!resource) return [];
  return [...new Set([resource, ...(ALSO_INVALIDATES[resource] ?? [])])];
};

/**
 * Saves the user did not make as a change to clinic data (preferences, read marks, crash reports, print records, chat):
 * they make only their own tags stale, never every list on screen.
 */
const BACKGROUND_WRITES = [
  /^\/users\/me\/preferences$/,
  /^\/notifications(\/|$)/,
  /^\/client-errors$/,
  /^\/report-events$/,
  /^\/announcements\/[^/]+\/dismiss$/,
  /^\/staff-chat(\/|$)/,
  /^\/auth\//,
];
export const isBackgroundWrite = (url: string | undefined): boolean => BACKGROUND_WRITES.some((re) => re.test(pathOf(url)));

/** Moving the development clock changes "today" for every answer — everything is forgotten. */
export const forgetsEverything = (url: string | undefined): boolean => /^\/dev\/clock$/.test(pathOf(url));
