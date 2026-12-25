import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';

/**
 * 079 WP-15 T122-02 (G70 FR-061, INV-09): the opening the cutover produces, valued from the layers that produced it.
 *
 * The opening is one per organisation and branch, and it is built from the **evidence** T122-01 wrote rather than from whatever the stock screen happens
 * to show at the moment somebody presses the button: a mapping run that refused rows cannot carry an opening, because an opening over partial evidence is
 * an opening that silently drops stock.
 *
 * Two shapes, decided by the book rather than by the caller:
 *  - **operational** - no book is active, so there is nowhere to post. The opening states the position per branch and posts nothing; the clinic's stock
 *    screen already shows it, and a journal would be an obligation the clinic never took on.
 *  - **financial** - the book is active, so the opening is the one `activateAccountingBook` posts: inventory debited, opening equity credited, per branch.
 *
 * **A difference is a blocker, not an adjustment** (the rule T122-03 states for closed periods, applied here to the cutover): if the layers and the
 * balances disagree for one item in one branch, this refuses and names the pair. Rounding it away would make the opening disagree with the stock the clinic
 * can see, and nobody would know which of the two was true.
 *
 * Nothing here writes. The caller posts it through the existing activation path, which owns the one-opening-per-book rule.
 */

export interface OpeningBlocker {
  reason: 'mapping_run_missing' | 'mapping_refused_rows' | 'layer_balance_mismatch' | 'unmapped_balance';
  itemId?: string;
  branchId?: string;
  detail: string;
  /** The two numbers that disagree, in minor units, when the blocker is a mismatch. */
  layersMinor?: string;
  balancesMinor?: string;
  /** And the same two in units: a layer and a balance can agree on value and disagree on quantity, so both halves of the position are named. */
  layersQuantityMilli?: string;
  balancesQuantityMilli?: string;
}

export interface BranchOpening {
  branchId: string;
  /** Value of the stock this branch holds, in minor units - the amount the opening debits to inventory and credits to opening equity. */
  valueMinor: bigint;
  /** One line per item the branch holds, so the opening can be reconciled item by item rather than only in total. */
  items: Array<{ itemId: string; valueMinor: bigint }>;
}

export interface CutoverOpening {
  mode: 'operational' | 'financial';
  /** The mapping run the opening was built from, or null when there is none - an empty string would read as an identifier that happens to be blank. */
  mappingRunId: string | null;
  branches: BranchOpening[];
  totalMinor: bigint;
  /** Empty when the opening may be posted; anything here means it may not, and each entry names what refused. */
  blockers: OpeningBlocker[];
}

export interface CutoverOpeningInput {
  organizationId: string;
  bookId: string;
}

/**
 * The opening the mapped stock asks for. Refuses rather than returns when the evidence is missing or refused rows, because in those cases there is no
 * opening to state - a caller that wants to show the clinic something should show it the blockers.
 */
