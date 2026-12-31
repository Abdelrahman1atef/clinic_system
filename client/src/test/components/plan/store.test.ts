import { describe, it, expect } from 'vitest';
import { groupByState, refusalCopy, reasonKey, STATE_BADGE, STORE_STATES, withheldReasonKey } from '../../../components/plan/store';
import type { StoreEntry } from '../../../api/plan';

/**
 * 079 WP-24 T140-01 (G74, LIFE-02): the page's reading of the server's four states.
 *
 * What is asserted here is the wording and the grouping only - the states themselves come from the server, and the page must not move a module between
 * them. The cases that matter are the ones where two refusals would otherwise read alike: a switch that is off and one that has not started, and a
 * refusal a plan cannot fix.
 */
const entry = (over: Partial<StoreEntry> & Pick<StoreEntry, 'key' | 'state'>): StoreEntry => ({
  kind: 'records',
  specialty: 'core',
  name_key: `modules.${over.key}.name`,
  missing_prerequisite: null,
  withheld_by: null,
  flag_state: null,
  ...over,
});

describe('the store groups', () => {
  it('keeps the server order inside each state, and answers every state', () => {
    const entries = [
      entry({ key: 'core.patients', state: 'owned' }),
      entry({ key: 'dental.perio', state: 'dependent', missing_prerequisite: 'dental.chart' }),
      entry({ key: 'core.followups', state: 'eligible' }),
      entry({ key: 'dental.chart', state: 'withheld', withheld_by: 'specialty' }),
      entry({ key: 'core.billing', state: 'owned' }),
    ];
    const groups = groupByState(entries);
    expect(STORE_STATES).toEqual(['owned', 'eligible', 'dependent', 'withheld']);
    expect(groups.owned.map((e) => e.key)).toEqual(['core.patients', 'core.billing']);
    expect(groups.eligible.map((e) => e.key)).toEqual(['core.followups']);
    expect(groups.dependent.map((e) => e.key)).toEqual(['dental.perio']);
    expect(groups.withheld.map((e) => e.key)).toEqual(['dental.chart']);
  });

  it('gives every state a badge and an empty list when nothing is in it', () => {
    for (const state of STORE_STATES) expect(STATE_BADGE[state]).toBeTruthy();
    const groups = groupByState([]);
    for (const state of STORE_STATES) expect(groups[state]).toEqual([]);
  });
});

describe('the line under a module', () => {
  it('tells a switch that is off from one that has not started', () => {
    expect(reasonKey('flag', 'off')).toBe('planStore.reason_flag');
    expect(reasonKey('flag', 'not_started')).toBe('planStore.reason_flag_not_started');
    // A switch reported without a state is off: the safe reading is the one that does not promise a start date.
    expect(reasonKey('flag', null)).toBe('planStore.reason_flag');
  });

  it('names each refusal the resolver can give, and says nothing it has no words for', () => {
    expect(reasonKey('plan', null)).toBe('planStore.reason_plan');
    expect(reasonKey('specialty', null)).toBe('planStore.reason_specialty');
    expect(reasonKey('override', null)).toBe('planStore.reason_override');
    expect(reasonKey('prerequisite', null)).toBe('planStore.reason_prerequisite');
    expect(reasonKey(null)).toBeNull();
  });

  it('puts a reason under a withheld module only - an eligible one carries none', () => {
    expect(withheldReasonKey(entry({ key: 'dental.chart', state: 'withheld', withheld_by: 'specialty' }))).toBe('planStore.reason_specialty');
    expect(withheldReasonKey(entry({ key: 'core.inventory', state: 'withheld', withheld_by: 'flag', flag_state: 'not_started' }))).toBe(
      'planStore.reason_flag_not_started'
    );
    expect(withheldReasonKey(entry({ key: 'core.followups', state: 'eligible' }))).toBeNull();
    expect(withheldReasonKey(entry({ key: 'core.patients', state: 'owned' }))).toBeNull();
  });
});

describe('the sentence at the point of refusal', () => {
  it('does not point a clinic at its plan for a refusal a plan cannot fix', () => {
    expect(refusalCopy('specialty').title).toBe('plan.notInPlan.specialty_title');
    expect(refusalCopy('override').title).toBe('plan.notInPlan.override_title');
    expect(refusalCopy('flag', 'off').title).toBe('plan.notInPlan.flag_title');
    expect(refusalCopy('prerequisite').title).toBe('plan.notInPlan.prerequisite_title');
  });

  it('reads a switch that has not started as not yet in force, not as broken', () => {
    expect(refusalCopy('flag', 'not_started').title).toBe('plan.notInPlan.not_started_title');
    expect(refusalCopy('flag', 'not_started').title).not.toBe(refusalCopy('flag', 'off').title);
  });

  it('keeps the general wording when the session carries no reason at all', () => {
    expect(refusalCopy(null)).toEqual({ title: 'plan.notInPlan.title', body: 'plan.notInPlan.body' });
    expect(refusalCopy(undefined)).toEqual({ title: 'plan.notInPlan.title', body: 'plan.notInPlan.body' });
    expect(refusalCopy('plan')).toEqual({ title: 'plan.notInPlan.title', body: 'plan.notInPlan.body' });
  });
});
