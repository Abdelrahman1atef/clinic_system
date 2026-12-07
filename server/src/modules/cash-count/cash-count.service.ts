import { AppError, conflict, forbidden, notFound } from '../../shared/errors';
import { amount, fromUnits, toUnits } from '../../shared/currency-context';
import { lockCustody } from '../../shared/custody-lock';
import { personRef } from '../../shared/person';
import { addDays, startOfDayInZone } from '../../shared/time';
import * as auditService from '../audit/audit.service';
import * as branchService from '../branch/branch.service';
import * as permissionService from '../permission/permission.service';
import * as invoiceRepo from '../invoice/invoice.repository';
import * as billingRepo from '../billing/billing.repository';
import * as repo from './cash-count.repository';
import { ENTITY_TYPE, type Resolution } from './cash-count.constants';
import { differenceOf, expectedOf, floatOf, mayCount, mayReview, stateOf } from './cash-count.rules';

/**
 * v1.63.13 (MVP §12 rule 47): the cash count - the accountant counts one cashier's cash in one branch and the system compares it with the cash the
 * cashier should hold. Nothing here creates or changes a payment, refund, invoice or credit note: a count is one new record, never edited, only
 * reviewed (a shortage or surplus gets a decision, not money) or voided (the latest one, by the Owner).
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}
export interface Meta {
  ip_address?: string | null;
  user_agent?: string | null;
}
/** `all` = anyone's position and counts; `self` = only the reader's own (a Doctor's, Assistant's or Receptionist's (a) read, any narrower custom grant). Fails closed. */
export type Scope = 'all' | 'self';

const fieldError = (field: string, key: string) => new AppError(422, key, [{ field, key }]);

// ---- the custody figures ---------------------------------------------------------------------------------------------

interface Figures {
  /** Minor units. */
  received: number;
  refunded: number;
  custody_outflow: number;
  /** Card, bank transfer, other: shown for information, never custody. */
  non_cash: { method: string; received: number; refunded: number }[];
}

/** Cash received and refunded, and the other methods apart, from the rows of `[from, to)`. */
const figuresOf = async (org: string, cashier: string, branch: string, from: Date, to: Date | null, excludeCountId: string, tx?: repo.Tx): Promise<Figures> => {
  const sums = await repo.sumByMethod(org, cashier, branch, from, to, tx);
  const outflow = await repo.sumCustodyOutflow({ organization_id: org, cashier_id: cashier, branch_id: branch, from, to, excludeCountId }, tx);
  const f: Figures = { received: 0, refunded: 0, custody_outflow: toUnits(outflow), non_cash: [] };
  const other = new Map<string, { received: number; refunded: number }>();
  for (const s of sums) {
    const units = toUnits(s.total);
    const key = s.kind === 'refund' ? 'refunded' : 'received';
    if (s.method === 'cash') f[key] += units;
    else {
      const m = other.get(s.method) ?? { received: 0, refunded: 0 };
      m[key] += units;
      other.set(s.method, m);
    }
  }
  f.non_cash = [...other].sort(([a], [b]) => a.localeCompare(b)).map(([method, m]) => ({ method, ...m }));
  return f;
};

const nonCashOf = (f: Figures) => f.non_cash.map((m) => ({ method: m.method, received: fromUnits(m.received), refunded: fromUnits(m.refunded), net: fromUnits(m.received - m.refunded) }));

// ---- presentation ----------------------------------------------------------------------------------------------------

const money = (v: { toString(): string } | null) => (v === null ? null : amount(v));

