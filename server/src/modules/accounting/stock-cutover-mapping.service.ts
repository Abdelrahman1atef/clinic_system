import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';

/**
 * 079 WP-15 T122-01 (G70 FR-061, INV-09): the mapping table over the stock a book already holds, written as evidence **before** the cutover runs.
 *
 * The cutover that follows (T122-02, T122-04) must be able to say what it started from. This writes that: every existing row of the five kinds - items,
 * balances, receipts, layers, movements - is identified, mapped by that identity, and either carried forward or refused with the reason it could not be.
 * A refusal is a row in the same table with no target, so the refusal list is a query over the evidence and cannot drift from it.
 *
 * Nothing here moves stock, posts anything or opens a period. It reads the book and writes what it read.
 */

export const MAPPING_KINDS = ['items', 'balances', 'receipts', 'layers', 'movements'] as const;
export type MappingKind = (typeof MAPPING_KINDS)[number];

export type RefusalReason = 'missing_identity' | 'duplicate_identity' | 'missing_reference';

export interface MappingRefusal {
  kind: MappingKind;
  sourceId: string;
  identity: string;
  reason: RefusalReason;
  detail: string;
}

export interface MappingRunResult {
  runId: string;
  manifestFingerprint: string;
  counts: Record<MappingKind, number>;
  refusedCount: number;
  refused: MappingRefusal[];
}

export interface MappingRunInput {
  organizationId: string;
  actorId: string;
  /** The WP-05 T036-01 backup manifest fingerprint the run is taken against. Required: evidence with no recovery point is not evidence. */
  manifestFingerprint: string;
}

const isBlank = (value: string | null | undefined): boolean => !value || value.trim().length === 0;

/** One row of the evidence, before it is written. `target` is the row it maps to, or null when it could not be mapped. */
interface PlannedRow {
  kind: MappingKind;
  sourceId: string;
  identity: string;
  target: string | null;
  reason?: RefusalReason;
}

const plan = (row: PlannedRow): PlannedRow => row;

/**
 * A refusal's detail, rendered from the row that was written rather than stored beside it.
 *
 * A replay reads the same table the first call wrote, so the two can only agree if there is one renderer. A stored copy would be a second answer that drifts
 * from the row it describes, and an empty one is what a replay reported before this. Everything the sentence needs is already in the identity the row carries.
 */
const refusalDetail = (kind: MappingKind, reason: RefusalReason, identity: string): string => {
  switch (`${kind}:${reason}`) {
    case 'balances:missing_reference':
      return 'the item or the branch it is held in cannot be named';
    case 'receipts:duplicate_identity':
      return `more than one receipt carries the number ${identity.slice('receipt:'.length)}`;
    case 'layers:missing_reference':
      return 'the receipt line or the branch cannot be named';
    case 'movements:missing_identity':
      return 'the movement carries no idempotency key';
    default: {
      // Type-level only, not a guard over rows: a kind or reason added without a sentence here stops the build rather than reaching a caller.
      const unhandled: never = `${kind}:${reason}` as never;
      return unhandled;
    }
  }
};

