import type { Prisma } from '@prisma/client';
import type { CheckResult, TransitionCheck, TransitionTally } from './transition';

/**
 * 079 WP-15 T098-04: the transactional half's reads.
 *
 * Every function here takes the caller's transaction client, so a switch reads and writes inside one transaction and the advisory lock taken by the
 * service covers both. Nothing here decides anything: `answerChecks` answers the checks a direction declares, and `tally` counts what the comparison
 * needs. The rules - which checks a direction asks for, what a missing answer means, which moves are expected - live in `transition.ts`, and this file
 * must not restate them.
 */

/** A check the schema cannot answer yet, named with what would answer it. The pure half treats an unanswered check as a refusal. */
const cannotAnswer = (check: TransitionCheck, detail: string): CheckResult => ({ check, ok: false, detail });

const pass = (check: TransitionCheck, detail?: string): CheckResult => ({ check, ok: true, detail });
const fail = (check: TransitionCheck, detail: string): CheckResult => ({ check, ok: false, detail });

const bookOf = (tx: Prisma.TransactionClient, organizationId: string) =>
  tx.accountingBook.findFirst({ where: { organization_id: organizationId }, select: { id: true, activated_at: true, cutover_day: true } });

const count = async (rows: Promise<number>): Promise<number> => rows;

/**
 * The book's journals balance: every journal line in the book has an opposite line, so total debits equal total credits. A book that has never been
 * posted to trivially balances, which is the truth - there is nothing yet that could disagree.
 */
const bookReconciles = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book) return fail('book_reconciles', 'no book exists for this clinic yet');
  const [debits, credits] = await Promise.all([
    tx.accountingJournalLine.aggregate({ where: { organization_id: organizationId, book_id: book.id }, _sum: { debit_minor: true } }),
    tx.accountingJournalLine.aggregate({ where: { organization_id: organizationId, book_id: book.id }, _sum: { credit_minor: true } }),
  ]);
  const debit = debits._sum.debit_minor ?? 0n;
  const credit = credits._sum.credit_minor ?? 0n;
  return debit === credit ? pass('book_reconciles') : fail('book_reconciles', `debits ${debit} do not equal credits ${credit}`);
};

/** The opening exists, the book was activated on it, and there is exactly one of it. */
const openingVerified = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book) return fail('opening_verified', 'no book exists for this clinic yet');
  if (!book.activated_at) return fail('opening_verified', 'the book is not activated, so there is no verified opening');
  const openings = await tx.accountingSourceEvent.count({ where: { organization_id: organizationId, book_id: book.id, event_kind: 'opening' } });
  if (openings === 0) return fail('opening_verified', 'the book is activated but carries no opening event');
  return pass('opening_verified');
};

/** The quantities and values held in balances are the ones the layers still hold: the two records of the same stock agree. */
const balancesReconcile = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book) return fail('balances_reconcile', 'no book exists for this clinic yet');
  const [balances, layers] = await Promise.all([
    tx.accountingStockBalance.aggregate({
      where: { organization_id: organizationId, book_id: book.id },
      _sum: { quantity_milli: true, value_minor: true },
    }),
    tx.accountingStockLayer.aggregate({
      where: { organization_id: organizationId, book_id: book.id },
      _sum: { remaining_quantity_milli: true, remaining_value_minor: true },
    }),
  ]);
  const balanceQuantity = balances._sum.quantity_milli ?? 0n;
  const layerQuantity = layers._sum.remaining_quantity_milli ?? 0n;
  const balanceValue = balances._sum.value_minor ?? 0n;
  const layerValue = layers._sum.remaining_value_minor ?? 0n;
  if (balanceQuantity !== layerQuantity)
    return fail('balances_reconcile', `balances hold ${balanceQuantity} and layers hold ${layerQuantity}`);
  if (balanceValue !== layerValue) return fail('balances_reconcile', `balances are valued ${balanceValue} and layers ${layerValue}`);
  return pass('balances_reconcile');
};

/** Every active item that is held is valued: an item with quantity and no layer has a value nobody can state. */
const stockValued = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book) return fail('stock_valued', 'no book exists for this clinic yet');
  const unvalued = await tx.accountingStockBalance.count({
    where: { organization_id: organizationId, book_id: book.id, quantity_milli: { not: 0n }, value_minor: 0n },
  });
  return unvalued === 0 ? pass('stock_valued') : fail('stock_valued', `${unvalued} balance rows hold stock with no value`);
};