export const present = (c: repo.CountRow) => {
  const state = stateOf({ is_baseline: c.is_baseline, voided_at: c.voided_at, resolution: c.resolution, difference_units: c.difference === null ? null : toUnits(c.difference.toString()) });
  return {
    id: c.id,
    branch: { id: c.branch.id, name: c.branch.name, name_ar: c.branch.name_ar },
    cashier: personRef(c.cashier),
    counted_by: personRef(c.counter),
    counted_at: c.counted_at,
    period_from: c.period_from,
    is_baseline: c.is_baseline,
    /** baseline | balanced | open (a difference nobody reviewed) | reviewed | voided. */
    state,
    opening_amount: money(c.opening_amount),
    cash_received: money(c.cash_received),
    cash_refunded: money(c.cash_refunded),
    custody_movements: c.custody_movements.map((movement) => ({
      id: movement.id, kind: movement.kind, amount: amount(movement.amount), recorded_at: movement.recorded_at, reason: movement.reason,
    })),
    expected_amount: money(c.expected_amount),
    counted_amount: amount(c.counted_amount),
    handed_over_amount: amount(c.handed_over_amount),
    float_amount: amount(c.float_amount),
    /** counted - expected: negative = shortage, positive = surplus; null on a baseline. */
    difference: money(c.difference),
    note: c.note,
    resolution: c.resolution ? { resolution: c.resolution, note: c.resolution_note, resolved_by: c.resolver ? personRef(c.resolver) : null, resolved_at: c.resolved_at } : null,
    voided: c.voided_at ? { voided_at: c.voided_at, voided_by: c.voider ? personRef(c.voider) : null, reason: c.void_reason } : null,
    created_at: c.created_at,
  };
};

