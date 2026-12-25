import type { Entitlements } from './entitlement.service';

/**
 * 079 WP-15 T098-04: the twelve directed transitions between the four effective-access states (spec §3 and §4).
 *
 * This file is the **pure** half of the transition engine: the matrix, the direction lookup, the preconditions each direction declares, and the
 * before/after comparison. Nothing here reads a database, takes a lock or writes anything. The transactional half - preview against real rows, the
 * advisory lock, the revision check, the idempotent retry - composes these functions, and is deliberately a separate step so the rules can be tested
 * without one.
 *
 * Why a table rather than twelve functions: the spec's §4 is a table of twelve directions with a "Server" and a "Menu" column, and the reviewer of a
 * direction has to be able to check it against the row it came from. A switch statement hides that; the table is the row.
 */

/** The two bits access is made of (spec §3). Book activation, historical capture and procurement rights are separate state and are not implied. */
export interface AccessBits {
  /** Advanced inventory (I). */
  inventory: boolean;
  /** Full accounting (A). */
  accounting: boolean;
}

export type AccessState = '00' | '01' | '10' | '11';

export const stateOf = ({ inventory, accounting }: AccessBits): AccessState =>
  `${inventory ? '1' : '0'}${accounting ? '1' : '0'}` as AccessState;

/** The bits an organisation's entitlements describe: the capability itself, not the plan's name for it. */
export const bitsOf = (entitlements: Entitlements): AccessBits => ({
  inventory: entitlements.modules.includes('core.inventory'),
  accounting: entitlements.modules.includes('core.accounting'),
});

/** What a direction requires before it may run. Each name is a check the service must answer against real rows. */
export type TransitionCheck =
  | 'book_reconciles'
  | 'opening_verified'
  | 'balances_reconcile'
  | 'stock_valued'
  | 'custody_and_holds_retained'
  | 'single_opening'
  | 'locations_assigned'
  | 'legacy_balances_mapped'
  | 'layers_and_cutoff_reconciled'
  | 'independent_approval'
  | 'capture_obligations_preserved'
  | 'allocations_completed';

export interface TransitionDirection {
  /** 1-12, the row in spec §4. */
  id: number;
  from: AccessState;
  to: AccessState;
  /** What the clinic keeps, in the spec's words - carried here so a refusal can name it. */
  keeps: string;
  /** What the clinic loses. */
  loses: string;
  /** The checks that must pass before the switch, in the order the spec's Server column names them. */
  checks: TransitionCheck[];
  /** A direction that changes a book's shape needs a second person's approval (spec §4 row 9). */
  requiresApproval: boolean;
}

export const DIRECTIONS: readonly TransitionDirection[] = [
  { id: 1, from: '00', to: '01', keeps: 'nothing yet; starts with a verified book, opening and balances', loses: 'nothing', checks: ['book_reconciles', 'opening_verified', 'balances_reconcile'], requiresApproval: false },
  { id: 2, from: '01', to: '00', keeps: 'authorized history, exports, reconciliation, pending obligations', loses: 'new accounting actions', checks: ['capture_obligations_preserved'], requiresApproval: false },
  { id: 3, from: '00', to: '10', keeps: 'nothing yet; starts with operational valuation and verified initial stock', loses: 'nothing', checks: ['stock_valued', 'opening_verified'], requiresApproval: false },
  { id: 4, from: '10', to: '00', keeps: 'custody, holds and history', loses: 'optional movements', checks: ['custody_and_holds_retained'], requiresApproval: false },
  { id: 5, from: '00', to: '11', keeps: 'nothing yet; starts with one opening, one activation, assigned locations', loses: 'nothing', checks: ['single_opening', 'locations_assigned', 'book_reconciles'], requiresApproval: false },
  { id: 6, from: '11', to: '00', keeps: 'history, holds, obligations', loses: 'both sets of new actions', checks: ['custody_and_holds_retained', 'capture_obligations_preserved'], requiresApproval: false },
  { id: 7, from: '01', to: '11', keeps: 'original accounting stock paths', loses: 'nothing', checks: ['legacy_balances_mapped'], requiresApproval: false },
  { id: 8, from: '11', to: '01', keeps: 'accounting stock paths, lot and hold controls', loses: 'inventory-only operations', checks: ['custody_and_holds_retained'], requiresApproval: false },
  { id: 9, from: '10', to: '11', keeps: 'operational stock and valuation', loses: 'nothing', checks: ['layers_and_cutoff_reconciled', 'independent_approval'], requiresApproval: true },
  { id: 10, from: '11', to: '10', keeps: 'operational rights', loses: 'mandatory accounting capture for active books', checks: ['capture_obligations_preserved'], requiresApproval: false },
  { id: 11, from: '01', to: '10', keeps: 'stock continuity', loses: 'nothing', checks: ['legacy_balances_mapped', 'stock_valued'], requiresApproval: false },
  { id: 12, from: '10', to: '01', keeps: 'nothing beyond accounting', loses: 'advanced inventory actions', checks: ['allocations_completed'], requiresApproval: false },
];