/** Custody and holds survive a downgrade: nothing is in flight that the switch would strand. */
const custodyAndHoldsRetained = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book) return pass('custody_and_holds_retained', 'no book, so there is no custody to lose');
  const pending = await tx.accountingSourceEvent.count({
    where: { organization_id: organizationId, book_id: book.id, status: 'pending' },
  });
  return pending === 0
    ? pass('custody_and_holds_retained')
    : fail('custody_and_holds_retained', `${pending} events are still pending; completing them first keeps custody and holds intact`);
};

/** One opening, never two: a second opening is a replay of history under a new name. */
const singleOpening = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book) return pass('single_opening', 'no book, so no opening exists yet');
  const openings = await tx.accountingSourceEvent.count({ where: { organization_id: organizationId, book_id: book.id, event_kind: 'opening' } });
  return openings <= 1 ? pass('single_opening') : fail('single_opening', `${openings} opening events exist`);
};

/** Every item that is held has a location to be held in. */
const locationsAssigned = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book) return pass('locations_assigned', 'no book, so there is no stock to locate');
  const items = await tx.accountingStockItem.findMany({
    where: { organization_id: organizationId, book_id: book.id, active: true },
    select: { id: true, balances: { select: { branch_id: true }, take: 1 } },
  });
  const unplaced = items.filter((item) => item.balances.length === 0);
  return unplaced.length === 0 ? pass('locations_assigned') : fail('locations_assigned', `${unplaced.length} items have no location`);
};

/** Layers agree with balances at the cutover, and nothing was received before it. */
const layersAndCutoffReconciled = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book) return fail('layers_and_cutoff_reconciled', 'no book exists for this clinic yet');
  const early = await tx.accountingStockLayer.count({
    where: { organization_id: organizationId, book_id: book.id, received_on: { lt: book.cutover_day } },
  });
  if (early > 0) return fail('layers_and_cutoff_reconciled', `${early} layers were received before the cutover day`);
  return balancesReconcile(tx, organizationId).then((result) =>
    result.ok ? pass('layers_and_cutoff_reconciled') : fail('layers_and_cutoff_reconciled', result.detail ?? 'layers and balances disagree')
  );
};

/** Mandatory capture for an active book is not lost: nothing owed to the ledger is still unposted. */
const captureObligationsPreserved = async (tx: Prisma.TransactionClient, organizationId: string): Promise<CheckResult> => {
  const book = await bookOf(tx, organizationId);
  if (!book || !book.activated_at) return pass('capture_obligations_preserved', 'no active book, so no capture is owed');
  const pending = await tx.accountingSourceEvent.count({
    where: { organization_id: organizationId, book_id: book.id, status: 'pending' },
  });
  return pending === 0 ? pass('capture_obligations_preserved') : fail('capture_obligations_preserved', `${pending} captured events are unposted`);
};

/**
 * A second person approved the switch. The approval is the caller's to supply (the console's approval flow owns who may approve); this answers only
 * whether the approving user exists in this clinic and is not the person applying the switch.
 */
const independentApproval = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  input: { actorId: string; approvedBy?: string }
): Promise<CheckResult> => {
  if (!input.approvedBy) return fail('independent_approval', 'no approver was named');
  if (input.approvedBy === input.actorId) return fail('independent_approval', 'the approver is the person applying the switch');
  const approver = await tx.user.findFirst({ where: { id: input.approvedBy, organization_id: organizationId }, select: { id: true } });
  return approver ? pass('independent_approval') : fail('independent_approval', 'the named approver is not a user of this clinic');
};

/**
 * Answers every check the direction asks for. A check whose data source belongs to a later package is answered `false` with the package named, rather
 * than guessed at - the pure half treats a missing answer as a refusal, and a guessed pass would be the one failure this whole split exists to prevent.
 */