const audit = (actor: Actor, meta: Meta, c: { id: string; branch_id: string }, action: 'update', description: string, changes?: Record<string, unknown>) =>
  void auditService.record({
    organization_id: actor.organization_id,
    branch_id: c.branch_id,
    user_id: actor.id,
    action,
    entity_type: ENTITY_TYPE,
    entity_id: c.id,
    description,
    changes: changes as never,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

const auditCustody = (actor: Actor, meta: Meta, movement: { id: string; branch_id: string }, description: string, changes?: Record<string, unknown>) =>
  void auditService.record({
    organization_id: actor.organization_id, branch_id: movement.branch_id, user_id: actor.id, action: 'create',
    entity_type: 'cash_custody_movement', entity_id: movement.id, description, changes: changes as never,
    ip_address: meta.ip_address, user_agent: meta.user_agent,
  });

// ---- the position (a read) -------------------------------------------------------------------------------------------

/**
 * `GET /billing/cash-position`: what the cashier should hold in the branch since their last live count - opening (the float that count left) + cash received -
 * cash refunded - and the other methods for information. A cashier with no live count yet has `baseline: true` and no expected amount. Read-only, not audited.
 * Under the `self` scope only the reader's own position (another person: 403).
 */
export const position = async (q: { cashier_id?: string; branch_id?: string }, actor: Actor, scope: Scope) => {
  if (scope !== 'all' && q.cashier_id && q.cashier_id !== actor.id) throw forbidden();
  const branch_id = await branchService.branchInScope(q.branch_id, actor);
  const cashierId = scope === 'all' ? (q.cashier_id ?? actor.id) : actor.id;
  const [cashier, branch, currency, previous] = await Promise.all([
    repo.findCashier(cashierId, actor.organization_id),
    billingRepo.findBranch(branch_id, actor.organization_id),
    invoiceRepo.organizationCurrency(actor.organization_id),
    repo.findLatestLive(actor.organization_id, cashierId, branch_id),
  ]);
  if (!cashier) throw notFound('errors.not_found');
  const base = {
    branch: { id: branch_id, name: branch?.name ?? null, name_ar: branch?.name_ar ?? null },
    cashier: { ...personRef(cashier), employee_number: cashier.employee_number },
    currency,
    previous_count_id: previous?.id ?? null,
    period_from: previous?.counted_at ?? null,
  };
  if (!previous) return { ...base, baseline: true, opening_amount: null, cash_received: null, cash_refunded: null, expected_amount: null, non_cash: [] };
  const f = await figuresOf(actor.organization_id, cashierId, branch_id, previous.counted_at, null, previous.id);
  const opening = toUnits(previous.float_amount.toString());
  return {
    ...base,
    baseline: false,
    opening_amount: fromUnits(opening),
    cash_received: fromUnits(f.received),
    cash_refunded: fromUnits(f.refunded),
    expected_amount: fromUnits(expectedOf(opening, f.received, f.refunded, f.custody_outflow)),
    cash_custody_outflow: fromUnits(f.custody_outflow),
    non_cash: nonCashOf(f),
  };
};

// ---- counting --------------------------------------------------------------------------------------------------------

export interface CountInput {
  cashier_id: string;
  branch_id: string;
  counted_amount: number | string;
  handed_over_amount: number | string;
  note?: string | null;
}

/**
 * `POST /cash-counts`: the counter counts the drawer and records how much of it is taken away. One transaction under the cashier's custody lock fixes everything at that
 * instant: baseline or not, the period (from the previous live count), opening, received, refunded, expected, difference and float. `counted_at` is the server clock.
 */
export const count = async (input: CountInput, actor: Actor) => {
  const branch_id = await branchService.branchInScope(input.branch_id, actor);
  const cashier = await repo.findCashier(input.cashier_id, actor.organization_id);
  if (!cashier) throw notFound('errors.not_found');
  // Nobody counts their own cash (the Owner excepted): `mayCount`, beside `mayReview`.
  if (!mayCount({ id: actor.id, roles: await permissionService.rolesOfUser(actor.id) }, cashier.id)) throw forbidden('cash_count.self_count');
  const counted = toUnits(input.counted_amount);
  const handedOver = toUnits(input.handed_over_amount);
  if (handedOver > counted) throw fieldError('handed_over_amount', 'cash_count.handed_over_exceeds');

  const created = await repo.transaction(async (tx) => {
    const countedAt = await lockCustody(tx, actor.organization_id, cashier.id, branch_id);
    const previous = await repo.findLatestLive(actor.organization_id, cashier.id, branch_id, tx);
    const common = {
      organization_id: actor.organization_id,
      branch_id,
      cashier_id: cashier.id,
      counted_by: actor.id,
      counted_at: countedAt,
      counted_amount: fromUnits(counted),
      handed_over_amount: fromUnits(handedOver),
      float_amount: fromUnits(floatOf(counted, handedOver)),
      note: input.note?.trim() || null,
    };
    if (!previous) {
      const baseline = await repo.create(tx, { ...common, is_baseline: true });
      if (handedOver > 0) await repo.createCustodyMovement(tx, {
        organization_id: actor.organization_id, branch_id, cashier_id: cashier.id, recorded_by: actor.id,
        kind: 'handover_to_safe', amount: fromUnits(handedOver), cash_count_id: baseline.id,
        idempotency_key: `count-handover:${baseline.id}`, reason: input.note?.trim() || `Count handover ${baseline.id}`, recorded_at: countedAt,
      });
      return (await repo.findById(baseline.id, actor.organization_id, tx))!;
    }
    const f = await figuresOf(actor.organization_id, cashier.id, branch_id, previous.counted_at, countedAt, previous.id, tx);
    const opening = toUnits(previous.float_amount.toString());
    const figures = { baseline: false, opening, received: f.received, refunded: f.refunded, custodyOutflow: f.custody_outflow, counted, handedOver };
    const created = await repo.create(tx, {
      ...common,
      is_baseline: false,
      period_from: previous.counted_at,
      opening_amount: fromUnits(opening),
      cash_received: fromUnits(f.received),
      cash_refunded: fromUnits(f.refunded),
      expected_amount: fromUnits(expectedOf(opening, f.received, f.refunded, f.custody_outflow)),
      difference: fromUnits(differenceOf(figures) ?? 0),
    });
    if (handedOver > 0) await repo.createCustodyMovement(tx, {
      organization_id: actor.organization_id, branch_id, cashier_id: cashier.id, recorded_by: actor.id,
      kind: 'handover_to_safe', amount: fromUnits(handedOver), cash_count_id: created.id,
      idempotency_key: `count-handover:${created.id}`, reason: input.note?.trim() || `Count handover ${created.id}`, recorded_at: countedAt,
    });
    return (await repo.findById(created.id, actor.organization_id, tx))!;
  });
  // The create is recorded by the audit middleware (registry `cash-counts`); the review and the void are recorded here, with their before and after.
  return present(created);
};

// ---- reads -----------------------------------------------------------------------------------------------------------

export interface ListQuery {
  cashier_id?: string;
  branch_id?: string;
  from?: string;
  to?: string;
  open?: boolean;
  skip?: number;
  take?: number;
}

/** A count in the actor's organisation and branches, or 404. Under the `self` scope only a count recorded against the reader (another's is 404, never 403). */
const loadFor = async (id: string, actor: Actor, scope: Scope, tx?: repo.Tx) => {
  const row = await repo.findById(id, actor.organization_id, tx);
  if (!row || !branchService.worksIn(row.branch_id) || (scope !== 'all' && row.cashier_id !== actor.id)) throw notFound('cash_count.not_found');
  return row;
};

/** `GET /cash-counts`: newest first; the member's branches (rule 35); under `self` only the reader's own counts and results. */
export const list = async (q: ListQuery, actor: Actor, scope: Scope) => {
  const org = await billingRepo.organizationTimezone(actor.organization_id);
  const timezone = org?.timezone ?? 'Asia/Riyadh';
  const branch_id = q.branch_id ? await branchService.branchInScope(q.branch_id, actor) : undefined;
  const filters: repo.ListFilters = {
    organization_id: actor.organization_id,
    branch_id,
    branch_ids: branch_id ? undefined : branchService.allowedBranchIds(),
    cashier_id: scope === 'all' ? q.cashier_id : actor.id,
    from: q.from ? startOfDayInZone(q.from, timezone) : undefined,
    to: q.to ? startOfDayInZone(addDays(q.to, 1), timezone) : undefined,
    open: q.open || undefined,
  };
  // A reader limited to their own who names somebody else gets nothing, as the payment list does.
  if (scope !== 'all' && q.cashier_id && q.cashier_id !== actor.id) return { items: [], total: 0, skip: q.skip ?? 0, take: q.take ?? 20 };
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  const [rows, total] = await Promise.all([repo.findMany(filters, skip, take), repo.count(filters)]);
  return { items: rows.map(present), total, skip, take };
};

export const get = async (id: string, actor: Actor, scope: Scope) => present(await loadFor(id, actor, scope));

// ---- review and void -------------------------------------------------------------------------------------------------

/**
 * `POST /cash-counts/:id/review`: the reviewer states what became of a shortage or a surplus. The review records the decision, not money. A voided count answers 409
 * `cash_count.voided`; a baseline or balanced count 409 `cash_count.not_reviewable`; an already reviewed one 409 `cash_count.already_reviewed`; the reviewer is never the
 * cashier or the counter (403 `cash_count.reviewer_conflict`) - the Owner excepted (`mayReview`, the one place that decides it).
 */
export const review = async (id: string, input: { resolution: Resolution; note: string }, actor: Actor, meta: Meta = {}) => {
  const row = await loadFor(id, actor, 'all');
  if (row.voided_at) throw conflict('cash_count.voided');
  if (row.is_baseline || row.difference === null || toUnits(row.difference.toString()) === 0) throw conflict('cash_count.not_reviewable');
  if (row.resolution) throw conflict('cash_count.already_reviewed');
  const roles = await permissionService.rolesOfUser(actor.id);
  if (!mayReview({ id: actor.id, roles }, row)) throw forbidden('cash_count.reviewer_conflict');

  const at = new Date();
  const updated = await repo.transaction(async (tx) => {
    const done = await repo.markReviewed(tx, id, { resolution: input.resolution, resolved_by: actor.id, resolved_at: at, resolution_note: input.note.trim() });
    if (done.count !== 1) throw conflict('cash_count.already_reviewed');
    return (await repo.findById(id, actor.organization_id, tx))!;
  });
  const shown = present(updated);
  audit(actor, meta, updated, 'update', `update ${ENTITY_TYPE} ${id} reviewed ${input.resolution} (difference ${shown.difference}) by user ${actor.id}`, {
    state: { before: 'open', after: 'reviewed' },
    resolution: { before: null, after: input.resolution },
  });
  return shown;
};

/**
 * `POST /cash-counts/:id/void` (Owner): only the latest live count of that cashier in that branch (an older one 409 `cash_count.not_latest`); it stays visible, marked
 * voided, and the period reopens - the count before it is the boundary again, so the next count covers both periods. A voided count cannot be voided again.
 */
export const voidCount = async (id: string, input: { reason: string }, actor: Actor, meta: Meta = {}) => {
  const row = await loadFor(id, actor, 'all');
  const at = new Date();
  const updated = await repo.transaction(async (tx) => {
    // The cashier's custody lock: a count that is being saved cannot become "later than" the one voided here.
    await lockCustody(tx, actor.organization_id, row.cashier_id, row.branch_id);
    const current = await repo.findById(id, actor.organization_id, tx);
    if (!current || current.voided_at) throw conflict('cash_count.voided');
    const latest = await repo.findLatestLive(actor.organization_id, current.cashier_id, current.branch_id, tx);
    if (!latest || latest.id !== id) throw conflict('cash_count.not_latest');
    const done = await repo.markVoided(tx, id, { voided_by: actor.id, voided_at: at, void_reason: input.reason.trim() });
    if (done.count !== 1) throw conflict('cash_count.voided');
    return (await repo.findById(id, actor.organization_id, tx))!;
  });
  const shown = present(updated);
  audit(actor, meta, updated, 'update', `update ${ENTITY_TYPE} ${id} voided by user ${actor.id}`, { state: { before: stateBefore(row), after: 'voided' }, void_reason: { before: null, after: input.reason.trim() } });
  return shown;
};

/** Correct a real safe handover only by appending its exact inverse. The original count/slip and custody event remain immutable. */
export const correctHandover = async (id: string, input: { idempotency_key: string; reason: string }, actor: Actor, meta: Meta = {}) => {
  const original = await repo.findCustodyMovement(id, actor.organization_id);
  if (!original || !branchService.worksIn(original.branch_id)) throw notFound('cash_count.not_found');
  if (original.kind !== 'handover_to_safe' || original.cash_count_id === null) throw conflict('cash_count.handover_not_correctable');
  if (original.recorded_by === actor.id) throw forbidden('accounting.independent_approval_required');
  const result = await repo.transaction(async (tx) => {
    const recordedAt = await lockCustody(tx, actor.organization_id, original.cashier_id, original.branch_id);
    const current = await repo.findCustodyMovement(id, actor.organization_id, tx);
    if (!current || current.kind !== 'handover_to_safe' || current.cash_count_id === null) throw notFound('cash_count.not_found');
    const priorKey = await tx.cashCustodyMovement.findFirst({ where: { organization_id: actor.organization_id, idempotency_key: input.idempotency_key } });
    if (priorKey) {
      if (priorKey.kind !== 'correction' || priorKey.reverses_id !== current.id || priorKey.reason !== input.reason.trim()) throw conflict('accounting.idempotency_conflict');
      return { movement: priorKey, replayed: true };
    }
    const priorCorrection = await tx.cashCustodyMovement.findFirst({ where: { organization_id: actor.organization_id, reverses_id: current.id } });
    if (priorCorrection) throw conflict('cash_count.handover_already_corrected');
    const movement = await repo.createCustodyMovement(tx, {
      organization_id: actor.organization_id, branch_id: current.branch_id, cashier_id: current.cashier_id, recorded_by: actor.id,
      kind: 'correction', amount: current.amount, reverses_id: current.id, idempotency_key: input.idempotency_key,
      reason: input.reason.trim(), recorded_at: recordedAt,
    });
    return { movement, replayed: false };
  });
  if (!result.replayed) auditCustody(actor, meta, result.movement, `correct cash handover ${original.id}`, {
    reverses_id: { before: null, after: original.id }, amount: { before: null, after: amount(result.movement.amount) },
    reason: { before: null, after: input.reason.trim() },
  });
  return {
    id: result.movement.id, kind: result.movement.kind, branch_id: result.movement.branch_id,
    cashier_id: result.movement.cashier_id, amount: amount(result.movement.amount), reverses_id: result.movement.reverses_id,
    recorded_at: result.movement.recorded_at, recorded_by: result.movement.recorded_by, reason: result.movement.reason,
    replayed: result.replayed,
  };
};

const stateBefore = (c: repo.CountRow) => present(c).state;
