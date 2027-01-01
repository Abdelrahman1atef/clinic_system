import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict, notFound, validationError } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import { captureAccountingSource } from './accounting.service';
import { createCatalogItem } from '../catalog/catalog.service';
import { ensureDefaults } from '../warehouse/warehouse.service';
import { allocateLateVariance, issueFifo, issueMovingAverage } from './costing';
import { placeHold, assertAvailable, openHoldsOf, availableFromHeld, OPEN_HOLD } from './stock-availability';
import { addLotQuantity, lotQuantitiesOf, pickLots, recordLotMovements, type LotMovement, type LotPick } from './stock-lots';

type ReceiptLineInput = { item_id: string; quantity_milli: string; unit_cost_minor: string; lot_number?: string; expires_on?: string;
  /** 079 T101-01: the shelf it lands on. Absent means the branch's default location. */
  storage_location_id?: string;
  /** 079 T102-01: this line arrives held for inspection, so it is received but not available until the hold is released. */
  inspection?: boolean };
/** #1002: where a receipt's stock came from. `purchase` is the default, so a caller written before this existed keeps its meaning. */
type ReceiptSource = 'purchase' | 'gift_or_sample' | 'return' | 'transfer';
type ReceiptInput = { supplier_id?: string; source?: ReceiptSource; branch_id: string; receipt_number?: string; received_on: string; lines: ReceiptLineInput[] };
type StockMovementInput = { branch_id: string; target_branch_id?: string; supplier_bill_id?: string;
  movement_kind: 'consumption' | 'transfer' | 'return' | 'write_down' | 'loss'; effective_day: string; reason: string;
  lines: Array<{ item_id: string; quantity_milli: string; supplier_bill_line_id?: string;
    /** 079 T101-01: the shelf the stock leaves, and for a transfer the shelf it arrives on. */
    storage_location_id?: string; target_storage_location_id?: string }> };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** The shelves a line names, for the request hash. Absent when it names none, so such a request keeps the hash it had before a line could name one. */
const shelvesNamed = (line: { storage_location_id?: string; target_storage_location_id?: string }) => ({
  ...(line.storage_location_id ? { storage_location_id: line.storage_location_id.toLowerCase() } : {}),
  ...(line.target_storage_location_id ? { target_storage_location_id: line.target_storage_location_id.toLowerCase() } : {}),
});
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const totalMinor = (quantityMilli: bigint, unitCostMinor: bigint) => (quantityMilli * unitCostMinor + 500n) / 1000n;
const roundPart = (total: bigint, part: bigint, whole: bigint) => whole <= 0n ? 0n : (total * part + whole / 2n) / whole;

async function activeBook(tx: Prisma.TransactionClient, organizationId: string) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  return book;
}

/**
 * The book row stock hangs from, activated or not (079 WP-15 T098-02, OD-20 decided 2026-12-24).
 *
 * Stock is operational: a clinic that bought inventory and not bookkeeping keeps its stock in the one book row the organisation has, and
 * the ledger capture is skipped while that book is not activated. The row is created here when the clinic has none, with the
 * organisation's own currency and timezone, no chart of accounts, no opening and no activation - so nothing about it is a ledger.
 * `AccountingBook.organization_id` is unique, so there is one row per clinic and activating it later is the ordinary book setup: it finds
 * the same row, and every stock figure already written stays exactly as it was.
 */
/** The book row if the clinic has one at all, or null. Reads use this one: a GET must never write (review on #624). */
async function findStockBook(tx: Prisma.TransactionClient, organizationId: string) {
  return tx.accountingBook.findFirst({ where: { organization_id: organizationId } });
}

