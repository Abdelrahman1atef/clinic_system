import * as repo from './site-event.repository';

/**
 * 031 (MVP v1.26 §26 G20; LANDING §8; research R9): privacy-first site statistics. Only allow-listed event names and
 * property keys are kept, values cut short; no address, user agent or anything that could name a visitor is stored.
 * Rows older than 13 months go in the daily job.
 */
export const EVENT_NAMES = [
  'landing_view', 'journey_started', 'journey_skipped', 'explore_mode_selected', 'body_region_selected', 'specialty_selected',
  'workspace_preview_viewed', 'specialty_request_opened', 'specialty_request_submitted', 'demo_started', 'demo_step_viewed',
  'demo_completed', 'cta_clicked', 'demo_request_submitted', 'pricing_viewed', 'plan_selected', 'signup_started',
  // 033 (MVP v1.28 G30)
  'body_zoom_out', 'workspace_card_opened', 'workspace_build_skipped', 'journey_back',
] as const;

export const PROP_KEYS = [
  'specialty', 'status', 'via', 'mode', 'region', 'step', 'cta', 'location', 'plan', 'design_partner', 'utm_source', 'utm_medium', 'utm_campaign', 'referrer_domain', 'device',
  // 033 (MVP v1.28 G30)
  'card', 'depth', 'skipped', 'stage',
] as const;

export const MAX_EVENTS = 20;
const RETENTION_MONTHS = 13;

export interface IncomingEvent {
  name?: unknown;
  props?: unknown;
  session_id?: unknown;
  language?: unknown;
  path?: unknown;
}

const SESSION = /^[0-9a-f-]{8,36}$/i;

const cleanProps = (props: unknown): Record<string, string> => {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return {};
  return Object.fromEntries(
    Object.entries(props as Record<string, unknown>)
      .filter(([key, value]) => (PROP_KEYS as readonly string[]).includes(key) && ['string', 'number', 'boolean'].includes(typeof value))
      .map(([key, value]) => [key, String(value).slice(0, 64)])
  );
};

/** Keeps what is allowed and drops the rest silently; answers how many were stored. */
export const record = async (events: IncomingEvent[], now: Date = new Date()): Promise<number> => {
  const rows = events
    .slice(0, MAX_EVENTS)
    .filter((e) => typeof e.name === 'string' && (EVENT_NAMES as readonly string[]).includes(e.name) && typeof e.session_id === 'string' && SESSION.test(e.session_id))
    .map((e) => ({
      name: e.name as string,
      props: cleanProps(e.props),
      session_id: (e.session_id as string).slice(0, 36),
      language: e.language === 'en' ? 'en' : 'ar',
      path: typeof e.path === 'string' ? e.path.split('?')[0].slice(0, 200) : '/',
      occurred_on: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
    }));
  if (rows.length) await repo.createMany(rows);
  return rows.length;
};

export const cleanup = (now: Date = new Date()) => {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
  return repo.deleteOlderThan(cutoff);
};

/** The funnel's visitor steps (G12/G20): distinct sessions reaching each step in the period. */
export const VISITOR_STEPS: { step: string; events: readonly string[] }[] = [
  { step: 'visit', events: ['landing_view'] },
  { step: 'engaged', events: ['journey_started', 'journey_skipped', 'explore_mode_selected'] },
  { step: 'explored', events: ['body_region_selected'] },
  { step: 'specialty_chosen', events: ['specialty_selected'] },
  { step: 'fit_shown', events: ['workspace_preview_viewed'] },
  { step: 'demand_captured', events: ['specialty_request_submitted'] },
  { step: 'proof', events: ['demo_started'] },
  { step: 'proof_completed', events: ['demo_completed'] },
  { step: 'intent', events: ['cta_clicked', 'demo_request_submitted', 'signup_started'] },
];

export const visitorSteps = async (from: Date, to: Date, language: string | null) => {
  const counts = await repo.sessionsByName(from, to, language);
  return VISITOR_STEPS.map(({ step, events }) => ({ step, sessions: Math.max(0, ...events.map((name) => counts.get(name) ?? 0)) }));
};