export const generateStockMapping = async (tx: Prisma.TransactionClient, input: MappingRunInput): Promise<MappingRunResult> => {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId }, select: { id: true } });
  if (!book) throw notFound('accounting.book_not_activated');

  // One evidence run per book. The same fingerprint replays the run it already wrote; a different one means the book has moved since the evidence was
  // taken, and mapping it again would produce a second set of evidence for one book without anyone deciding which is true.
  const existing = await tx.accountingStockCutoverRun.findFirst({
    where: { organization_id: input.organizationId, book_id: book.id },
    select: { id: true, manifest_fingerprint: true, counts: true, refused_count: true },
  });
  if (existing) {
    if (existing.manifest_fingerprint !== input.manifestFingerprint) throw conflict('accounting.mapping_run_exists');
    const refused = await refusalsOf(tx, input.organizationId, book.id, existing.id);
    return {
      runId: existing.id,
      manifestFingerprint: existing.manifest_fingerprint,
      counts: existing.counts as Record<MappingKind, number>,
      refusedCount: existing.refused_count,
      refused,
    };
  }

  const [items, balances, receipts, layers, movements] = await Promise.all([
    tx.accountingStockItem.findMany({
      where: { organization_id: input.organizationId, book_id: book.id },
      select: { id: true, sku: true },
      orderBy: { sku: 'asc' },
    }),
    tx.accountingStockBalance.findMany({
      where: { organization_id: input.organizationId, book_id: book.id },
      select: { item_id: true, branch_id: true, item: { select: { sku: true } }, branch: { select: { code: true } } },
      orderBy: [{ item_id: 'asc' }, { branch_id: 'asc' }],
    }),
    tx.accountingStockReceipt.findMany({
      where: { organization_id: input.organizationId, book_id: book.id },
      select: { id: true, receipt_number: true },
      orderBy: { receipt_number: 'asc' },
    }),
    tx.accountingStockLayer.findMany({
      where: { organization_id: input.organizationId, book_id: book.id },
      select: {
        id: true,
        receipt_line_id: true,
        branch_id: true,
        receipt_line: { select: { line_number: true, receipt: { select: { receipt_number: true } } } },
        branch: { select: { code: true } },
      },
      orderBy: { created_at: 'asc' },
    }),
    tx.accountingStockMovement.findMany({
      where: { organization_id: input.organizationId, book_id: book.id },
      select: { id: true, idempotency_key: true },
      orderBy: { effective_day: 'asc' },
    }),
  ]);

  const rows: PlannedRow[] = [];

  // Items map by their SKU - the identity a clinic's own catalogue already uses, and unique inside a book. There is no missing-identity case here: the
  // database refuses a blank SKU (`accounting_stock_items_sku_check`), so a branch for it would be a guard no row can reach. The suite pins the constraint
  // instead, which is what keeps this simplification true.
  for (const item of items) {
    rows.push(plan({ kind: 'items', sourceId: item.id, identity: `item:${item.sku}`, target: item.id }));
  }

  // A balance maps by the item and the branch it is held in - the pair that makes it a balance rather than a total.
  for (const balance of balances) {
    const sku = balance.item?.sku ?? '';
    const code = balance.branch?.code ?? '';
    const identity = `balance:${sku}@${code}`;
    if (isBlank(sku) || isBlank(code)) {
      rows.push(plan({ kind: 'balances', sourceId: `${balance.item_id}:${balance.branch_id}`, identity, target: null, reason: 'missing_reference' }));
    } else {
      rows.push(plan({ kind: 'balances', sourceId: `${balance.item_id}:${balance.branch_id}`, identity, target: `${balance.item_id}:${balance.branch_id}` }));
    }
  }

  // A receipt maps by its number. Two receipts under one number are not an identity, so both are refused rather than one being chosen.
  const receiptNumberCounts = new Map<string, number>();
  for (const receipt of receipts) {
    const number = receipt.receipt_number?.trim() ?? '';
    if (!isBlank(number)) receiptNumberCounts.set(number, (receiptNumberCounts.get(number) ?? 0) + 1);
  }
  for (const receipt of receipts) {
    const number = receipt.receipt_number?.trim() ?? '';
    // A blank number cannot exist either (`accounting_stock_receipts_receipt_number_check`); the duplicate case is the one a real book can hold.
    if ((receiptNumberCounts.get(number) ?? 0) > 1) {
      rows.push(plan({ kind: 'receipts', sourceId: receipt.id, identity: `receipt:${number}`, target: null, reason: 'duplicate_identity' }));
    } else {
      rows.push(plan({ kind: 'receipts', sourceId: receipt.id, identity: `receipt:${number}`, target: receipt.id }));
    }
  }

  // A layer maps by the receipt line that produced it and the branch holding it - the pair its own unique key uses.
  for (const layer of layers) {
    const number = layer.receipt_line?.receipt?.receipt_number?.trim() ?? '';
    const line = layer.receipt_line?.line_number;
    const code = layer.branch?.code?.trim() ?? '';
    if (isBlank(number) || line === undefined || line === null || isBlank(code)) {
      rows.push(plan({ kind: 'layers', sourceId: layer.id, identity: '', target: null, reason: 'missing_reference' }));
    } else {
      rows.push(plan({ kind: 'layers', sourceId: layer.id, identity: `layer:${number}/${line}@${code}`, target: layer.id }));
    }
  }

  // A movement maps by the idempotency key it was written under, which is the identity the stock ledger itself uses for it. There is no duplicate case:
  // `accounting_stock_movements` is unique on (organization_id, book_id, idempotency_key) and this reads one book, so two movements in scope cannot share a
  // key. The blank key is the one refusal a real book can hold, and the suite pins both constraints rather than leaving a branch no row can reach.
  for (const movement of movements) {
    const key = movement.idempotency_key?.trim() ?? '';
    if (isBlank(key)) {
      rows.push(plan({ kind: 'movements', sourceId: movement.id, identity: '', target: null, reason: 'missing_identity' }));
    } else {
      rows.push(plan({ kind: 'movements', sourceId: movement.id, identity: `movement:${key}`, target: movement.id }));
    }
  }

  const counts = MAPPING_KINDS.reduce(
    (acc, kind) => ({ ...acc, [kind]: rows.filter((row) => row.kind === kind).length }),
    {} as Record<MappingKind, number>
  );
  const refusedRows = rows.filter((row) => row.target === null);

  const run = await tx.accountingStockCutoverRun.create({
    data: {
      organization_id: input.organizationId,
      book_id: book.id,
      manifest_fingerprint: input.manifestFingerprint,
      generated_by: input.actorId,
      counts,
      refused_count: refusedRows.length,
    },
    select: { id: true },
  });

  if (rows.length > 0) {
    await tx.accountingStockCutoverMapping.createMany({
      data: rows.map((row) => ({
        organization_id: input.organizationId,
        book_id: book.id,
        run_id: run.id,
        source_kind: row.kind,
        source_ref: row.sourceId.slice(0, 120),
        identity_key: row.identity.slice(0, 200),
        target_ref: row.target ? row.target.slice(0, 120) : null,
        refusal_reason: row.reason ?? null,
      })),
    });
  }

  return {
    runId: run.id,
    manifestFingerprint: input.manifestFingerprint,
    counts,
    refusedCount: refusedRows.length,
    // Read back rather than mapped from the rows above, so a fresh run and a replay of it answer from the same place - the table - and cannot disagree.
    refused: await refusalsOf(tx, input.organizationId, book.id, run.id),
  };
};

