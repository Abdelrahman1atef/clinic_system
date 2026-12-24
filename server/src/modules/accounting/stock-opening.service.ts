import type { Prisma } from '@prisma/client';
import { conflict } from '../../shared/errors';
import type { PostingLine } from './accounting.service';

/**
 * 079 WP-15 T122-02 (#632): the stock a clinic kept before it had a book is part of that book's one opening.
 *
 * `stockBook` creates the clinic's single book row un-activated, with no chart and no opening, so a clinic that bought inventory and not
 * bookkeeping can keep stock (T098-02, OD-20 decided 2026-12-24). When it later buys bookkeeping, `prepareBookSetup` completes the chart
 * on that same row and `activateAccountingBook` opens it - and until this file existed the stock those months of movements produced was
 * invisible to the ledger: the clinic could see stock on its own screen and its first balance sheet knew nothing about it.
 *
 * So the opening carries the stock as at the cutover day: the inventory control account is debited with what the clinic holds, the
 * opening-balance equity account is credited with the same amount, and one `items` row per stock balance reconciles the two against the
 * balances that produced them (`reconcileOpening` refuses an opening whose items do not add up to its control lines). Per branch, because
 * a balance is per branch and the ledger dimensions its lines by branch.
 *
 * **One opening, not two.** This is the same `source_kind: 'book'`, `event_kind: 'opening'` event the setup screen posts and OD-21's
 * opening describes: the stock does not get an event of its own, it is part of the one the book opens with. That is what makes "one
 * reconciled opening per branch" true by construction rather than by convention - there is nowhere else for it to go.
 *
 * **Not a retro-posting.** Nothing here posts the months of movements that produced the balance: the opening states the position on the
 * day the book opens, exactly as a clinic counting its shelves would, and #624's rule that pre-activation stock posts nothing stays true.
 */
export const STOCK_OPENING_SOURCE_KIND = 'stock_balance';

export interface OpeningItem {
  sourceKind: string;
  sourceId: string;
  accountId: string;
  branchId: string;
  signedMinor: bigint;
}

export interface StockOpening {
  lines: PostingLine[];
  items: OpeningItem[];
  /** The chart's inventory control account, so a caller can refuse a second inventory line in the same opening. */
  inventoryAccountId: string | null;
  totalMinor: bigint;
}

const EMPTY: StockOpening = { lines: [], items: [], inventoryAccountId: null, totalMinor: 0n };

/** The two accounts the stock opening needs, by the source mapping the chart is built from. */
async function openingAccounts(tx: Prisma.TransactionClient, organizationId: string, bookId: string) {
  const accounts = await tx.accountingAccount.findMany({
    where: {
      organization_id: organizationId, book_id: bookId, retired_at: null,
      source_mapping: { in: ['inventory', 'opening_equity'] },
    },
    select: { id: true, source_mapping: true },
  });
  return {
    inventory: accounts.find((account) => account.source_mapping === 'inventory')?.id ?? null,
    equity: accounts.find((account) => account.source_mapping === 'opening_equity')?.id ?? null,
  };
}

/**
 * The lines that reconcile a set of stock items: one debit to inventory and one credit to opening equity per branch.
 *
 * No branch can open on a negative amount, and there is deliberately no guard for it here: `accounting_stock_balances` carries
 * `CHECK ("quantity_milli" >= 0)` and `CHECK ("value_minor" >= 0)`
 * (`prisma/migrations/20261205150000_accounting_supplier_stock/migration.sql:36-37`), so a negative balance cannot be written, let alone
 * summed. A guard that no state can reach is the same defect as a catch that no error can reach: it reads as protection and is never
 * exercised. `stock-opening.test.ts` pins the constraint instead, so if it is ever dropped that case fails and the guard belongs here.
 */