export const answerChecks = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  checks: readonly TransitionCheck[],
  input: { actorId: string; approvedBy?: string }
): Promise<Partial<Record<TransitionCheck, CheckResult>>> => {
  const results: Partial<Record<TransitionCheck, CheckResult>> = {};
  for (const check of checks) {
    switch (check) {
      case 'book_reconciles':
        results[check] = await bookReconciles(tx, organizationId);
        break;
      case 'opening_verified':
        results[check] = await openingVerified(tx, organizationId);
        break;
      case 'balances_reconcile':
        results[check] = await balancesReconcile(tx, organizationId);
        break;
      case 'stock_valued':
        results[check] = await stockValued(tx, organizationId);
        break;
      case 'custody_and_holds_retained':
        results[check] = await custodyAndHoldsRetained(tx, organizationId);
        break;
      case 'single_opening':
        results[check] = await singleOpening(tx, organizationId);
        break;
      case 'locations_assigned':
        results[check] = await locationsAssigned(tx, organizationId);
        break;
      case 'layers_and_cutoff_reconciled':
        results[check] = await layersAndCutoffReconciled(tx, organizationId);
        break;
      case 'independent_approval':
        results[check] = await independentApproval(tx, organizationId, input);
        break;
      case 'capture_obligations_preserved':
        results[check] = await captureObligationsPreserved(tx, organizationId);
        break;
      // 079: the mapping table for stock imported from another system is T122-01, and the allocation ledger's completion state is T122-04. Neither
      // exists yet, so these two are refused by name rather than answered with a number nobody can defend.
      case 'legacy_balances_mapped':
        results[check] = cannotAnswer(check, 'the stock mapping table arrives with T122-01');
        break;
      case 'allocations_completed':
        results[check] = cannotAnswer(check, 'cutover allocation completion arrives with T122-04');
        break;
    }
  }
  return results;
};

/** What the before/after comparison counts (spec §4). Counts, not sums: a switch moves rows or it does not. */
export const tally = async (tx: Prisma.TransactionClient, organizationId: string): Promise<TransitionTally> => {
  const book = await bookOf(tx, organizationId);
  if (!book) {
    return { quantities: 0, layers: 0, balances: 0, journals: 0, open_periods: 0, closed_periods: 0, pending_receipts: 0 };
  }
  const where = { organization_id: organizationId, book_id: book.id };
  const [balances, layers, journals, openPeriods, closedPeriods, pendingReceipts, quantity] = await Promise.all([
    tx.accountingStockBalance.count({ where }),
    tx.accountingStockLayer.count({ where }),
    tx.accountingJournal.count({ where }),
    tx.accountingPeriod.count({ where: { ...where, status: 'open' } }),
    // A closed period is a published one: `AccountingPeriodStatus` has open, in_review and published, and publishing is what closes it.
    tx.accountingPeriod.count({ where: { ...where, status: 'published' } }),
    tx.accountingSourceEvent.count({ where: { ...where, status: 'pending' } }),
    tx.accountingStockBalance.aggregate({ where, _sum: { quantity_milli: true } }),
  ]);
  return {
    quantities: Number(quantity._sum.quantity_milli ?? 0n),
    layers,
    balances,
    journals,
    open_periods: openPeriods,
    closed_periods: closedPeriods,
    pending_receipts: pendingReceipts,
  };
};

/** The organisation's access revision: the number of switches applied to it. Bumped by exactly one per applied switch, inside the lock. */
export const readRevision = async (tx: Prisma.TransactionClient, organizationId: string): Promise<number> =>
  count(tx.organizationAccessSwitch.count({ where: { organization_id: organizationId } }));

/** The switch this key already produced, or null. Read inside the lock, after the key's lock is held. */
export const findApplied = (tx: Prisma.TransactionClient, organizationId: string, key: string) =>
  tx.organizationAccessSwitch.findFirst({ where: { organization_id: organizationId, idempotency_key: key } });

export type AppliedRow = Awaited<ReturnType<typeof findApplied>>;

export const recordApplied = (
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    key: string;
    directionId: number;
    from: string;
    to: string;
    revision: number;
    actorId: string;
    differences: unknown;
  }
) =>
  tx.organizationAccessSwitch.create({
    data: {
      organization_id: input.organizationId,
      idempotency_key: input.key,
      direction_id: input.directionId,
      from_state: input.from,
      to_state: input.to,
      revision: input.revision,
      applied_by: input.actorId,
      differences: input.differences as Prisma.InputJsonValue,
    },
  });