export async function stockBook(tx: Prisma.TransactionClient, organizationId: string) {
  const existing = await findStockBook(tx, organizationId);
  if (existing) return existing;
  const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { currency: true, timezone: true } });
  if (!organization) throw notFound('errors.organization_not_found');
  // Two stock writes on a fresh clinic race on the unique `organization_id`, and the loser has to read the winner's row rather than fail:
  // it is the same row, and a duplicate-key error here would reach a clinic as "stock is broken" on its first two screens.
  //
  // It cannot be done with `create` and a `P2002` catch. This runs inside the request transaction (`withRequestOrganization` is
  // `prisma.$transaction`), and Postgres aborts a transaction on the first error: every statement after the duplicate key fails with
  // "current transaction is aborted", so the recovery read would throw too and the loser's request would fail anyway (#624 review).
  // `ON CONFLICT DO NOTHING` never raises - the loser's insert waits for the winner's commit, does nothing, and the read below takes
  // whichever row won. Same one row, same unique key, no aborted transaction.
  await tx.$executeRaw`
    INSERT INTO "accounting_books" ("id", "organization_id", "currency", "minor_digits", "timezone", "fiscal_start_month", "cutover_day", "stock_method")
    VALUES (gen_random_uuid(), ${organizationId}::uuid, ${organization.currency}, 2, ${organization.timezone}, 1,
      ${new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`)}::date, 'moving_average'::"AccountingStockMethod")
    ON CONFLICT ("organization_id") DO NOTHING`;
  const created = await findStockBook(tx, organizationId);
  if (!created) throw new Error('stock: the book row is missing inside the transaction that just inserted it');
  return created;
}

export async function createSupplier(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; code: string; name: string; taxReference?: string }) {
  const book = await stockBook(tx, input.organizationId);
  const supplier = await tx.accountingSupplier.create({ data: {
    organization_id: input.organizationId, book_id: book.id, code: input.code, name: input.name, tax_reference: input.taxReference ?? null,
  } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_supplier',
    entity_id: supplier.id, description: `create accounting supplier ${supplier.code}`, changes: { code: { before: null, after: supplier.code } } });
  return supplier;
}

export async function listSuppliers(tx: Prisma.TransactionClient, organizationId: string) {
  const book = await findStockBook(tx, organizationId);
  if (!book) return [];
  return tx.accountingSupplier.findMany({ where: { organization_id: organizationId, book_id: book.id, active: true }, orderBy: { name: 'asc' }, take: 500 });
}

export async function createStockItem(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; sku: string; name: string; unit: string }) {
  const book = await stockBook(tx, input.organizationId);
  // 079 WP-16 T099-01: the item is named in the clinic's catalogue first, and the book's item is an instance of it - same id, so the two cannot drift apart.
  const id = randomUUID();
  await createCatalogItem(tx, { organizationId: input.organizationId, sku: input.sku, name: input.name, baseUnit: input.unit }, id);
  const item = await tx.accountingStockItem.create({ data: {
    id, organization_id: input.organizationId, book_id: book.id, sku: input.sku, name: input.name, unit: input.unit, catalog_item_id: id,
  } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_stock_item',
    entity_id: item.id, description: `create accounting stock item ${item.sku}`, changes: { sku: { before: null, after: item.sku } } });
  return item;
}

export async function listStockItems(tx: Prisma.TransactionClient, organizationId: string) {
  const book = await findStockBook(tx, organizationId);
  if (!book) return [];
  return tx.accountingStockItem.findMany({ where: { organization_id: organizationId, book_id: book.id, active: true },
    select: { id: true, sku: true, name: true, unit: true }, orderBy: { sku: 'asc' }, take: 1000 });
}

/**
 * 079 WP-16 T102-02 (G59, FR-063, INV-03): the balances a screen reads, with what is held and what is actually available.
 *
 * `quantity_milli` keeps its meaning - how much the clinic holds - so every existing reader goes on reading the same fact. What is new is the second and
 * third figure: `held_milli` is the open holds under that balance and `available_milli` is `availableFromHeld`, the same subtraction `availableMilli` makes
 * for the refusal, so a screen that shows availability and a movement that refuses an issue answer from one derivation instead of two that can drift.
 * Available is not clamped at zero: a hold larger than the balance is drift, and the reconciliation already reports it by name.
 */
export async function listStockBalances(tx: Prisma.TransactionClient, organizationId: string, branchIds?: readonly string[]) {
  const book = await findStockBook(tx, organizationId);
  if (!book) return [];
  const scope = { organization_id: organizationId, book_id: book.id, ...(branchIds ? { branch_id: { in: [...branchIds] } } : {}) };
  const [rows, held] = await Promise.all([
    tx.accountingStockBalance.findMany({
      where: scope,
      include: { item: { select: { id: true, sku: true, name: true, unit: true } }, branch: { select: { id: true, name: true, name_ar: true } } },
      orderBy: [{ branch_id: 'asc' }, { item: { sku: 'asc' } }], take: 1000,
    }),
    tx.accountingStockHold.groupBy({ by: ['item_id', 'branch_id'], where: { ...scope, ...OPEN_HOLD }, _sum: { quantity_milli: true } }),
  ]);
  const onHold = new Map(held.map((row) => [`${row.branch_id}:${row.item_id}`, row._sum.quantity_milli ?? 0n]));
  return rows.map((row) => {
    const heldMilli = onHold.get(`${row.branch_id}:${row.item_id}`) ?? 0n;
    return { ...row, quantity_milli: row.quantity_milli.toString(), value_minor: row.value_minor.toString(),
      held_milli: heldMilli.toString(), available_milli: availableFromHeld(row.quantity_milli, heldMilli).toString() };
  });
}

/**
 * 079 WP-16 T100-02 (G58, FR-061, INV-01): the query that proves the allocation detail agrees with the balance it belongs to.
 *
 * The branch balance is the quantity and the valuation (master §14.2); `accounting_stock_allocations` says which shelf the quantity sits on and
 * carries no value at all. So the only way the two can disagree is quantity, and the whole invariant is one sum: for each balance, the
 * allocations under it add up to that balance's quantity.
 *
 * This reads and reports. It never writes, and in particular it never writes an adjusting allocation to make the sum come out - a difference is
 * a finding, and the row that makes it go away is the row that hides it. T101-02 turns a non-empty `differences` into a refusal; this task is the
 * measurement it refuses on.
 *
 * An allocation without a balance row cannot appear here: the foreign key is composite and cascades, so the parent is guaranteed. The reverse -
 * a balance with no allocations - is the ordinary state of stock that has never been put away, and it is only a difference when the quantity is
 * non-zero, which is what the loop below checks rather than assuming.
 */
export async function reconcileStockAllocations(tx: Prisma.TransactionClient, organizationId: string, branchIds?: readonly string[]) {
  const book = await findStockBook(tx, organizationId);
  if (!book) return { checked: 0, balanced: 0, differences: [] };
  const scope = { organization_id: organizationId, book_id: book.id, ...(branchIds ? { branch_id: { in: [...branchIds] } } : {}) };
  // 079 T102-01: the open holds are part of the same question. A hold larger than the balance is two facts disagreeing about the same stock - the
  // clinic cannot be holding more of an item than it has - and a close that passed on it would be the check this function exists to be. Released
  // holds are history and are not counted; they stopped reducing availability the moment they were released.
  const [balances, allocated, held] = await Promise.all([
    tx.accountingStockBalance.findMany({ where: scope, select: { item_id: true, branch_id: true, quantity_milli: true } }),
    tx.accountingStockAllocation.groupBy({ by: ['item_id', 'branch_id'], where: scope, _sum: { quantity_milli: true } }),
    tx.accountingStockHold.groupBy({ by: ['item_id', 'branch_id'], where: { ...scope, ...OPEN_HOLD }, _sum: { quantity_milli: true } }),
  ]);
  const onShelf = new Map(allocated.map((row) => [`${row.branch_id}:${row.item_id}`, row._sum.quantity_milli ?? 0n]));
  const onHold = new Map(held.map((row) => [`${row.branch_id}:${row.item_id}`, row._sum.quantity_milli ?? 0n]));
  const differences: Array<{ item_id: string; branch_id: string; balance_milli: string; allocated_milli: string; held_milli: string;
    difference_milli: string; excess_held_milli: string; finding: 'allocation' | 'over_held' | 'allocation_and_over_held' }> = [];
  let balanced = 0;
  for (const balance of balances) {
    const key = `${balance.branch_id}:${balance.item_id}`;
    const allocatedMilli = onShelf.get(key) ?? 0n;
    const heldMilli = onHold.get(key) ?? 0n;
    const allocationDrift = allocatedMilli !== balance.quantity_milli;
    const overHeld = heldMilli > balance.quantity_milli;
    if (!allocationDrift && !overHeld) {
      balanced += 1;
      continue;
    }
    differences.push({
      item_id: balance.item_id,
      branch_id: balance.branch_id,
      balance_milli: balance.quantity_milli.toString(),
      allocated_milli: allocatedMilli.toString(),
      held_milli: heldMilli.toString(),
      difference_milli: (balance.quantity_milli - allocatedMilli).toString(),
      // How much of the hold the balance cannot account for: zero when the hold is inside the balance, which is the ordinary case.
      excess_held_milli: (overHeld ? heldMilli - balance.quantity_milli : 0n).toString(),
      finding: allocationDrift && overHeld ? 'allocation_and_over_held' : allocationDrift ? 'allocation' : 'over_held',
    });
  }
  return { checked: balances.length, balanced, differences };
}

export async function listStockMovements(tx: Prisma.TransactionClient, input: { organizationId: string; branchIds?: readonly string[];
  branchId?: string; itemId?: string; movementKind?: StockMovementInput['movement_kind']; skip: number; take: number }) {
  const book = await findStockBook(tx, input.organizationId);
  if (input.branchId && input.branchIds && !input.branchIds.includes(input.branchId)) throw notFound('errors.branch_not_found');
  // The same envelope as the with-book path below, which returns `items` (review on #624): the client reads `items`, so a
  // second key for the empty case is a clinic whose movement list is undefined until its book exists.
  if (!book) return { items: [], total: 0, skip: input.skip, take: input.take };
  const allowed = input.branchIds;
  const where: Prisma.AccountingStockMovementWhereInput = {
    organization_id: input.organizationId, book_id: book.id,
    ...(input.movementKind ? { movement_kind: input.movementKind } : {}),
    ...(input.itemId ? { lines: { some: { item_id: input.itemId } } } : {}),
    ...(input.branchId ? { branch_id: input.branchId } : allowed ? {
      AND: [{ branch_id: { in: [...allowed] } }, { OR: [{ target_branch_id: null }, { target_branch_id: { in: [...allowed] } }] }],
    } : {}),
  };
  // A filter must not return rows that do not match it: the receipts answer to the same item and kind filter as the
  // movements. The query's kind list has no `receipt` member, so any movement_kind at all excludes receipts.
  const receiptWhere: Prisma.AccountingStockReceiptWhereInput = {
    organization_id: input.organizationId, book_id: book.id,
    ...(input.branchId ? { branch_id: input.branchId } : allowed ? { branch_id: { in: [...allowed] } } : {}),
    ...(input.itemId ? { lines: { some: { item_id: input.itemId } } } : {}),
    ...(input.movementKind ? { id: { in: [] } } : {}),
  };
  const [rows, total, receipts, receiptTotal] = await Promise.all([
    // Both sides are read from zero and the page is cut once, after the merge: a skip on this side as well would
    // skip twice, and page 2 of a movements-only log would come back empty.
    tx.accountingStockMovement.findMany({ where, include: { lines: { include: {
      supplier_bill_line: { select: { id: true, bill_id: true, net_minor: true, tax_minor: true } } }, orderBy: { line_number: 'asc' } } },
      orderBy: [{ effective_day: 'desc' }, { created_at: 'desc' }, { id: 'desc' }], take: input.skip + input.take }),
    tx.accountingStockMovement.count({ where }),
    // The page of receipts is only as wide as the merge needs; the count below is the number the log reports.
    tx.accountingStockReceipt.findMany({ where: receiptWhere,
      include: { lines: true, supplier: { select: { code: true, name: true } } },
      orderBy: [{ received_on: 'desc' }, { created_at: 'desc' }, { id: 'desc' }], take: input.skip + input.take }),
    tx.accountingStockReceipt.count({ where: receiptWhere }),
  ]);
  const events = rows.length ? await tx.accountingSourceEvent.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    source_kind: 'stock_movement', source_id: { in: rows.map((row) => row.id) } },
    select: { id: true, source_id: true, status: true, last_error_code: true, attempt_count: true, processed_at: true } }) : [];
  // 079 (#927 follow-up): a receipt writes stock and leaves no movement row, so the log used to show a balance rising
  // with nothing to explain it. The receipts of the same book are read into the same shape and merged here rather than
  // written as a second movement, because a receipt is not an issue and a second write would be a second truth.
  const receiptRows = receipts.map((receipt) => ({
    id: receipt.id, source: 'receipt' as const, movement_kind: 'receipt' as const, branch_id: receipt.branch_id,
    target_branch_id: null, effective_day: receipt.received_on, reason: receipt.receipt_number, actor_id: receipt.actor_id,
    created_at: receipt.created_at, reverses_movement_id: null,
    total_minor: receipt.lines.reduce((sum, line) => sum + line.value_minor, 0n).toString(),
    lines: receipt.lines.map((line) => ({ id: line.id, item_id: line.item_id, item: null, quantity_milli: line.quantity_milli.toString(),
      value_minor: line.value_minor.toString(), supplier_bill_line: null })),
    supplier: receipt.supplier,
  }));
  const itemIds = [...new Set(rows.flatMap((row) => row.lines.map((line) => line.item_id)))];
  const items = itemIds.length ? await tx.accountingStockItem.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    id: { in: itemIds } }, select: { id: true, sku: true, name: true, unit: true } }) : [];
  const itemById = new Map(items.map((item) => [item.id, item]));
  const eventByMovement = new Map(events.map((event) => [event.source_id, event]));
  const movementRows = rows.map((row) => ({ ...row, source: 'movement' as const, supplier: null,
    supplier_credit_minor: row.supplier_credit_minor.toString(),
    supplier_tax_minor: row.supplier_tax_minor.toString(), total_minor: row.lines.reduce((sum, line) => sum + line.value_minor, 0n).toString(),
    lines: row.lines.map((line) => ({ ...line, item: itemById.get(line.item_id) ?? null,
      quantity_milli: line.quantity_milli.toString(), value_minor: line.value_minor.toString(),
      supplier_bill_line: line.supplier_bill_line ? { ...line.supplier_bill_line, net_minor: line.supplier_bill_line.net_minor.toString(),
        tax_minor: line.supplier_bill_line.tax_minor.toString() } : null })), event: eventByMovement.get(row.id) ?? null }));
  // One ordering over both sources, then the page is cut: a log that showed receipts above every movement would be as
  // wrong as one that left them out.
  const merged = [...movementRows, ...receiptRows].sort((left, right) => {
    const leftDay = new Date(left.effective_day).getTime();
    const rightDay = new Date(right.effective_day).getTime();
    if (leftDay !== rightDay) return rightDay - leftDay;
    return new Date(right.created_at).getTime() - new Date(left.created_at).getTime();
  });
  return { items: merged.slice(input.skip, input.skip + input.take),
    total: total + receiptTotal, skip: input.skip, take: input.take };
}

/** Record a physical receipt, update the serialized stock valuation pool and capture its durable GL source together. */
/**
 * 079 WP-16 T101-01 (G58, FR-061, INV-01): the shelf a write touches, and the allocation row it moves.
 *
 * The balance stays the quantity and the valuation (master §14.2). These two helpers are the only places that touch `accounting_stock_allocations`,
 * so every path that moves a balance moves its detail in the same transaction, and the reconciliation in T100-02 has something to agree with.
 */
/**
 * The branch's default shelf, or null when the branch has no location at all. Exported because the #870 backfill places stock on the same shelf a write
 * would choose, and a second copy of this ordering would drift the moment the preference changes.
 */
export const defaultLocationOf = async (tx: Prisma.TransactionClient, organizationId: string, branchId: string): Promise<string | null> => {
  await ensureDefaults(organizationId, branchId, tx);
  const fallback = await tx.storageLocation.findFirst({ where: { organization_id: organizationId, warehouse: { branch_id: branchId } },
    orderBy: [{ is_default: 'desc' }, { created_at: 'asc' }], select: { id: true } });
  return fallback?.id ?? null;
};

/**
 * Where each line of one write lands in one branch: the shelf it names, or the branch's default when it names none. Read once for the whole write - one query for
 * every shelf named and one look for the default - because a receipt holds up to 200 lines and its balance rows stay locked while this runs (#863).
 */
export const locationsOf = async (tx: Prisma.TransactionClient, organizationId: string, branchId: string, named: ReadonlyArray<string | undefined>) => {
  // The database spells an id in lower case whatever the caller sent, and two spellings of one shelf are one shelf.
  const ids = [...new Set(named.flatMap((id) => (id ? [id.toLowerCase()] : [])))];
  const found = ids.length === 0 ? [] : await tx.storageLocation.findMany({ where: { id: { in: ids }, organization_id: organizationId },
    select: { id: true, warehouse: { select: { branch_id: true } } } });
  const branchOf = new Map(found.map((row) => [row.id, row.warehouse.branch_id]));
  for (const id of ids) {
    // A location of another branch is a field failure, not a 404: the caller named a real place and the answer is that it is not this one.
    if (!branchOf.has(id)) throw validationError([{ field: 'storage_location_id', key: 'accounting.storage_location_not_found' }]);
    if (branchOf.get(id) !== branchId) throw validationError([{ field: 'storage_location_id', key: 'accounting.storage_location_wrong_branch' }]);
  }
  const fallback = named.every(Boolean) ? null : await defaultLocationOf(tx, organizationId, branchId);
  return (id?: string): string => {
    const location = id ? id.toLowerCase() : fallback;
    if (!location) throw conflict('accounting.storage_location_missing');
    return location;
  };
};

export const allocate = async (tx: Prisma.TransactionClient, key: { organizationId: string; bookId: string; itemId: string; branchId: string;
  locationId: string }, delta: bigint) => {
  const id = { organization_id: key.organizationId, book_id: key.bookId, item_id: key.itemId, branch_id: key.branchId, storage_location_id: key.locationId };
  const row = await tx.accountingStockAllocation.findUnique({ where: { organization_id_book_id_item_id_branch_id_storage_location_id: id } });
  const next = (row?.quantity_milli ?? 0n) + delta;
  // Taking more than this shelf holds is the drift T101-02 reports: refusing it here is what keeps the sum equal in the first place.
  if (next < 0n) throw conflict('accounting.storage_location_insufficient');
  await tx.accountingStockAllocation.upsert({ where: { organization_id_book_id_item_id_branch_id_storage_location_id: id },
    create: { ...id, quantity_milli: next }, update: { quantity_milli: next } });
};

export async function receiveStock(tx: Prisma.TransactionClient, input: {
  organizationId: string; actorId: string; idempotencyKey: string; branchIds?: readonly string[]; body: ReceiptInput;
}) {
  const book = await stockBook(tx, input.organizationId);
  const body = input.body;
  if (input.branchIds && !input.branchIds.includes(body.branch_id)) throw notFound('errors.branch_not_found');
  const branch = await tx.branch.findFirst({ where: { id: body.branch_id, organization_id: input.organizationId }, select: { id: true } });
  // #1002: only a purchase has a supplier. The validator refuses the contradictions first; these are repeated here because
  // this function is also called from the cutover fixture and from tests, where no validator ran.
  const source = body.source ?? 'purchase';
  if (source === 'purchase' && !body.supplier_id) throw validationError([{ field: 'supplier_id', key: 'accounting.receipt_supplier_required' }]);
  if (source !== 'purchase' && body.supplier_id) throw validationError([{ field: 'supplier_id', key: 'accounting.receipt_supplier_not_allowed' }]);
  if (!body.supplier_id && body.receipt_number?.trim()) throw validationError([{ field: 'receipt_number', key: 'accounting.receipt_number_not_allowed' }]);
  // A purchase keeps its number; only a supplier-less receipt is generated. Keyed off the source, not off a missing number:
  // generating for a purchase would write a purchase numbered `SAMPLE-000001` and refuse nothing.
  if (source === 'purchase' && !body.receipt_number?.trim()) throw validationError([{ field: 'receipt_number', key: 'accounting.receipt_number_required' }]);
  const supplier = body.supplier_id
    ? await tx.accountingSupplier.findFirst({ where: { id: body.supplier_id, organization_id: input.organizationId, book_id: book.id, active: true } })
    : null;
  if (!branch || (body.supplier_id && !supplier)) throw notFound();

  // The request hash covers the request, not the receipt it produces. `source` enters it only when it is not the default,
  // which keeps the fingerprint of every purchase written before this column existed (a retry that crosses the deploy is
  // still a retry; tests/accounting/stock-allocations.test.ts pins that hash) while a retry that changed the source still
  // conflicts, because the two requests hash to different shapes. The generated number is deliberately not in it: it is new
  // on every attempt, so hashing it would turn a legitimate retry into a conflict.
  const normalized = {
    ...(source === 'purchase' ? {} : { source }),
    supplier_id: body.supplier_id ?? null, branch_id: body.branch_id, receipt_number: body.receipt_number?.trim() ?? null,
    received_on: body.received_on,
    lines: body.lines.map((line) => ({ item_id: line.item_id, quantity_milli: BigInt(line.quantity_milli).toString(),
      unit_cost_minor: BigInt(line.unit_cost_minor).toString(), lot_number: line.lot_number?.trim() || null, expires_on: line.expires_on ?? null,
      ...shelvesNamed(line), ...(line.inspection ? { inspection: true } : {}) })),
  };
  const requestHash = hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78001, hashtext(${`${input.organizationId}:stock-receipt:${input.idempotencyKey}`}))) SELECT true AS locked FROM held`;
  const prior = await tx.accountingStockReceipt.findFirst({ where: {
    organization_id: input.organizationId, book_id: book.id, idempotency_key: input.idempotencyKey,
  }, include: { lines: true } });
  if (prior) {
    if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { ...prior, replayed: true };
  }

  const itemIds = [...new Set(body.lines.map((line) => line.item_id))];
  const items = await tx.accountingStockItem.findMany({ where: { id: { in: itemIds }, organization_id: input.organizationId, book_id: book.id, active: true }, select: { id: true } });
  if (items.length !== itemIds.length) throw notFound('accounting.stock_item_not_found');
  const computed = body.lines.map((line, index) => {
    const quantity = BigInt(line.quantity_milli);
    const unitCost = BigInt(line.unit_cost_minor);
    return { ...line, line_number: index + 1, quantity, unitCost, value: totalMinor(quantity, unitCost) };
  });
  const total = computed.reduce((sum, line) => sum + line.value, 0n);
  // #1002: with no supplier there is no invoice number to type, so the server writes one. It comes from a sequence rather
  // than max+1 so two clerks receiving at the same moment cannot pick the same number, and the partial index on
  // (organization_id, book_id, receipt_number) WHERE supplier_id IS NULL is the backstop if one ever does.
  const receiptNumber = normalized.receipt_number ?? `SAMPLE-${
    (await tx.$queryRaw<Array<{ nextval: bigint }>>`SELECT nextval('accounting_sample_receipt_seq') AS nextval`)[0].nextval
      .toString().padStart(6, '0')}`;
  const receipt = await tx.accountingStockReceipt.create({ data: {
    organization_id: input.organizationId, book_id: book.id, supplier_id: supplier?.id ?? null, source, branch_id: branch.id,
    receipt_number: receiptNumber, received_on: day(body.received_on), actor_id: input.actorId,
    idempotency_key: input.idempotencyKey, request_hash: requestHash,
  } });
  await tx.accountingStockReceiptLine.createMany({ data: computed.map((line) => ({
    organization_id: input.organizationId, book_id: book.id, receipt_id: receipt.id, item_id: line.item_id, line_number: line.line_number,
    quantity_milli: line.quantity, unit_cost_minor: line.unitCost, value_minor: line.value,
    lot_number: line.lot_number?.trim() || null, expires_on: line.expires_on ? day(line.expires_on) : null,
  })) });
  const receiptLines = await tx.accountingStockReceiptLine.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    receipt_id: receipt.id }, orderBy: { line_number: 'asc' } });
  await tx.accountingStockLayer.createMany({ data: receiptLines.map((line) => ({
    organization_id: input.organizationId, book_id: book.id, item_id: line.item_id, branch_id: branch.id,
    receipt_line_id: line.id, received_on: day(body.received_on), original_quantity_milli: line.quantity_milli,
    original_value_minor: line.value_minor, remaining_quantity_milli: line.quantity_milli, remaining_value_minor: line.value_minor,
  })) });

  const locationFor = await locationsOf(tx, input.organizationId, branch.id, body.lines.map((line) => line.storage_location_id));
  for (const itemId of itemIds) {
    await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78002, hashtext(${`${input.organizationId}:${book.id}:${itemId}:${branch.id}`}))) SELECT true AS locked FROM held`;
    const itemLines = computed.filter((line) => line.item_id === itemId);
    const quantity = itemLines.reduce((sum, line) => sum + line.quantity, 0n);
    const value = itemLines.reduce((sum, line) => sum + line.value, 0n);
    const key = { organization_id_book_id_item_id_branch_id: {
      organization_id: input.organizationId, book_id: book.id, item_id: itemId, branch_id: branch.id,
    } };
    const balance = await tx.accountingStockBalance.findUnique({ where: key });
    await tx.accountingStockBalance.upsert({
      where: key,
      create: { organization_id: input.organizationId, book_id: book.id, item_id: itemId, branch_id: branch.id,
        quantity_milli: quantity, value_minor: value },
      update: { quantity_milli: (balance?.quantity_milli ?? 0n) + quantity, value_minor: (balance?.value_minor ?? 0n) + value },
    });
    // 079 T101-01: the same transaction says where it landed. Two lines of one item may name two shelves, so the quantity is grouped by location
    // before it is written - a per-line upsert would be the same rows with more round trips, but the grouping is what makes the sum obvious.
    const byLocation = new Map<string, bigint>();
    for (const line of itemLines) {
      const locationId = locationFor(line.storage_location_id);
      byLocation.set(locationId, (byLocation.get(locationId) ?? 0n) + line.quantity);
    }
    for (const [locationId, allocated] of byLocation) {
      await allocate(tx, { organizationId: input.organizationId, bookId: book.id, itemId, branchId: branch.id, locationId }, allocated);
    }
  }

  // 079 T102-01: a line that arrives for inspection is held, not available. The hold is placed after the balance and the allocation, in the same
  // transaction, so there is no moment where the stock is both counted as available and known to be waiting for someone to look at it.
  const heldLines = receiptLines.filter((line) => computed[line.line_number - 1]?.inspection);
  for (const line of heldLines) {
    await placeHold(tx, { organizationId: input.organizationId, bookId: book.id, itemId: line.item_id, branchId: branch.id,
      locationId: locationFor(computed[line.line_number - 1].storage_location_id) }, {
      quantityMilli: line.quantity_milli, reasonCode: 'inspection', actorId: input.actorId, receiptLineId: line.id,
    });
  }

  const payload = { receipt_id: receipt.id, branch_id: branch.id, supplier_id: supplier?.id ?? null, total_minor: total.toString(),
    lines: receiptLines.map((line) => ({ line_id: line.id, item_id: line.item_id, quantity_milli: line.quantity_milli.toString(), value_minor: line.value_minor.toString() })) };
  const payloadHash = hash(payload);
  // No ledger while the book is not activated: the stock is real, the accounting entry is not (079 WP-15 T098-02).
  if (book.activated_at) {
    await captureAccountingSource(tx, {
      organization_id: input.organizationId, book_id: book.id, source_kind: 'supplier_receipt', source_id: receipt.id,
      event_kind: 'received', source_version: 1, predecessor_id: null, effective_day: day(body.received_on), payload,
      payload_hash: payloadHash, attempt_count: 0, next_attempt_at: new Date(),
    });
  }
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_stock_receipt',
    entity_id: receipt.id, description: `receive stock ${receipt.receipt_number}`, changes: { total_minor: { before: null, after: total.toString() } } });
  return { ...receipt, lines: receiptLines, total_minor: total.toString(), replayed: false };
}

/** Capture an immutable stock consumption, loss or write-down and its exact cost basis. */
export async function recordStockMovement(tx: Prisma.TransactionClient, input: {
  organizationId: string; actorId: string; idempotencyKey: string; branchIds?: readonly string[]; body: StockMovementInput;
}) {
  const book = await stockBook(tx, input.organizationId);
  const body = input.body;
  if (input.branchIds && !input.branchIds.includes(body.branch_id)) throw notFound('errors.branch_not_found');
  const branch = await tx.branch.findFirst({ where: { id: body.branch_id, organization_id: input.organizationId }, select: { id: true } });
  if (!branch) throw notFound('errors.branch_not_found');
  const isTransfer = body.movement_kind === 'transfer';
  const isReturn = body.movement_kind === 'return';
  if (isTransfer !== Boolean(body.target_branch_id) || body.target_branch_id === body.branch_id) throw conflict('accounting.stock_transfer_target_invalid');
  if (isReturn !== Boolean(body.supplier_bill_id) || body.supplier_bill_id && isTransfer) throw conflict('accounting.supplier_return_bill_required');
  const targetBranch = isTransfer ? await tx.branch.findFirst({ where: { id: body.target_branch_id!, organization_id: input.organizationId }, select: { id: true } }) : null;
  if (isTransfer && (!targetBranch || (input.branchIds && !input.branchIds.includes(targetBranch.id)))) throw notFound('errors.branch_not_found');
  if (new Set(body.lines.map((line) => line.item_id)).size !== body.lines.length) throw conflict('accounting.stock_movement_duplicate_item');
  const normalized = { ...body, reason: body.reason.trim(), lines: body.lines.map((line) => ({ item_id: line.item_id,
    quantity_milli: BigInt(line.quantity_milli).toString(), supplier_bill_line_id: line.supplier_bill_line_id ?? null, ...shelvesNamed(line) })) };
  const requestHash = hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78005, hashtext(${`${input.organizationId}:stock-movement:${input.idempotencyKey}`}))) SELECT true AS locked FROM held`;
  const prior = await tx.accountingStockMovement.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    idempotency_key: input.idempotencyKey }, include: { lines: true } });
  if (prior) {
    if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { ...prior, total_minor: prior.lines.reduce((sum, line) => sum + line.value_minor, 0n).toString(),
      lines: prior.lines.map((line) => ({ ...line, quantity_milli: line.quantity_milli.toString(), value_minor: line.value_minor.toString() })), replayed: true };
  }
  const itemIds = body.lines.map((line) => line.item_id);
  const items = await tx.accountingStockItem.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    id: { in: itemIds }, active: true }, select: { id: true } });
  if (items.length !== itemIds.length) throw notFound('accounting.stock_item_not_found');

  // Serialize all balance, layer, and bill-credit calculations against receipts, bills, and other movements.
  const itemBranchKeys = [...new Set(itemIds.flatMap((itemId) => [branch.id, ...(targetBranch ? [targetBranch.id] : [])]
    .map((branchId) => `${input.organizationId}:${book.id}:${itemId}:${branchId}`)))].sort();
  for (const key of itemBranchKeys) {
    await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78002, hashtext(${key}))) SELECT true AS locked FROM held`;
  }
  for (const lockBranchId of [branch.id, ...(targetBranch ? [targetBranch.id] : [])].sort()) {
    await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78006, hashtext(${`${input.organizationId}:${book.id}:${lockBranchId}`}))) SELECT true AS locked FROM held`;
  }

  let supplierCreditMinor = 0n;
  let supplierTaxMinor = 0n;
  let supplierBill: Awaited<ReturnType<typeof tx.accountingSupplierBill.findFirst>> = null;
  if (isReturn) {
    if (body.lines.some((line) => !line.supplier_bill_line_id)
      || new Set(body.lines.map((line) => line.supplier_bill_line_id)).size !== body.lines.length) throw conflict('accounting.supplier_return_lines_invalid');
    await tx.$queryRaw`SELECT id FROM accounting_supplier_bills WHERE id = ${body.supplier_bill_id!}::uuid
      AND organization_id = ${input.organizationId}::uuid AND book_id = ${book.id}::uuid FOR UPDATE`;
    supplierBill = await tx.accountingSupplierBill.findFirst({ where: { id: body.supplier_bill_id!, organization_id: input.organizationId,
      book_id: book.id, branch_id: branch.id } });
    if (!supplierBill) throw notFound('accounting.supplier_bill_not_found');
    for (const line of body.lines) {
      const billLine = await tx.accountingSupplierBillLine.findFirst({ where: { id: line.supplier_bill_line_id!, organization_id: input.organizationId,
        book_id: book.id, bill_id: supplierBill.id }, include: { receipt_line: { select: { item_id: true } } } });
      const quantity = BigInt(line.quantity_milli);
      if (!billLine || billLine.receipt_line.item_id !== line.item_id || quantity <= 0n) throw notFound('accounting.supplier_return_line_not_found');
      const priorLines = await tx.accountingStockMovementLine.aggregate({ where: { organization_id: input.organizationId, book_id: book.id,
        supplier_bill_line_id: billLine.id, movement: { movement_kind: 'return' } }, _sum: { quantity_milli: true } });
      const priorQuantity = priorLines._sum.quantity_milli ?? 0n;
      if (priorQuantity + quantity > billLine.quantity_milli) throw conflict('accounting.supplier_return_quantity_exceeded');
      const priorNet = roundPart(billLine.net_minor, priorQuantity, billLine.quantity_milli);
      const nextNet = roundPart(billLine.net_minor, priorQuantity + quantity, billLine.quantity_milli);
      const priorTax = roundPart(billLine.tax_minor, priorQuantity, billLine.quantity_milli);
      const nextTax = roundPart(billLine.tax_minor, priorQuantity + quantity, billLine.quantity_milli);
      supplierCreditMinor += nextNet - priorNet + nextTax - priorTax;
      supplierTaxMinor += nextTax - priorTax;
    }
    const paid = await tx.accountingSupplierPayment.aggregate({ where: { organization_id: input.organizationId, book_id: book.id,
      bill_id: supplierBill.id }, _sum: { amount_minor: true } });
    const credited = await tx.accountingStockMovement.aggregate({ where: { organization_id: input.organizationId, book_id: book.id,
      supplier_bill_id: supplierBill.id, movement_kind: 'return' }, _sum: { supplier_credit_minor: true } });
    if ((paid._sum.amount_minor ?? 0n) + (credited._sum.supplier_credit_minor ?? 0n) + supplierCreditMinor > supplierBill.total_minor) {
      throw conflict('accounting.supplier_credit_over_balance');
    }
  }

  const movement = await tx.accountingStockMovement.create({ data: { organization_id: input.organizationId, book_id: book.id,
    branch_id: branch.id, target_branch_id: targetBranch?.id ?? null, supplier_bill_id: supplierBill?.id ?? null,
    movement_kind: body.movement_kind, reason: normalized.reason, effective_day: day(body.effective_day), actor_id: input.actorId,
    idempotency_key: input.idempotencyKey, request_hash: requestHash, supplier_credit_minor: supplierCreditMinor, supplier_tax_minor: supplierTaxMinor } });
  const postingLines: Array<{ item_id: string; quantity_milli: string; value_minor: string }> = [];
  // 079 WP-16 T103-01: what this movement did to the lots, signed and per shelf, written with the movement and read back by its reversal.
  const lotRows: LotMovement[] = [];
  const persistentLines: Array<{ organization_id: string; book_id: string; movement_id: string; item_id: string; layer_id: string | null;
    supplier_bill_line_id?: string | null; line_number: number; quantity_milli: bigint; value_minor: bigint }> = [];
  // 079 T101-01: the shelf each line leaves, and the shelf it arrives on when it is a transfer. Resolved before the cost branches so both of them move
  // the same detail; a write-down changes the value and not the quantity, so it moves nothing here.
  const sourceFor = await locationsOf(tx, input.organizationId, branch.id, body.lines.map((line) => line.storage_location_id));
  const targetFor = targetBranch ? await locationsOf(tx, input.organizationId, targetBranch.id, body.lines.map((line) => line.target_storage_location_id)) : null;
  for (const [index, requested] of body.lines.entries()) {
    const quantity = BigInt(requested.quantity_milli);
    const sourceLocation = sourceFor(requested.storage_location_id);
    const targetLocation = targetFor ? targetFor(requested.target_storage_location_id) : null;
    const balanceKey = { organization_id_book_id_item_id_branch_id: { organization_id: input.organizationId, book_id: book.id,
      item_id: requested.item_id, branch_id: branch.id } };
    const balance = await tx.accountingStockBalance.findUnique({ where: balanceKey });
    if (!balance || quantity <= 0n || quantity > balance.quantity_milli) throw conflict('accounting.stock_insufficient');
    // 079 T102-02: the quantity the clinic holds is not the quantity it may issue. A hold has claimed part of this balance, and taking it would make the
    // hold a note rather than a claim - so the movement stops here, naming the hold rows, before any balance, layer or shelf has been touched. The item's
    // advisory lock is already held (78002, above), so the holds read here cannot change under the answer. A write-down is exempt because it moves value
    // and not quantity: it cannot turn held stock into available stock, so it cannot be the way around a hold.
    //
    // The guard owns both refusals, so this ordering is not load-bearing: `assertAvailable` answers `stock_insufficient` for a quantity beyond the balance
    // and `stock_held` only for a quantity the clinic does hold. The check above stays for a balance that does not exist and for a quantity of zero or
    // less, which are facts about the request rather than about holds.
    let picks: LotPick[] = [];
    if (body.movement_kind !== 'write_down') {
      assertAvailable({ requestedMilli: quantity, balanceMilli: balance.quantity_milli,
        holds: await openHoldsOf(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: branch.id }) });
      // 079 WP-16 T103-01 (FR-064, INV-04): which lots this line takes. FEFO, from the shelf the stock leaves, because that is where the batches physically
      // are. An item with no lot detail reaches nothing here and moves exactly as it did before this release - the untracked remainder is the whole quantity.
      picks = pickLots(await lotQuantitiesOf(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id,
        branchId: branch.id, locationId: sourceLocation }), quantity);
    }
    if (book.stock_method === 'moving_average') {
      const cost = issueMovingAverage({ quantity_milli: balance.quantity_milli, value_minor: balance.value_minor }, quantity).cost_minor;
      await tx.accountingStockBalance.update({ where: balanceKey, data: { quantity_milli: balance.quantity_milli
        - (body.movement_kind === 'write_down' ? 0n : quantity), value_minor: balance.value_minor - cost } });
      if (isTransfer && targetBranch) {
        const targetKey = { organization_id_book_id_item_id_branch_id: { organization_id: input.organizationId, book_id: book.id,
          item_id: requested.item_id, branch_id: targetBranch.id } };
        const targetBalance = await tx.accountingStockBalance.findUnique({ where: targetKey });
        await tx.accountingStockBalance.upsert({ where: targetKey,
          create: { organization_id: input.organizationId, book_id: book.id, item_id: requested.item_id, branch_id: targetBranch.id,
            quantity_milli: quantity, value_minor: cost },
          update: { quantity_milli: (targetBalance?.quantity_milli ?? 0n) + quantity, value_minor: (targetBalance?.value_minor ?? 0n) + cost } });
      }
    // 079 T101-01: the detail moves with the balance, in this transaction. A write-down changes value only, so it moves no quantity.
    if (body.movement_kind !== 'write_down') {
      await allocate(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: branch.id,
        locationId: sourceLocation }, -quantity);
      // 079 WP-16 T103-01: the lot detail leaves with the shelf, in the order the picks were made, and the movement records it. What the picks do not cover
      // is that shelf's untracked remainder and it stays where it is - no lot is invented for it.
      for (const pick of picks) {
        await addLotQuantity(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: branch.id,
          locationId: sourceLocation, lotId: pick.lot_id }, -pick.quantity_milli);
        lotRows.push({ itemId: requested.item_id, branchId: branch.id, locationId: sourceLocation, lotId: pick.lot_id,
          quantity: -pick.quantity_milli });
      }
    }
    if (targetLocation && targetBranch) {
      await allocate(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: targetBranch.id,
        locationId: targetLocation }, quantity);
      // A transfer carries the batch with it, so the receiving branch's lot detail is the truth about the stock that arrived, and the record names both
      // sides - which is what lets a reversal send the same batch back.
      for (const pick of picks) {
        await addLotQuantity(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: targetBranch.id,
          locationId: targetLocation, lotId: pick.lot_id }, pick.quantity_milli);
        lotRows.push({ itemId: requested.item_id, branchId: targetBranch.id, locationId: targetLocation, lotId: pick.lot_id,
          quantity: pick.quantity_milli });
      }
    }
      persistentLines.push({ organization_id: input.organizationId, book_id: book.id, movement_id: movement.id, item_id: requested.item_id,
        layer_id: null, supplier_bill_line_id: requested.supplier_bill_line_id ?? null, line_number: persistentLines.length + 1,
        quantity_milli: quantity, value_minor: cost });
      postingLines.push({ item_id: requested.item_id, quantity_milli: quantity.toString(), value_minor: cost.toString() });
      continue;
    }
    const layers = await tx.accountingStockLayer.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
      item_id: requested.item_id, branch_id: branch.id, remaining_quantity_milli: { gt: 0n } }, orderBy: [{ received_on: 'asc' }, { created_at: 'asc' }] });
    const layerTotalQuantity = layers.reduce((sum, layer) => sum + layer.remaining_quantity_milli, 0n);
    const layerTotalValue = layers.reduce((sum, layer) => sum + layer.remaining_value_minor, 0n);
    if (!layers.length || layerTotalQuantity !== balance.quantity_milli || layerTotalValue !== balance.value_minor) {
      throw conflict('accounting.stock_layer_reconciliation_required');
    }

    let issueCost: bigint;
    let nextLayerStates: Array<{ layerId: string; quantity: bigint; value: bigint }>;
    if (book.stock_method === 'fifo') {
      const issued = issueFifo(layers.map((layer) => ({ quantity_milli: layer.remaining_quantity_milli, value_minor: layer.remaining_value_minor })), quantity);
      issueCost = issued.cost_minor;
      let remainingQuantity = quantity;
      nextLayerStates = layers.map((layer) => {
        const take = remainingQuantity < layer.remaining_quantity_milli ? remainingQuantity : layer.remaining_quantity_milli;
        const retainedValue = take === layer.remaining_quantity_milli ? 0n : (take * layer.remaining_value_minor + layer.remaining_quantity_milli / 2n) / layer.remaining_quantity_milli;
        remainingQuantity -= take;
        return { layerId: layer.id, quantity: layer.remaining_quantity_milli - take, value: layer.remaining_value_minor - retainedValue };
      });
    } else throw conflict('accounting.stock_method_invalid');
    const quantityDelta = body.movement_kind === 'write_down' ? 0n : quantity;
    for (const state of nextLayerStates) {
      const before = layers.find((layer) => layer.id === state.layerId)!;
      const usedQuantity = before.remaining_quantity_milli - state.quantity;
      const usedValue = before.remaining_value_minor - state.value;
      if (usedQuantity === 0n && usedValue === 0n) continue;
      await tx.accountingStockLayer.update({ where: { organization_id_book_id_id: { organization_id: input.organizationId, book_id: book.id,
        id: state.layerId } }, data: { remaining_quantity_milli: before.remaining_quantity_milli - (body.movement_kind === 'write_down' ? 0n : usedQuantity),
        remaining_value_minor: state.value } });
      if (isTransfer && targetBranch && usedQuantity > 0n) {
        const targetLayerKey = { organization_id_book_id_receipt_line_id_branch_id: { organization_id: input.organizationId,
          book_id: book.id, receipt_line_id: before.receipt_line_id, branch_id: targetBranch.id } };
        const targetLayer = await tx.accountingStockLayer.findUnique({ where: targetLayerKey });
        await tx.accountingStockLayer.upsert({ where: targetLayerKey,
          create: { organization_id: input.organizationId, book_id: book.id, item_id: requested.item_id, branch_id: targetBranch.id,
            receipt_line_id: before.receipt_line_id, received_on: before.received_on, original_quantity_milli: usedQuantity,
            original_value_minor: usedValue, remaining_quantity_milli: usedQuantity, remaining_value_minor: usedValue },
          update: { original_quantity_milli: (targetLayer?.original_quantity_milli ?? 0n) + usedQuantity,
            original_value_minor: (targetLayer?.original_value_minor ?? 0n) + usedValue,
            remaining_quantity_milli: (targetLayer?.remaining_quantity_milli ?? 0n) + usedQuantity,
            remaining_value_minor: (targetLayer?.remaining_value_minor ?? 0n) + usedValue } });
      }
      persistentLines.push({ organization_id: input.organizationId, book_id: book.id, movement_id: movement.id, item_id: requested.item_id,
        layer_id: state.layerId, supplier_bill_line_id: requested.supplier_bill_line_id ?? null,
        line_number: persistentLines.length + 1, quantity_milli: usedQuantity, value_minor: usedValue });
      postingLines.push({ item_id: requested.item_id, quantity_milli: usedQuantity.toString(), value_minor: usedValue.toString() });
    }
    await tx.accountingStockBalance.update({ where: balanceKey, data: { quantity_milli: balance.quantity_milli - quantityDelta,
      value_minor: balance.value_minor - issueCost } });
    if (isTransfer && targetBranch) {
      const targetKey = { organization_id_book_id_item_id_branch_id: { organization_id: input.organizationId, book_id: book.id,
        item_id: requested.item_id, branch_id: targetBranch.id } };
      const targetBalance = await tx.accountingStockBalance.findUnique({ where: targetKey });
      await tx.accountingStockBalance.upsert({ where: targetKey,
        create: { organization_id: input.organizationId, book_id: book.id, item_id: requested.item_id, branch_id: targetBranch.id,
          quantity_milli: quantity, value_minor: issueCost },
        update: { quantity_milli: (targetBalance?.quantity_milli ?? 0n) + quantity, value_minor: (targetBalance?.value_minor ?? 0n) + issueCost } });
    }
    if (body.movement_kind === 'write_down') {
      // A write-down affects only value. The requested quantity records the affected stock subset, not a physical issue.
      const totalRecorded = persistentLines.slice(-layers.length).reduce((sum, line) => sum + line.value_minor, 0n);
      if (totalRecorded !== issueCost) throw conflict('accounting.stock_layer_reconciliation_required');
    }
    // 079 T101-01: the detail moves with the balance, in this transaction. A write-down changes value only, so it moves no quantity.
    if (body.movement_kind !== 'write_down') {
      await allocate(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: branch.id,
        locationId: sourceLocation }, -quantity);
      // 079 WP-16 T103-01: the lot detail leaves with the shelf, in the order the picks were made, and the movement records it. What the picks do not cover
      // is that shelf's untracked remainder and it stays where it is - no lot is invented for it.
      for (const pick of picks) {
        await addLotQuantity(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: branch.id,
          locationId: sourceLocation, lotId: pick.lot_id }, -pick.quantity_milli);
        lotRows.push({ itemId: requested.item_id, branchId: branch.id, locationId: sourceLocation, lotId: pick.lot_id,
          quantity: -pick.quantity_milli });
      }
    }
    if (targetLocation && targetBranch) {
      await allocate(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: targetBranch.id,
        locationId: targetLocation }, quantity);
      // A transfer carries the batch with it, so the receiving branch's lot detail is the truth about the stock that arrived, and the record names both
      // sides - which is what lets a reversal send the same batch back.
      for (const pick of picks) {
        await addLotQuantity(tx, { organizationId: input.organizationId, bookId: book.id, itemId: requested.item_id, branchId: targetBranch.id,
          locationId: targetLocation, lotId: pick.lot_id }, pick.quantity_milli);
        lotRows.push({ itemId: requested.item_id, branchId: targetBranch.id, locationId: targetLocation, lotId: pick.lot_id,
          quantity: pick.quantity_milli });
      }
    }
    if (persistentLines.length === 0) {
      persistentLines.push({ organization_id: input.organizationId, book_id: book.id, movement_id: movement.id, item_id: requested.item_id,
        layer_id: null, supplier_bill_line_id: requested.supplier_bill_line_id ?? null, line_number: persistentLines.length + 1,
        quantity_milli: quantity, value_minor: issueCost });
      postingLines.push({ item_id: requested.item_id, quantity_milli: quantity.toString(), value_minor: issueCost.toString() });
    }
  }
  await tx.accountingStockMovementLine.createMany({ data: persistentLines });
  await recordLotMovements(tx, { organizationId: input.organizationId, bookId: book.id, movementId: movement.id, rows: lotRows });
  const total = postingLines.reduce((sum, line) => sum + BigInt(line.value_minor), 0n);
  const payload = { movement_id: movement.id, branch_id: branch.id, destination_branch_id: targetBranch?.id ?? null,
    supplier_bill_id: supplierBill?.id ?? null, supplier_credit_minor: supplierCreditMinor.toString(), supplier_tax_minor: supplierTaxMinor.toString(),
    movement_kind: movement.movement_kind, total_minor: total.toString(), lines: postingLines };
  const predecessor = await tx.accountingSourceEvent.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    source_kind: { in: ['supplier_receipt', 'supplier_bill', 'stock_movement'] } }, orderBy: [{ captured_at: 'desc' }, { id: 'desc' }] });
  // No ledger while the book is not activated: the movement and its cost basis are recorded, the accounting entry is not (079 WP-15 T098-02).
  if (book.activated_at) {
    await captureAccountingSource(tx, { organization_id: input.organizationId, book_id: book.id, source_kind: 'stock_movement', source_id: movement.id,
      event_kind: 'movement', source_version: 1, predecessor_id: predecessor?.id ?? null, effective_day: day(body.effective_day), payload,
      payload_hash: hash(payload), attempt_count: 0, next_attempt_at: new Date() });
  }
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_stock_movement',
    entity_id: movement.id, description: `${body.movement_kind} stock: ${normalized.reason}`, changes: { total_minor: { before: null, after: total.toString() } } });
  return { ...movement, total_minor: total.toString(), lines: persistentLines.map((line) => ({ ...line,
    quantity_milli: line.quantity_milli.toString(), value_minor: line.value_minor.toString() })), replayed: false };
}

