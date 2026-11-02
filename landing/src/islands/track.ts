/**
 * 031 (MVP v1.26 §26 G20; LANDING §8; research R9): privacy-first site statistics — anonymous events with a random
 * per-tab session id (sessionStorage), batched and sent to the public API; no cookie, no personal data, never blocking.
 * Event names and property keys are allow-listed here and again on the server.
 */
import { baseOf } from './base';

export type SiteEventName =
  | 'landing_view'
  | 'journey_started'
  | 'journey_skipped'
  | 'explore_mode_selected'
  | 'body_region_selected'
  | 'specialty_selected'
  | 'workspace_preview_viewed'
  | 'specialty_request_opened'
  | 'specialty_request_submitted'
  | 'demo_started'
  | 'demo_step_viewed'
  | 'demo_completed'
  | 'cta_clicked'
  | 'demo_request_submitted'
  | 'pricing_viewed'
  | 'plan_selected'
  | 'signup_started'
  // 033 (MVP v1.28 G30)
  | 'body_zoom_out'
  | 'workspace_card_opened'
  | 'workspace_build_skipped'
  | 'journey_back';

export const EVENT_NAMES: readonly SiteEventName[] = [
  'landing_view', 'journey_started', 'journey_skipped', 'explore_mode_selected', 'body_region_selected', 'specialty_selected',
  'workspace_preview_viewed', 'specialty_request_opened', 'specialty_request_submitted', 'demo_started', 'demo_step_viewed',
  'demo_completed', 'cta_clicked', 'demo_request_submitted', 'pricing_viewed', 'plan_selected', 'signup_started',
  'body_zoom_out', 'workspace_card_opened', 'workspace_build_skipped', 'journey_back',
];

export const PROP_KEYS =['specialty', 'status', 'via', 'mode', 'region', 'step', 'cta', 'location', 'plan', 'design_partner', 'utm_source', 'utm_medium', 'utm_campaign', 'referrer_domain', 'device', 'card', 'depth', 'skipped', 'stage'] as const;
export type PropKey = (typeof PROP_KEYS)[number];
export type EventProps = Partial<Record<PropKey, string | number | boolean>>;

const SESSION_KEY = 'clinic-site.session';
const FLUSH_MS = 2000;

interface QueuedEvent {
  name: SiteEventName;
  props: Record<string, string>;
  session_id: string;
  language: string;
  path: string;
}

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let endpoint = '';

const sessionId = (): string => {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const created = crypto.randomUUID();
    sessionStorage.setItem(SESSION_KEY, created);
    return created;
  } catch {
    return '00000000-0000-4000-8000-000000000000';
  }
};

/** Only allow-listed keys, values as short strings. */
export const cleanProps = (props: EventProps = {}): Record<string, string> =>
  Object.fromEntries(
    Object.entries(props)
      .filter(([key, value]) => (PROP_KEYS as readonly string[]).includes(key) && value !== undefined && value !== null)
      .map(([key, value]) => [key, String(value).slice(0, 64)])
  );

export const configureTracking = (apiBase: string) => {
  endpoint = `${baseOf(apiBase)}/api/public/events`;
};

export const flush = () => {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!endpoint || queue.length === 0) return;
  const body = JSON.stringify({ events: queue.splice(0, 20) });
  try {
    // `keepalive` survives the page closing like a beacon, and (unlike a beacon) may send JSON across origins.
    void fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
  } catch {
    // statistics never get in the visitor's way
  }
  if (queue.length) timer = setTimeout(flush, FLUSH_MS);
};

export const track = (name: SiteEventName, props?: EventProps) => {
  if (typeof window === 'undefined') return;
  queue.push({
    name,
    props: cleanProps(props),
    session_id: sessionId(),
    language: document.documentElement.lang === 'ar' ? 'ar' : 'en',
    path: window.location.pathname.slice(0, 200),
  });
  if (!timer) timer = setTimeout(flush, FLUSH_MS);
};

const isEventName = (value: string | undefined): value is SiteEventName => !!value && (EVENT_NAMES as readonly string[]).includes(value);

/** `data-track-plan="clinic"` → `{ plan: 'clinic' }` (the `data-track-*` attributes of a marked element). */
export const propsOf = (element: HTMLElement): EventProps =>
  Object.fromEntries(
    Object.entries(element.dataset)
      .filter(([key]) => key.startsWith('track') && key !== 'track' && key !== 'trackView')
      .map(([key, value]) => [key.slice(5).toLowerCase(), value ?? ''])
  ) as EventProps;

/**
 * The static pages' statistics without an island: an element marked `data-track-view="<event>"` is counted when the page
 * opens, and a click on one marked `data-track="<event>"` (a link or a button) is counted — sent at once for a link, as
 * the page is about to change.
 */
export const trackMarkedElements = (apiBase: string, root: Document = document) => {
  configureTracking(apiBase);
  root.querySelectorAll<HTMLElement>('[data-track-view]').forEach((element) => {
    if (isEventName(element.dataset.trackView)) track(element.dataset.trackView, propsOf(element));
  });
  root.addEventListener('click', (event) => {
    const element = (event.target as Element | null)?.closest?.<HTMLElement>('[data-track]');
    if (!element || !isEventName(element.dataset.track)) return;
    track(element.dataset.track, propsOf(element));
    if (element instanceof HTMLAnchorElement) flush();
  });
};

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flush);
}