export const buildCutoverOpening = async (tx: Prisma.TransactionClient, input: CutoverOpeningInput): Promise<CutoverOpening> => {
  const book = await tx.accountingBook.findFirst({
    where: { organization_id: input.organizationId, id: input.bookId },
    select: { id: true, activated_at: true },
  });
  if (!book) throw notFound('accounting.book_not_activated');

  const run = await tx.accountingStockCutoverRun.findFirst({
    where: { organization_id: input.organizationId, book_id: input.bookId },
    select: { id: true, refused_count: true },
    orderBy: { generated_at: 'desc' },
  });
  if (!run) {
    // No evidence, no opening: an opening built from an unmapped book is exactly the "opening that silently drops stock" this refuses.
    return {
      mode: book.activated_at ? 'financial' : 'operational',
      mappingRunId: null,
      branches: [],
      totalMinor: 0n,
      blockers: [{ reason: 'mapping_run_missing', detail: 'the book has no mapping run; take one before opening' }],
    };
  }

  const mode = book.activated_at ? 'financial' : 'operational';
  const blockers: OpeningBlocker[] = [];
  if (run.refused_count > 0) {
    blockers.push({
      reason: 'mapping_refused_rows',
      detail: `${run.refused_count} rows could not be mapped; the opening would drop them`,
    });
  }

  const [balances, layers, mapped] = await Promise.all([
    tx.accountingStockBalance.findMany({
      where: { organization_id: input.organizationId, book_id: input.bookId },
      select: { item_id: true, branch_id: true, quantity_milli: true, value_minor: true },
    }),
    tx.accountingStockLayer.groupBy({
      by: ['item_id', 'branch_id'],
      where: { organization_id: input.organizationId, book_id: input.bookId },
      _sum: { remaining_value_minor: true, remaining_quantity_milli: true },
    }),
    tx.accountingStockCutoverMapping.findMany({
      where: { organization_id: input.organizationId, book_id: input.bookId, run_id: run.id, source_kind: 'balances', refusal_reason: null },
      select: { source_ref: true, target_ref: true },
    }),
  ]);

  const mappedRefs = new Set(mapped.map((row) => row.source_ref));
  const layerByKey = new Map(layers.map((row) => [`${row.item_id}:${row.branch_id}`, row._sum]));

  const perBranch = new Map<string, BranchOpening>();
  for (const balance of balances) {
    const key = `${balance.item_id}:${balance.branch_id}`;
    if (!mappedRefs.has(key)) {
      blockers.push({
        reason: 'unmapped_balance',
        itemId: balance.item_id,
        branchId: balance.branch_id,
        detail: 'this balance is not in the mapping run as a mapped row',
      });
      continue;
    }
    const layerSum = layerByKey.get(key);
    const layerValue = layerSum?.remaining_value_minor ?? 0n;
    const layerQuantity = layerSum?.remaining_quantity_milli ?? 0n;
    // Both halves of the position. A layer and a balance can agree on value and disagree on units - a layer written off in value but not in quantity, a count
    // that moved units without revaluing - and an opening stated on the value alone would carry a position nobody can defend, which is the same failure as
    // choosing between two disagreeing values.
    if (layerValue !== balance.value_minor || layerQuantity !== balance.quantity_milli) {
      blockers.push({
        reason: 'layer_balance_mismatch',
        itemId: balance.item_id,
        branchId: balance.branch_id,
        detail: 'the layers and the balance disagree; one of them is wrong and the opening cannot choose',
        layersMinor: layerValue.toString(),
        balancesMinor: balance.value_minor.toString(),
        layersQuantityMilli: layerQuantity.toString(),
        balancesQuantityMilli: balance.quantity_milli.toString(),
      });
      continue;
    }
    const branch = perBranch.get(balance.branch_id) ?? { branchId: balance.branch_id, valueMinor: 0n, items: [] };
    branch.items.push({ itemId: balance.item_id, valueMinor: balance.value_minor });
    branch.valueMinor += balance.value_minor;
    perBranch.set(balance.branch_id, branch);
  }

  const branches = [...perBranch.values()]
    .map((branch) => ({ ...branch, items: [...branch.items].sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0)) }))
    .sort((a, b) => (a.branchId < b.branchId ? -1 : a.branchId > b.branchId ? 1 : 0));

  return {
    mode,
    mappingRunId: run.id,
    branches,
    totalMinor: branches.reduce((sum, branch) => sum + branch.valueMinor, 0n),
    blockers,
  };
};

/**
 * The opening, ready to post, for a book that is active. Refuses with the blockers when there are any - a caller cannot accidentally post an opening that
 * `buildCutoverOpening` declined to state.
 */
export const requirePostableOpening = async (tx: Prisma.TransactionClient, input: CutoverOpeningInput): Promise<CutoverOpening> => {
  const opening = await buildCutoverOpening(tx, input);
  if (opening.blockers.length > 0) throw conflict('accounting.cutover_opening_blocked');
  if (opening.mode !== 'financial') throw conflict('accounting.cutover_opening_operational');
  return opening;
};
