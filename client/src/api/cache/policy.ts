/**
 * 069 (client data cache): how a view gets its data — the strategies, the named presets, and the helper that picks one
 * from what the data is like. Pure: no React, no network, no browser storage.
 *
 * | Strategy                 | First answer                         | Network                               | Good for                          |
 * |--------------------------|--------------------------------------|---------------------------------------|-----------------------------------|
 * | `network-only`           | the network                          | every time, nothing kept              | money, one-off reads, exports     |
 * | `network-first`          | the network                          | every time; the last answer if down   | live boards, queues               |
 * | `cache-first`            | the kept answer while it is fresh    | only when missing or no longer fresh  | catalogues, settings              |
 * | `stale-while-revalidate` | the kept answer at once, even if old | in the background when not fresh      | records and lists you return to   |
 * | `cache-only`             | the kept answer, never the network   | never (fails when nothing is kept)    | showing what another view loaded  |
 */

export type CacheStrategy = 'network-only' | 'network-first' | 'cache-first' | 'stale-while-revalidate' | 'cache-only';

export interface CachePolicy {
  strategy: CacheStrategy;
  /** Milliseconds an answer counts as fresh (served without asking the network). */
  freshFor: number;
  /** Milliseconds an answer may still be shown at all (as a stale answer or a fallback) and is kept in memory. */
  keepFor: number;
  /** Ask again when the tab comes back into view and the answer is no longer fresh (views using the hook). */
  revalidateOnFocus: boolean;
  /**
   * `true`: any change the user saves makes this answer stale (it may depend on many records — a list, a summary).
   * `false`: only a change to its own resource does (catalogues and settings name their tags).
   */
  volatile: boolean;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** The named policies. A view names one of these, or describes its data and lets `choosePolicy` pick. */
export const CACHE_PRESETS = {
  /** Catalogues that change a few times a month: services, roles, permissions, drug and clinical catalogues, templates. */
  reference: { strategy: 'cache-first', freshFor: 10 * MINUTE, keepFor: 30 * MINUTE, revalidateOnFocus: false, volatile: false },
  /** Clinic set-up that an Owner may change during the day: branches, rooms, hours, providers, organisation switches. */
  settings: { strategy: 'cache-first', freshFor: 1 * MINUTE, keepFor: 30 * MINUTE, revalidateOnFocus: false, volatile: false },
  /** One record you open again and again: a patient's profile, a visit, a plan. Shown at once, refreshed behind. */
  record: { strategy: 'stale-while-revalidate', freshFor: 30 * SECOND, keepFor: 10 * MINUTE, revalidateOnFocus: true, volatile: true },
  /** Lists and searches: patients, appointments, invoices list. Shown at once, refreshed behind. */
  list: { strategy: 'stale-while-revalidate', freshFor: 15 * SECOND, keepFor: 5 * MINUTE, revalidateOnFocus: true, volatile: true },
  /** Changes every few seconds: today's board, the waiting room, notifications. The last answer only when the service is down. */
  live: { strategy: 'network-first', freshFor: 0, keepFor: 2 * MINUTE, revalidateOnFocus: true, volatile: true },
  /** Money and anything a decision is taken on: balances, payments, invoice totals, cash counts. Never a kept figure. */
  money: { strategy: 'network-only', freshFor: 0, keepFor: 0, revalidateOnFocus: true, volatile: true },
  /** Asked once for one action: exports, downloads, previews, file contents. */
  oneOff: { strategy: 'network-only', freshFor: 0, keepFor: 0, revalidateOnFocus: false, volatile: true },
} as const satisfies Record<string, CachePolicy>;

export type CachePresetName = keyof typeof CACHE_PRESETS;

/** What a view knows about its data — enough for `choosePolicy` to pick the method. */
export interface DataTraits {
  /** How often the data changes while someone looks at it. */
  changes: 'rarely' | 'sometimes' | 'often' | 'constantly';
  /** What showing an old answer costs: `none` (labels, pick lists), `low` (a list you can refresh), `high` (money, clinical decisions). */
  staleRisk: 'none' | 'low' | 'high';
  /** Read once for one action (an export, a download, a preview): never kept. */
  oneOff?: boolean;
}

export interface PolicyChoice {
  preset: CachePresetName;
  policy: CachePolicy;
  /** Why this method — for code review and the developer console. */
  reason: string;
}

const choice = (preset: CachePresetName, reason: string): PolicyChoice => ({ preset, policy: CACHE_PRESETS[preset], reason });

/**
 * The helper that picks the best fetching method for a view's data. The rules, first match wins:
 * 1. one-off reads are never kept → `network-only`;
 * 2. a high cost of being stale (money, clinical decisions) → `network-only`;
 * 3. data that changes constantly → `network-first` (the last answer only when the service is unreachable);
 * 4. data that changes often or sometimes → `stale-while-revalidate` (instant, then refreshed);
 * 5. data that changes rarely → `cache-first` (long-lived when staleness costs nothing, one minute otherwise).
 */
export const choosePolicy = (traits: DataTraits): PolicyChoice => {
  if (traits.oneOff) return choice('oneOff', 'read once for one action: always the network, nothing kept');
  if (traits.staleRisk === 'high') return choice('money', 'an old answer could mislead a decision: always the network');
  if (traits.changes === 'constantly') return choice('live', 'changes every few seconds: the network first, the last answer only when it is unreachable');
  if (traits.changes === 'often') return choice('list', 'changes often: show the kept answer at once and refresh it in the background');
  if (traits.changes === 'sometimes') return choice('record', 'changes now and then: show the kept answer at once and refresh it when older than 30 s');
  if (traits.staleRisk === 'none') return choice('reference', 'rarely changes and an old answer is harmless: kept for 10 minutes');
  return choice('settings', 'rarely changes but should follow an edit soon: kept for 1 minute');
};

/** What a caller may pass wherever a policy is expected: a preset name, a full policy, or traits for `choosePolicy`. */
export type PolicyInput = CachePresetName | CachePolicy | DataTraits;

const isPolicy = (value: PolicyInput): value is CachePolicy => typeof value === 'object' && 'strategy' in value;

export const resolvePolicy = (input: PolicyInput): CachePolicy => {
  if (typeof input === 'string') return CACHE_PRESETS[input];
  if (isPolicy(input)) return input;
  return choosePolicy(input).policy;
};

/** Whether a policy keeps answers at all (`network-only` never does). */
export const keepsAnswers = (policy: CachePolicy): boolean => policy.strategy !== 'network-only' && policy.keepFor > 0;