type SupplierBillInput = {
  receipt_id: string; supplier_number: string; invoice_day: string; due_day: string; net_minor: string; tax_minor: string;
  lines: Array<{ receipt_line_id: string; quantity_milli: string; net_minor: string; tax_minor: string }>;
};

/** Match one supplier invoice to received quantities, freeze tax and cost evidence, and capture the posting predecessor. */
export async function issueSupplierBill(tx: Prisma.TransactionClient, input: {
  organizationId: string; actorId: string; idempotencyKey: string; branchIds?: readonly string[]; body: SupplierBillInput;
}) {
  const book = await activeBook(tx, input.organizationId);
  const body = input.body;
  const normalized = { ...body, supplier_number: body.supplier_number.trim(),
    net_minor: BigInt(body.net_minor).toString(), tax_minor: BigInt(body.tax_minor).toString(),
    lines: body.lines.map((line) => ({ receipt_line_id: line.receipt_line_id, quantity_milli: BigInt(line.quantity_milli).toString(),
      net_minor: BigInt(line.net_minor).toString(), tax_minor: BigInt(line.tax_minor).toString() })) };
  const requestHash = hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78003, hashtext(${`${input.organizationId}:supplier-bill:${input.idempotencyKey}`}))) SELECT true AS locked FROM held`;
  const prior = await tx.accountingSupplierBill.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    idempotency_key: input.idempotencyKey }, include: { lines: true } });
  if (prior) {
    if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { ...prior, replayed: true };
  }
  const receipt = await tx.accountingStockReceipt.findFirst({ where: { id: body.receipt_id, organization_id: input.organizationId, book_id: book.id },
    include: { lines: true } });
  if (!receipt || (input.branchIds && !input.branchIds.includes(receipt.branch_id))) throw notFound();
  // #1002: a sample or a gift has no supplier, so there is no payable to record against it. Refuse with its own code rather
  // than dereference the null when the bill is created below.
  if (!receipt.supplier_id) throw conflict('accounting.receipt_has_no_supplier');
  if (day(body.invoice_day) < receipt.received_on || day(body.due_day) < day(body.invoice_day)) throw conflict('accounting.supplier_bill_dates_invalid');
  if (new Set(body.lines.map((line) => line.receipt_line_id)).size !== body.lines.length) throw conflict('accounting.supplier_bill_line_duplicate');
  const netMinor = BigInt(body.net_minor);
  const taxMinor = BigInt(body.tax_minor);
  const total = netMinor + taxMinor;
  const lines: Array<{ receiptLineId: string; itemId: string; quantity: bigint; provisional: bigint; net: bigint; tax: bigint }> = [];
  for (const line of body.lines) {
    await tx.$queryRaw`SELECT id FROM accounting_stock_receipt_lines WHERE id = ${line.receipt_line_id}::uuid AND organization_id = ${input.organizationId}::uuid AND book_id = ${book.id}::uuid FOR UPDATE`;
    const receiptLine = receipt.lines.find((row) => row.id === line.receipt_line_id);
    if (!receiptLine) throw notFound();
    const quantity = BigInt(line.quantity_milli);
    const billed = await tx.accountingSupplierBillLine.aggregate({ where: { organization_id: input.organizationId, book_id: book.id,
      receipt_line_id: receiptLine.id }, _sum: { quantity_milli: true } });
    if (quantity + (billed._sum.quantity_milli ?? 0n) > receiptLine.quantity_milli) throw conflict('accounting.supplier_quantity_overbilled');
    lines.push({ receiptLineId: receiptLine.id, itemId: receiptLine.item_id, quantity,
      provisional: totalMinor(quantity, receiptLine.unit_cost_minor), net: BigInt(line.net_minor), tax: BigInt(line.tax_minor) });
  }
  if (!lines.length || total <= 0n || lines.reduce((sum, line) => sum + line.net, 0n) !== netMinor
    || lines.reduce((sum, line) => sum + line.tax, 0n) !== taxMinor) throw conflict('accounting.supplier_bill_totals_invalid');

  const bill = await tx.accountingSupplierBill.create({ data: { organization_id: input.organizationId, book_id: book.id,
    supplier_id: receipt.supplier_id, receipt_id: receipt.id, branch_id: receipt.branch_id, supplier_number: normalized.supplier_number,
    invoice_day: day(body.invoice_day), due_day: day(body.due_day), net_minor: netMinor, tax_minor: taxMinor, total_minor: total,
    actor_id: input.actorId, idempotency_key: input.idempotencyKey, request_hash: requestHash } });
  await tx.accountingSupplierBillLine.createMany({ data: lines.map((line, index) => ({ organization_id: input.organizationId, book_id: book.id,
    bill_id: bill.id, receipt_line_id: line.receiptLineId, line_number: index + 1, quantity_milli: line.quantity, net_minor: line.net, tax_minor: line.tax })) });

  const varianceLines: Array<{ receipt_line_id: string; item_id: string; provisional_minor: string; net_minor: string; tax_minor: string;
    variance_minor: string; inventory_variance_minor: string; consumed_variance_minor: string }> = [];
  for (const line of lines) {
    const netVariance = line.net - line.provisional;
    await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78002, hashtext(${`${input.organizationId}:${book.id}:${line.itemId}:${receipt.branch_id}`}))) SELECT true AS locked FROM held`;
    const stockKey = { organization_id_book_id_item_id_branch_id: { organization_id: input.organizationId,
      book_id: book.id, item_id: line.itemId, branch_id: receipt.branch_id } };
    const balance = await tx.accountingStockBalance.findUnique({ where: stockKey });
    const layer = await tx.accountingStockLayer.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
      branch_id: receipt.branch_id, receipt_line_id: line.receiptLineId } });
    if (!balance || !layer) throw conflict('accounting.stock_layer_missing');
    const receiptQuantity = receipt.lines.find((row) => row.id === line.receiptLineId)!.quantity_milli;
    const remainingQuantity = book.stock_method === 'fifo' ? layer.remaining_quantity_milli
      : (balance.quantity_milli < receiptQuantity ? balance.quantity_milli : receiptQuantity);
    const allocated = allocateLateVariance(netVariance < 0n ? -netVariance : netVariance, receiptQuantity, remainingQuantity);
    const sign = netVariance < 0n ? -1n : 1n;
    const inventoryVariance = allocated.inventory_minor * sign;
    const consumedVariance = allocated.consumed_expense_minor * sign;
    if (balance.value_minor + inventoryVariance < 0n || layer.remaining_value_minor + inventoryVariance < 0n
      || layer.original_value_minor + netVariance < 0n) throw conflict('accounting.stock_value_insufficient');
    await tx.accountingStockBalance.update({ where: stockKey, data: { value_minor: balance.value_minor + inventoryVariance } });
    if (netVariance !== 0n) await tx.accountingStockLayer.update({ where: { organization_id_book_id_id: {
      organization_id: input.organizationId, book_id: book.id, id: layer.id,
    } }, data: { original_value_minor: layer.original_value_minor + netVariance,
      remaining_value_minor: layer.remaining_value_minor + inventoryVariance } });
    varianceLines.push({ receipt_line_id: line.receiptLineId, item_id: line.itemId, provisional_minor: line.provisional.toString(),
      net_minor: line.net.toString(), tax_minor: line.tax.toString(), variance_minor: netVariance.toString(),
      inventory_variance_minor: inventoryVariance.toString(), consumed_variance_minor: consumedVariance.toString() });
  }

  const predecessor = await tx.accountingSourceEvent.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    source_kind: 'supplier_receipt', source_id: receipt.id, event_kind: 'received' }, orderBy: { source_version: 'desc' } });
  if (!predecessor) throw conflict('accounting.receipt_event_missing');
  const payload = { bill_id: bill.id, receipt_id: receipt.id, branch_id: receipt.branch_id, total_minor: total.toString(),
    net_minor: netMinor.toString(), tax_minor: taxMinor.toString(), lines: varianceLines };
  await captureAccountingSource(tx, { organization_id: input.organizationId, book_id: book.id, source_kind: 'supplier_bill', source_id: bill.id,
    event_kind: 'issued', source_version: 1, predecessor_id: predecessor.id, effective_day: day(body.invoice_day), payload,
    payload_hash: hash(payload), attempt_count: 0, next_attempt_at: new Date() });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_supplier_bill',
    entity_id: bill.id, description: `record supplier bill ${bill.supplier_number}`, changes: { total_minor: { before: null, after: total.toString() } } });
  return { ...bill, lines: await tx.accountingSupplierBillLine.findMany({ where: { organization_id: input.organizationId, book_id: book.id, bill_id: bill.id } }), replayed: false };
}

