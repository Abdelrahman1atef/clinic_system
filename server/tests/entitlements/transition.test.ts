import { describe, it, expect } from '@jest/globals';
import {
  DIRECTIONS, bitsOf, compare, directionOf, preview, retryGuard, revisionGuard, stateOf, unexpectedDifferences,
  type CheckResult, type TransitionCheck, type TransitionDirection, type TransitionTally,
} from '../../src/modules/entitlement/transition';
import type { Entitlements } from '../../src/modules/entitlement/entitlement.service';

/**
 * 079 WP-15 T098-04, the pure half: the twelve directions, the preview that refuses on any unanswered check, and the before/after comparison. No
 * database is involved, so these cases run everywhere - which is the point of keeping the rules out of the transaction.
 */
const pass = (check: TransitionCheck): CheckResult => ({ check, ok: true });
const fail = (check: TransitionCheck, detail = 'refused'): CheckResult => ({ check, ok: false, detail });
const answers = (direction: TransitionDirection, results: CheckResult[]) =>
  Object.fromEntries(results.map((r) => [r.check, r])) as Partial<Record<TransitionCheck, CheckResult>>;

const entitlements = (modules: string[]): Entitlements => ({ modules, readOnlyModules: [], features: modules, sources: {} });

describe('the twelve directions', () => {
  it('covers every ordered pair of the four states exactly once', () => {
    const states = ['00', '01', '10', '11'] as const;
    const pairs = states.flatMap((from) => states.filter((to) => to !== from).map((to) => `${from}->${to}`));
    const covered = DIRECTIONS.map((d) => `${d.from}->${d.to}`);
    expect(covered.slice().sort()).toEqual(pairs.slice().sort());
    expect(new Set(covered).size).toBe(12);
    expect(DIRECTIONS.map((d) => d.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('names a check for every direction, and asks for approval only where a book changes shape', () => {
    for (const direction of DIRECTIONS) expect(direction.checks.length).toBeGreaterThan(0);
    expect(DIRECTIONS.filter((d) => d.requiresApproval).map((d) => d.id)).toEqual([9]);
  });

  it('answers the direction between two states, and null for a pair that is not one of the twelve', () => {
    expect(directionOf('00', '11')?.id).toBe(5);
    expect(directionOf('11', '00')?.id).toBe(6);
    expect(directionOf('01', '01')).toBeNull();
  });
});

describe('the states an organisation is in', () => {
  it('reads the two bits from the capability keys, not from a plan name', () => {
    expect(stateOf({ inventory: false, accounting: false })).toBe('00');
    expect(stateOf({ inventory: true, accounting: false })).toBe('10');
    expect(stateOf({ inventory: false, accounting: true })).toBe('01');
    expect(stateOf({ inventory: true, accounting: true })).toBe('11');
    expect(bitsOf(entitlements(['core.inventory']))).toEqual({ inventory: true, accounting: false });
    expect(bitsOf(entitlements(['core.accounting', 'core.patients']))).toEqual({ inventory: false, accounting: true });
    // A read-only module is not entitled: its records stay readable and the capability is not the clinic's.
    expect(bitsOf({ modules: [], readOnlyModules: ['core.inventory'], features: [], sources: {} })).toEqual({ inventory: false, accounting: false });
  });
});

describe('the preview', () => {
  const direction = DIRECTIONS.find((d) => d.id === 1)!;

  it('allows a direction only when every check it declares answered yes', () => {
    const allowed = preview(direction, { results: answers(direction, direction.checks.map(pass)) });
    expect(allowed.allowed).toBe(true);
    expect(allowed.blockers).toEqual([]);
  });

  it('refuses on one failed check, and names it', () => {
    const [first, ...rest] = direction.checks;
    const refused = preview(direction, { results: answers(direction, [fail(first, 'the book does not reconcile'), ...rest.map(pass)]) });
    expect(refused.allowed).toBe(false);
    expect(refused.blockers.map((b) => b.check)).toEqual([first]);
    expect(refused.blockers[0].detail).toBe('the book does not reconcile');
  });

  it('refuses a check nobody answered, because an unasked check is not a passed one', () => {
    const partial = direction.checks.slice(0, -1).map(pass);
    const refused = preview(direction, { results: answers(direction, partial) });
    expect(refused.allowed).toBe(false);
    expect(refused.blockers).toHaveLength(1);
    expect(refused.blockers[0].detail).toBe('not answered');
  });

  it('shows every check it asked, not only the failures', () => {
    const shown = preview(direction, { results: answers(direction, direction.checks.map(pass)) });
    expect(shown.checks.map((c) => c.check)).toEqual(direction.checks);
  });
});

describe('the before/after comparison', () => {
  const before: TransitionTally = { quantities: 10, layers: 3, balances: 4, journals: 7, open_periods: 1, closed_periods: 2, pending_receipts: 1 };

  it('reports a key that moved although the direction did not expect it to', () => {
    const after = { ...before, journals: 8 };
    const differences = compare(before, after, ['quantities']);
    expect(unexpectedDifferences(differences, ['quantities']).map((d) => d.key)).toEqual(['journals']);
  });

  it('reports an expected key that did not move, because a promised effect that did not happen is a failure too', () => {
    const differences = compare(before, { ...before }, ['quantities']);
    expect(differences).toEqual([{ key: 'quantities', before: 10, after: 10, delta: 0 }]);
    expect(unexpectedDifferences(differences, ['quantities'])).toEqual([]);
  });

  it('is silent when nothing moved and nothing was expected to', () => {
    expect(compare(before, { ...before }, [])).toEqual([]);
  });

  it('reports the delta of a key that moved as expected', () => {
    const differences = compare(before, { ...before, quantities: 12 }, ['quantities']);
    expect(differences).toEqual([{ key: 'quantities', before: 10, after: 12, delta: 2 }]);
  });
});

describe('the revision check', () => {
  it('accepts the revision the caller read, and refuses one that has moved', () => {
    expect(revisionGuard(7, 7)).toEqual({ ok: true });
    expect(revisionGuard(8, 7)).toEqual({ ok: false, reason: 'stale', current: 8 });
  });
});

describe('the idempotent retry', () => {
  const applied = { key: 'k-1', directionId: 5, revision: 3, appliedAt: '2026-12-24T21:00:00.000Z' };

  it('lets a first call through', () => {
    expect(retryGuard('k-1', 5, null)).toEqual({ kind: 'first' });
    expect(retryGuard('k-2', 5, applied)).toEqual({ kind: 'first' });
  });

  it('answers the same key and the same direction with the result it already produced', () => {
    expect(retryGuard('k-1', 5, applied)).toEqual({ kind: 'replay', applied });
  });

  it('refuses the same key used for a different direction rather than replaying the wrong switch', () => {
    expect(retryGuard('k-1', 6, applied)).toEqual({ kind: 'conflict', applied });
  });
});