function linesFor(
  items: readonly OpeningItem[],
  accounts: { inventory: string | null; equity: string | null },
): { lines: PostingLine[]; totalMinor: bigint } {
  if (!accounts.inventory || !accounts.equity) throw conflict('accounting.stock_opening_accounts_missing');
  const perBranch = new Map<string, bigint>();
  for (const { branchId, signedMinor } of items) perBranch.set(branchId, (perBranch.get(branchId) ?? 0n) + signedMinor);
  const lines: PostingLine[] = [];
  let totalMinor = 0n;
  for (const [branchId, amount] of [...perBranch.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (amount === 0n) continue;
    totalMinor += amount;
    lines.push({ accountId: accounts.inventory, branchId, debitMinor: amount, creditMinor: 0n });
    lines.push({ accountId: accounts.equity, branchId, debitMinor: 0n, creditMinor: amount });
  }
  return { lines, totalMinor };
}

/** The opening the stock on hand asks for, from the balances the stock screen reads. Empty when the clinic holds none. */
export async function buildStockOpening(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; bookId: string },
): Promise<StockOpening> {
  const balances = await tx.accountingStockBalance.findMany({
    where: { organization_id: input.organizationId, book_id: input.bookId, value_minor: { not: 0n } },
    select: { item_id: true, branch_id: true, value_minor: true },
    orderBy: [{ branch_id: 'asc' }, { item_id: 'asc' }],
  });
  if (balances.length === 0) return EMPTY;
  const accounts = await openingAccounts(tx, input.organizationId, input.bookId);
  const items: OpeningItem[] = balances.map((balance) => ({
    sourceKind: STOCK_OPENING_SOURCE_KIND,
    // One item per balance: the same item can be held by two branches, and each branch's holding is its own line in the opening.
    sourceId: `${balance.item_id}:${balance.branch_id}`,
    accountId: accounts.inventory as string,
    branchId: balance.branch_id,
    signedMinor: balance.value_minor,
  }));
  const { lines, totalMinor } = linesFor(items, accounts);
  return { lines, items, inventoryAccountId: accounts.inventory, totalMinor };
}

/**
 * The stock portion of an opening that is already posted, rebuilt from the event's own payload.
 *
 * A book is opened once, and `captureAccountingSource` refuses a second capture whose payload differs from the stored one. Rebuilding
 * from the balances on a replay would produce a different payload the moment stock moved, so a clinic retrying the setup screen after
 * its opening posted would get a conflict instead of the replay it deserves. Reading the items back out of the stored event keeps the
 * replay identical without inventing a second source of truth.
 */
export async function stockOpeningFromEvent(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; bookId: string },
): Promise<StockOpening> {
  const event = await tx.accountingSourceEvent.findUnique({
    where: {
      organization_id_book_id_source_kind_source_id_event_kind_source_version: {
        organization_id: input.organizationId, book_id: input.bookId,
        source_kind: 'book', source_id: input.bookId, event_kind: 'opening', source_version: 1,
      },
    },
    select: { payload: true },
  });
  const payload = event?.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return EMPTY;
  const stored = (payload as { items?: unknown }).items;
  if (!Array.isArray(stored)) return EMPTY;
  const items: OpeningItem[] = [];
  for (const row of stored) {
    if (!row || typeof row !== 'object') continue;
    const { sourceKind, sourceId, accountId, branchId, signedMinor } = row as Record<string, unknown>;
    if (sourceKind !== STOCK_OPENING_SOURCE_KIND) continue;
    if (typeof sourceId !== 'string' || typeof accountId !== 'string' || typeof branchId !== 'string') continue;
    if (typeof signedMinor !== 'string' || !/^-?\d+$/.test(signedMinor)) continue;
    items.push({ sourceKind: STOCK_OPENING_SOURCE_KIND, sourceId, accountId, branchId, signedMinor: BigInt(signedMinor) });
  }
  if (items.length === 0) return EMPTY;
  const accounts = await openingAccounts(tx, input.organizationId, input.bookId);
  const { lines, totalMinor } = linesFor(items, accounts);
  return { lines, items, inventoryAccountId: accounts.inventory, totalMinor };
}
