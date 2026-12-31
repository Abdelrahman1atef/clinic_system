import type { FlagState, StoreEntry, StoreState, WithheldReason } from '../../api/plan';
import type { BadgeVariant } from '../ui';

/**
 * 079 WP-24 T140-01 (G74, LIFE-02): the store's states as the portal shows them.
 *
 * The server decides every state - the page groups what it is given and words it, and derives nothing. That is the property the read exists for: a module
 * the API refuses must never read as buyable, so nothing here can turn one state into another.
 */

/** The order the page shows the groups in: what the clinic has, what it can add, what waits on something, what it cannot have. */
export const STORE_STATES: readonly StoreState[] = ['owned', 'eligible', 'dependent', 'withheld'];

export const STATE_BADGE: Record<StoreState, BadgeVariant> = {
  owned: 'success',
  eligible: 'info',
  dependent: 'warning',
  // Not an error: the clinic is not being refused something it should have. The module is simply not for sale to it.
  withheld: 'neutral',
};

/** The modules of each state, in the server's own order. */
export const groupByState = (entries: readonly StoreEntry[]): Record<StoreState, StoreEntry[]> =>
  STORE_STATES.reduce(
    (groups, state) => ({ ...groups, [state]: entries.filter((entry) => entry.state === state) }),
    {} as Record<StoreState, StoreEntry[]>
  );

/**
 * The line a refusal carries, as a translation key. `flag` splits on the switch's own state, because a switch that is off for ever and one that is on but
 * has not started are different things to a clinic owner - only the second becomes `upcoming` when T083 lands. A reason with no words of its own returns
 * null rather than invented copy.
 */
export const reasonKey = (reason: WithheldReason | null | undefined, flagState?: FlagState | null): string | null => {
  if (!reason) return null;
  if (reason === 'flag') return flagState === 'not_started' ? 'planStore.reason_flag_not_started' : 'planStore.reason_flag';
  if (reason === 'plan') return 'planStore.reason_plan';
  if (reason === 'specialty') return 'planStore.reason_specialty';
  if (reason === 'override') return 'planStore.reason_override';
  if (reason === 'prerequisite') return 'planStore.reason_prerequisite';
  return null;
};

/** The line under a store entry's name, or null when the entry needs none. */
export const withheldReasonKey = (entry: Pick<StoreEntry, 'state' | 'withheld_by' | 'flag_state'>): string | null =>
  entry.state === 'withheld' ? reasonKey(entry.withheld_by, entry.flag_state) : null;

export interface RefusalCopy {
  title: string;
  body: string;
}

/**
 * The sentence a refusal shows at the point of refusal, by reason.
 *
 * The general pair stays the fallback: a session that carries no reason - an older server - keeps the wording it had, rather than being given a guess. The
 * reason-specific pairs exist so a clinic is not told to look at its plan for a module a plan cannot grant, and so a switch that has not started reads as
 * not yet in force rather than as broken.
 */
export const refusalCopy = (reason: WithheldReason | null | undefined, flagState?: FlagState | null): RefusalCopy => {
  if (reason === 'specialty') return { title: 'plan.notInPlan.specialty_title', body: 'plan.notInPlan.specialty_body' };
  if (reason === 'override') return { title: 'plan.notInPlan.override_title', body: 'plan.notInPlan.override_body' };
  if (reason === 'flag') {
    return flagState === 'not_started'
      ? { title: 'plan.notInPlan.not_started_title', body: 'plan.notInPlan.not_started_body' }
      : { title: 'plan.notInPlan.flag_title', body: 'plan.notInPlan.flag_body' };
  }
  if (reason === 'prerequisite') return { title: 'plan.notInPlan.prerequisite_title', body: 'plan.notInPlan.prerequisite_body' };
  return { title: 'plan.notInPlan.title', body: 'plan.notInPlan.body' };
};