/** The direction between two states, or null when the pair is the same state or not one of the twelve. */
export const directionOf = (from: AccessState, to: AccessState): TransitionDirection | null =>
  DIRECTIONS.find((d) => d.from === from && d.to === to) ?? null;

/** The answer a check gives: passed, or refused with the sentence the clinic reads. */
export type CheckResult = { check: TransitionCheck; ok: boolean; detail?: string };

export interface TransitionSnapshot {
  /** Answers for the checks this direction asks for. A missing answer is a failed check, not a pass. */
  results: Partial<Record<TransitionCheck, CheckResult>>;
}

export interface TransitionPreview {
  direction: TransitionDirection;
  allowed: boolean;
  /** The checks that failed, in the direction's own order - what the clinic has to fix. */
  blockers: CheckResult[];
  /** Every check the direction asks for and the answer it got, so a reviewer can see what was asked as well as what failed. */
  checks: CheckResult[];
  requiresApproval: boolean;
}

/**
 * What a switch would do, without doing it. A direction is allowed only when **every** check it declares answered yes: a missing answer is a refusal,
 * because a check nobody ran is not a check that passed - the shape this feature has been bitten by elsewhere in this plan.
 */
export const preview = (direction: TransitionDirection, snapshot: TransitionSnapshot): TransitionPreview => {
  const checks = direction.checks.map((check) => snapshot.results[check] ?? { check, ok: false, detail: 'not answered' });
  const blockers = checks.filter((c) => !c.ok);
  return { direction, allowed: blockers.length === 0, blockers, checks, requiresApproval: direction.requiresApproval };
};

/** The counts a switch must leave equal, compared before and after (spec §4: "quantities, layers, balances, journals, open and closed periods, pending receipts"). */
export interface TransitionTally {
  quantities: number;
  layers: number;
  balances: number;
  journals: number;
  open_periods: number;
  closed_periods: number;
  pending_receipts: number;
}

export type TallyKey = keyof TransitionTally;

export interface TallyDifference {
  key: TallyKey;
  before: number;
  after: number;
  delta: number;
}

/**
 * The before/after comparison. `expect` says which keys a direction may legitimately move: a switch that changes one of the others has done something
 * nobody asked it to, and that is the failure this comparison exists to catch - so an unexpected key is returned as a difference whatever its size, and
 * an expected key that did not move is returned too, because a switch that promised an effect and produced none is as wrong as the other way round.
 */
export const compare = (before: TransitionTally, after: TransitionTally, expect: readonly TallyKey[]): TallyDifference[] => {
  const keys = Object.keys(before) as TallyKey[];
  const differences: TallyDifference[] = [];
  for (const key of keys) {
    const delta = after[key] - before[key];
    const expected = expect.includes(key);
    if (delta !== 0 || expected) differences.push({ key, before: before[key], after: after[key], delta });
  }
  return differences;
};

/** A difference is only acceptable when the key was expected to move; anything else is a refusal with the key named. */
export const unexpectedDifferences = (differences: TallyDifference[], expect: readonly TallyKey[]): TallyDifference[] =>
  differences.filter((d) => !expect.includes(d.key));

/**
 * The revision check (spec §4: "a revision check"). A switch is applied against the revision the caller read; if the organisation's access has moved
 * since, the caller is looking at a stale screen and the switch is refused rather than applied over somebody else's change.
 *
 * `revision` is the organisation's access revision - bumped by every applied switch - and `expected` is what the caller's preview reported.
 */
export type RevisionOutcome = { ok: true } | { ok: false; reason: 'stale'; current: number };

export const revisionGuard = (current: number, expected: number): RevisionOutcome =>
  current === expected ? { ok: true } : { ok: false, reason: 'stale', current };

/**
 * The idempotent retry (spec §4: "deduplicated retries"). A switch carries a key; the same key with the same request answers the result it already
 * produced, and the same key with a **different** request is refused - a key reused for another intent is a bug in the caller, and answering it with the
 * first result would apply the wrong switch silently.
 */
export interface AppliedSwitch {
  key: string;
  directionId: number;
  revision: number;
  appliedAt: string;
}

export type RetryOutcome = { kind: 'first' } | { kind: 'replay'; applied: AppliedSwitch } | { kind: 'conflict'; applied: AppliedSwitch };

export const retryGuard = (key: string, directionId: number, applied: AppliedSwitch | null): RetryOutcome => {
  if (!applied || applied.key !== key) return { kind: 'first' };
  return applied.directionId === directionId ? { kind: 'replay', applied } : { kind: 'conflict', applied };
};
