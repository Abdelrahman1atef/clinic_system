/**
 * 021 research R3 (MVP v1.16 §7 rule 9): the patient hub's tabs, one shown at a time. The address carries the tab
 * (`?tab=`); a tab whose data the user may not read is not offered, and a link to it opens *Overview*.
 */
export const HUB_TABS = ['overview', 'visits', 'appointments', 'chart', 'perio', 'skin', 'plans', 'documents', 'billing', 'messages', 'timeline'] as const;
export type HubTab = (typeof HUB_TABS)[number];

export const DEFAULT_HUB_TAB: HubTab = 'overview';

type Can = (resource: string, action: string) => boolean;

/** Each tab with the grant that lets the user read it (§20); Overview and Timeline need Patients Read only. */
const GRANTED: Record<HubTab, (can: Can) => boolean> = {
  overview: () => true,
  visits: (can) => can('encounters', 'read'),
  appointments: (can) => can('appointments', 'read'),
  chart: (can) => can('dental_chart', 'read'),
  perio: (can) => can('perio_chart', 'read'),
  // 038 (MVP v1.34 §27.3 DM9): the skin record — Dermatology Read (only clinics holding the specialty have it).
  skin: (can) => can('derm_chart', 'read'),
  plans: (can) => can('treatment_plans', 'read'),
  // An upload-only user (the Receptionist) still uploads from here; the list shows what they may see (014).
  documents: (can) => can('documents', 'read') || can('documents', 'upload'),
  // 022 US5: money — Invoices Read (a doctor's is the summary: totals and invoices, no payment rows).
  billing: (can) => can('invoices', 'read'),
  // 023 US1: the preferences and the history — Messages Read (a doctor's is the summary: own patients only).
  messages: (can) => can('messages', 'read'),
  timeline: () => true,
};

/** The tabs this user may open, in page order. */
export const hubTabsFor = (can: Can): HubTab[] => HUB_TABS.filter((tab) => GRANTED[tab](can));

export const isHubTab = (value: unknown): value is HubTab => typeof value === 'string' && (HUB_TABS as readonly string[]).includes(value);

/** The tab an old in-page anchor (`#perio`, 014's profile sections) stands for, or null. */
export const hubTabFromHash = (hash: string): HubTab | null => {
  const id = hash.replace(/^#/, '');
  return isHubTab(id) ? id : null;
};

/** The tab to show: the requested one when the user may open it, otherwise Overview. */
export const resolveHubTab = (requested: string | null | undefined, allowed: readonly HubTab[]): HubTab =>
  isHubTab(requested) && allowed.includes(requested) ? requested : DEFAULT_HUB_TAB;

/** The hub address of a patient, on a tab (Overview has no `?tab=`). */
export const hubPath = (patientId: string, tab: HubTab = DEFAULT_HUB_TAB) => (tab === DEFAULT_HUB_TAB ? `/patients/${patientId}` : `/patients/${patientId}?tab=${tab}`);