/**
 * The refusals the run wrote, in the order the run planned them: by kind in `MAPPING_KINDS` order, then by identity, then by the row itself.
 *
 * The order is decided here rather than by the database. A replay has to report the same list the run reported, and the two duplicate receipts share an
 * identity, so the row id is the tiebreak that keeps their order stable rather than whichever order the planner returned.
 */
const refusalsOf = async (tx: Prisma.TransactionClient, organizationId: string, bookId: string, runId: string): Promise<MappingRefusal[]> => {
  const rows = await tx.accountingStockCutoverMapping.findMany({
    where: { organization_id: organizationId, book_id: bookId, run_id: runId, refusal_reason: { not: null } },
    select: { source_kind: true, source_ref: true, identity_key: true, refusal_reason: true },
  });
  const kindOrder = (kind: string) => MAPPING_KINDS.indexOf(kind as MappingKind);
  return rows
    .sort((left, right) => kindOrder(left.source_kind) - kindOrder(right.source_kind)
      || left.identity_key.localeCompare(right.identity_key)
      || left.source_ref.localeCompare(right.source_ref))
    .map((row) => ({
      kind: row.source_kind as MappingKind,
      sourceId: row.source_ref,
      identity: row.identity_key,
      reason: row.refusal_reason as RefusalReason,
      detail: refusalDetail(row.source_kind as MappingKind, row.refusal_reason as RefusalReason, row.identity_key),
    }));
};