export async function recordSupplierPayment(tx: Prisma.TransactionClient, input: {
  organizationId: string; actorId: string; billId: string; idempotencyKey: string; branchIds?: readonly string[];
  amountMinor: bigint; paymentMethod: 'bank_transfer'; paidOn: string;
}) {
  const book = await activeBook(tx, input.organizationId);
  await tx.$queryRaw`SELECT id FROM accounting_supplier_bills WHERE id = ${input.billId}::uuid
    AND organization_id = ${input.organizationId}::uuid AND book_id = ${book.id}::uuid FOR UPDATE`;
  const bill = await tx.accountingSupplierBill.findFirst({ where: { id: input.billId, organization_id: input.organizationId, book_id: book.id } });
  if (!bill || (input.branchIds && !input.branchIds.includes(bill.branch_id))) throw notFound();
  const normalized = { bill_id: bill.id, amount_minor: input.amountMinor.toString(), payment_method: input.paymentMethod, paid_on: input.paidOn };
  const requestHash = hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78004, hashtext(${`${input.organizationId}:supplier-payment:${input.idempotencyKey}`}))) SELECT true AS locked FROM held`;
  const prior = await tx.accountingSupplierPayment.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    idempotency_key: input.idempotencyKey } });
  if (prior) {
    if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { ...prior, amount_minor: prior.amount_minor.toString(), replayed: true };
  }
  const paid = await tx.accountingSupplierPayment.aggregate({ where: { organization_id: input.organizationId, book_id: book.id, bill_id: bill.id },
    _sum: { amount_minor: true } });
  const credits = await tx.accountingStockMovement.aggregate({ where: { organization_id: input.organizationId, book_id: book.id,
    supplier_bill_id: bill.id, movement_kind: 'return' }, _sum: { supplier_credit_minor: true } });
  if (input.amountMinor <= 0n || (paid._sum.amount_minor ?? 0n) + (credits._sum.supplier_credit_minor ?? 0n) + input.amountMinor > bill.total_minor) {
    throw conflict('accounting.supplier_payment_over_balance');
  }
  const payment = await tx.accountingSupplierPayment.create({ data: { organization_id: input.organizationId, book_id: book.id,
    bill_id: bill.id, branch_id: bill.branch_id, amount_minor: input.amountMinor, payment_method: input.paymentMethod,
    paid_on: day(input.paidOn), actor_id: input.actorId, idempotency_key: input.idempotencyKey, request_hash: requestHash } });
  const billEvent = await tx.accountingSourceEvent.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    source_kind: 'supplier_bill', source_id: bill.id, event_kind: 'issued' }, orderBy: { source_version: 'desc' } });
  if (!billEvent) throw conflict('accounting.supplier_bill_event_missing');
  const payload = { payment_id: payment.id, bill_id: bill.id, branch_id: bill.branch_id, amount_minor: input.amountMinor.toString(),
    cash_account: 'bank' as const };
  await captureAccountingSource(tx, { organization_id: input.organizationId, book_id: book.id, source_kind: 'supplier_payment', source_id: payment.id,
    event_kind: 'disbursement', source_version: 1, predecessor_id: billEvent.id, effective_day: day(input.paidOn), payload,
    payload_hash: hash(payload), attempt_count: 0, next_attempt_at: new Date() });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_supplier_payment',
    entity_id: payment.id, description: `pay supplier bill ${bill.supplier_number}`, changes: { amount_minor: { before: null, after: input.amountMinor.toString() } } });
  return { ...payment, amount_minor: payment.amount_minor.toString(), replayed: false };
}

/**
 * #990: the receipts that still need a supplier bill.
 *
 * "Pending a bill" is a **quantity** question, not a row question. The bill-line trigger refuses a line whose quantity
 * would take the billed total past what the receipt line received (`accounting_guard_supplier_bill_line`, SQLSTATE
 * 23514), so a receipt can be partly billed on purpose and a second bill for the remainder is legitimate. A receipt is
 * therefore pending while the quantity billed across its lines is less than the quantity received.
 *
 * Naming this `unbilled` would have been read as "no supplier bill exists", which is a different answer and the wrong one
 * for a partly billed receipt: it would drop off the list with stock still unbilled. The route says `pending_bill` and
 * this comment is the definition.
 */
export async function listReceiptsPendingBill(tx: Prisma.TransactionClient, input: { organizationId: string; branchIds?: readonly string[]; limit?: number }) {
  // `stockBook`, not `activeBook`: a receipt can be received in a clinic that has not activated its book (#997), and a list
  // that refused in that state would hide exactly the stock that still needs its bill.
  const book = await stockBook(tx, input.organizationId);
  const where = { organization_id: input.organizationId, book_id: book.id, ...(input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) };
  // Oldest first, because the oldest unbilled receipt is the most overdue. The count is read separately and in full, so a
  // capped page can say "200 of 340": a capped list that does not say it is capped is a list that lies quietly.
  const candidates = await tx.accountingStockReceipt.findMany({
    where,
    select: { id: true, lines: { select: { quantity_milli: true, bill_lines: { select: { quantity_milli: true } } } } },
    orderBy: [{ received_on: 'asc' }, { created_at: 'asc' }],
  });
  const pendingIds = candidates.filter((receipt) => {
    const received = receipt.lines.reduce((sum, line) => sum + line.quantity_milli, 0n);
    const billed = receipt.lines.reduce((sum, line) => sum + line.bill_lines.reduce((inner, bill) => inner + bill.quantity_milli, 0n), 0n);
    return received - billed > 0n;
  }).map((receipt) => receipt.id);
  const page = pendingIds.slice(0, input.limit ?? 200);
  if (page.length === 0) return { items: [], total: 0 };
  const receipts = await tx.accountingStockReceipt.findMany({
    where: { ...where, id: { in: page } },
    include: {
      supplier: { select: { id: true, code: true, name: true } },
      branch: { select: { id: true, name: true } },
      lines: { select: { id: true, item_id: true, quantity_milli: true, unit_cost_minor: true, line_number: true,
        item: { select: { sku: true, name: true, unit: true } },
        bill_lines: { select: { quantity_milli: true } } } },
    },
    orderBy: [{ received_on: 'asc' }, { created_at: 'asc' }],
  });
  return {
    total: pendingIds.length,
    items: receipts.map((receipt) => {
      const received = receipt.lines.reduce((sum, line) => sum + line.quantity_milli, 0n);
      const billed = receipt.lines.reduce((sum, line) => sum + line.bill_lines.reduce((inner, bill) => inner + bill.quantity_milli, 0n), 0n);
      return { ...receipt, received_milli: received.toString(), billed_milli: billed.toString(), pending_milli: (received - billed).toString(),
        lines: receipt.lines.map((line) => ({ ...line, quantity_milli: line.quantity_milli.toString(), unit_cost_minor: line.unit_cost_minor.toString(),
          billed_milli: line.bill_lines.reduce((inner, bill) => inner + bill.quantity_milli, 0n).toString(),
          bill_lines: undefined })) };
    }),
  };
}

export async function listSupplierBills(tx: Prisma.TransactionClient, input: { organizationId: string; branchIds?: readonly string[] }) {
  const book = await activeBook(tx, input.organizationId);
  const bills = await tx.accountingSupplierBill.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    ...(input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) }, include: {
      supplier: { select: { id: true, code: true, name: true } }, receipt: { select: { id: true, receipt_number: true, received_on: true } },
      payments: { select: { id: true, amount_minor: true, payment_method: true, paid_on: true } },
      stock_movements: { where: { movement_kind: 'return' }, select: { id: true, supplier_credit_minor: true } },
    }, orderBy: [{ due_day: 'asc' }, { created_at: 'desc' }], take: 500 });
  return bills.map((bill) => {
    const paid = bill.payments.reduce((sum, payment) => sum + payment.amount_minor, 0n);
    const credited = bill.stock_movements.reduce((sum, movement) => sum + movement.supplier_credit_minor, 0n);
    return { ...bill, net_minor: bill.net_minor.toString(), tax_minor: bill.tax_minor.toString(), total_minor: bill.total_minor.toString(),
      paid_minor: paid.toString(), credited_minor: credited.toString(), outstanding_minor: (bill.total_minor - paid - credited).toString(),
      payments: bill.payments.map((payment) => ({ ...payment, amount_minor: payment.amount_minor.toString() })),
      stock_movements: bill.stock_movements.map((movement) => ({ ...movement, supplier_credit_minor: movement.supplier_credit_minor.toString() })) };
  });
}
