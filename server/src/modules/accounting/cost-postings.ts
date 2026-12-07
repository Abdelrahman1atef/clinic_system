import type { Prisma } from '@prisma/client';
import { AppError } from '../../shared/errors';
import { findMappedAccount } from './accounting-mappings';
import { postAccountingSource, type PostingLine } from './accounting.service';
import { markSourcePosted } from './accounting.repository';

interface ReceiptPayload {
  branch_id: string;
  lines: Array<{ value_minor: string }>;
}

/** Posts the provisional cost of a physical supplier receipt to inventory and goods received not invoiced. */
export async function postSupplierReceipt(tx: Prisma.TransactionClient, input: {
  organizationId: string;
  bookId: string;
  eventId: string;
  actorId: string | null;
}) {
  const event = await tx.accountingSourceEvent.findFirst({ where: {
    id: input.eventId, organization_id: input.organizationId, book_id: input.bookId,
    source_kind: 'supplier_receipt', event_kind: 'received',
  } });
  if (!event) throw new AppError(404, 'accounting.source_missing');
  const payload = event.payload as unknown as ReceiptPayload;
  if (!payload.branch_id || !Array.isArray(payload.lines) || payload.lines.length === 0) throw new AppError(422, 'accounting.invalid_source');
  const total = payload.lines.reduce((sum, line) => {
    if (!/^\d+$/.test(line.value_minor)) throw new AppError(422, 'accounting.invalid_source');
    return sum + BigInt(line.value_minor);
  }, 0n);
  if (total < 0n) throw new AppError(422, 'accounting.invalid_source');
  if (total === 0n) {
    await markSourcePosted(tx, input.organizationId, input.bookId, event.id);
    return { journalId: null, replayed: false, zeroValue: true };
  }
  const [inventory, received] = await Promise.all([
    findMappedAccount(tx, input.organizationId, input.bookId, 'inventory'),
    findMappedAccount(tx, input.organizationId, input.bookId, 'goods_received'),
  ]);
  if (!inventory || !received) throw new AppError(422, 'accounting.mapping_missing');
  const lines: PostingLine[] = [
    { accountId: inventory.id, branchId: payload.branch_id, debitMinor: total, creditMinor: 0n },
    { accountId: received.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: total },
  ];
  return postAccountingSource(tx, {
    organizationId: input.organizationId,
    bookId: input.bookId,
    eventId: event.id,
    payloadHash: event.payload_hash,
    postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`,
    actorId: input.actorId,
    lines,
  });
}

interface SupplierBillPayload {
  branch_id: string;
  total_minor: string;
  net_minor: string;
  tax_minor: string;
  lines: Array<{ provisional_minor: string; variance_minor: string; inventory_variance_minor?: string; consumed_variance_minor?: string }>;
}

export async function postSupplierBill(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await tx.accountingSourceEvent.findFirst({ where: { id: input.eventId, organization_id: input.organizationId,
    book_id: input.bookId, source_kind: 'supplier_bill', event_kind: 'issued' } });
  if (!event) throw new AppError(404, 'accounting.source_missing');
  const payload = event.payload as unknown as SupplierBillPayload;
  if (!payload.branch_id || !Array.isArray(payload.lines) || !payload.lines.length) throw new AppError(422, 'accounting.invalid_source');
  const read = (value: string) => { if (!/^-?\d+$/.test(value)) throw new AppError(422, 'accounting.invalid_source'); return BigInt(value); };
  const total = read(payload.total_minor);
  const tax = read(payload.tax_minor);
  const provisional = payload.lines.reduce((sum, line) => sum + read(line.provisional_minor), 0n);
  const variance = payload.lines.reduce((sum, line) => sum + read(line.variance_minor), 0n);
  const inventoryVariance = payload.lines.reduce((sum, line) => sum + read(line.inventory_variance_minor ?? line.variance_minor), 0n);
  const consumedVariance = payload.lines.reduce((sum, line) => sum + read(line.consumed_variance_minor ?? '0'), 0n);
  if (inventoryVariance + consumedVariance !== variance || total <= 0n || tax < 0n || provisional + variance + tax !== total) {
    throw new AppError(422, 'accounting.invalid_source');
  }
  const [received, payable, inventory, recoverableTax, operatingExpense] = await Promise.all([
    findMappedAccount(tx, input.organizationId, input.bookId, 'goods_received'),
    findMappedAccount(tx, input.organizationId, input.bookId, 'supplier_payable'),
    inventoryVariance === 0n ? null : findMappedAccount(tx, input.organizationId, input.bookId, 'inventory'),
    tax === 0n ? null : findMappedAccount(tx, input.organizationId, input.bookId, 'recoverable_tax'),
    consumedVariance === 0n ? null : findMappedAccount(tx, input.organizationId, input.bookId, 'operating_expense'),
  ]);
  if (!received || !payable || (inventoryVariance !== 0n && !inventory) || (tax !== 0n && !recoverableTax)
    || (consumedVariance !== 0n && !operatingExpense)) {
    throw new AppError(422, 'accounting.mapping_missing');
  }
  const lines: PostingLine[] = [
    { accountId: received.id, branchId: payload.branch_id, debitMinor: provisional, creditMinor: 0n },
    ...(inventoryVariance > 0n ? [{ accountId: inventory!.id, branchId: payload.branch_id, debitMinor: inventoryVariance, creditMinor: 0n }] : []),
    ...(inventoryVariance < 0n ? [{ accountId: inventory!.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: -inventoryVariance }] : []),
    ...(consumedVariance > 0n ? [{ accountId: operatingExpense!.id, branchId: payload.branch_id, debitMinor: consumedVariance, creditMinor: 0n }] : []),
    ...(consumedVariance < 0n ? [{ accountId: operatingExpense!.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: -consumedVariance }] : []),
    ...(tax > 0n ? [{ accountId: recoverableTax!.id, branchId: payload.branch_id, debitMinor: tax, creditMinor: 0n }] : []),
    { accountId: payable.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: total },
  ].filter((line) => line.debitMinor !== 0n || line.creditMinor !== 0n);
  return postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
    payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId, lines });
}

interface SupplierPaymentPayload { branch_id: string; amount_minor: string; cash_account: 'bank' | 'cash_drawer' }

interface StockMovementPayload { branch_id: string; destination_branch_id: string | null; supplier_bill_id: string | null;
  supplier_credit_minor: string; supplier_tax_minor: string; movement_kind: 'consumption' | 'transfer' | 'return' | 'write_down' | 'loss'; total_minor: string;
  lines: Array<{ item_id: string; quantity_milli: string; value_minor: string }> }

/** Recognize stock consumption or loss exactly once, using the method-specific cost captured with the movement. */
export async function postStockMovement(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await tx.accountingSourceEvent.findFirst({ where: { id: input.eventId, organization_id: input.organizationId,
    book_id: input.bookId, source_kind: 'stock_movement', event_kind: 'movement' } });
  if (!event) throw new AppError(404, 'accounting.source_missing');
  const payload = event.payload as unknown as StockMovementPayload;
  const read = (value: string) => { if (!/^\d+$/.test(value)) throw new AppError(422, 'accounting.invalid_source'); return BigInt(value); };
  if (!payload.branch_id || !['consumption', 'transfer', 'return', 'write_down', 'loss'].includes(payload.movement_kind)
    || (payload.movement_kind === 'transfer' && (!payload.destination_branch_id || payload.destination_branch_id === payload.branch_id))
    || (payload.movement_kind === 'return' && !payload.supplier_bill_id)
    || !Array.isArray(payload.lines) || !payload.lines.length) {
    throw new AppError(422, 'accounting.invalid_source');
  }
  const total = payload.lines.reduce((sum, line) => {
    if (!line.item_id || read(line.quantity_milli) <= 0n) throw new AppError(422, 'accounting.invalid_source');
    return sum + read(line.value_minor);
  }, 0n);
  if (total !== read(payload.total_minor)) throw new AppError(422, 'accounting.invalid_source');
  if (total === 0n && payload.movement_kind !== 'return') {
    await markSourcePosted(tx, input.organizationId, input.bookId, event.id);
    return { journalId: null, replayed: false, zeroValue: true };
  }
  const expenseMapping = payload.movement_kind === 'consumption' ? 'operating_expense' : 'stock_loss';
  if (payload.movement_kind === 'return') {
    const supplierCredit = read(payload.supplier_credit_minor);
    const taxCredit = read(payload.supplier_tax_minor);
    if (supplierCredit <= 0n || taxCredit > supplierCredit) throw new AppError(422, 'accounting.invalid_source');
    const netCredit = supplierCredit - taxCredit;
    const purchaseVariance = netCredit - total;
    const [inventory, payable, tax, expense] = await Promise.all([
      findMappedAccount(tx, input.organizationId, input.bookId, 'inventory'),
      findMappedAccount(tx, input.organizationId, input.bookId, 'supplier_payable'),
      taxCredit === 0n ? null : findMappedAccount(tx, input.organizationId, input.bookId, 'recoverable_tax'),
      purchaseVariance === 0n ? null : findMappedAccount(tx, input.organizationId, input.bookId, 'operating_expense'),
    ]);
    if (!inventory || !payable || (taxCredit > 0n && !tax) || (purchaseVariance !== 0n && !expense)) {
      throw new AppError(422, 'accounting.mapping_missing');
    }
    const returnLines: PostingLine[] = [
      { accountId: payable.id, branchId: payload.branch_id, debitMinor: supplierCredit, creditMinor: 0n },
      ...(total > 0n ? [{ accountId: inventory.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: total }] : []),
      ...(taxCredit > 0n ? [{ accountId: tax!.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: taxCredit }] : []),
      ...(purchaseVariance > 0n ? [{ accountId: expense!.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: purchaseVariance }] : []),
      ...(purchaseVariance < 0n ? [{ accountId: expense!.id, branchId: payload.branch_id, debitMinor: -purchaseVariance, creditMinor: 0n }] : []),
    ];
    return postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
      payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId,
      lines: returnLines });
  }
  if (total === 0n) {
    await markSourcePosted(tx, input.organizationId, input.bookId, event.id);
    return { journalId: null, replayed: false, zeroValue: true };
  }
  const [inventory, expense] = await Promise.all([
    findMappedAccount(tx, input.organizationId, input.bookId, 'inventory'),
    payload.movement_kind === 'transfer' ? null : findMappedAccount(tx, input.organizationId, input.bookId, expenseMapping),
  ]);
  if (!inventory || (payload.movement_kind !== 'transfer' && !expense)) throw new AppError(422, 'accounting.mapping_missing');
  const lines: PostingLine[] = payload.movement_kind === 'transfer' ? [
    { accountId: inventory.id, branchId: payload.destination_branch_id!, debitMinor: total, creditMinor: 0n },
    { accountId: inventory.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: total },
  ] : [
    { accountId: expense!.id, branchId: payload.branch_id, debitMinor: total, creditMinor: 0n },
    { accountId: inventory.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: total },
  ];
  return postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
    payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId,
    lines });
}

export async function postSupplierPayment(tx: Prisma.TransactionClient, input: {
  organizationId: string; bookId: string; eventId: string; actorId: string | null;
}) {
  const event = await tx.accountingSourceEvent.findFirst({ where: { id: input.eventId, organization_id: input.organizationId,
    book_id: input.bookId, source_kind: 'supplier_payment', event_kind: 'disbursement' } });
  if (!event) throw new AppError(404, 'accounting.source_missing');
  const payload = event.payload as unknown as SupplierPaymentPayload;
  if (!payload.branch_id || !/^[1-9]\d*$/.test(payload.amount_minor) || !['bank', 'cash_drawer'].includes(payload.cash_account)) {
    throw new AppError(422, 'accounting.invalid_source');
  }
  const amount = BigInt(payload.amount_minor);
  const [payable, cash] = await Promise.all([
    findMappedAccount(tx, input.organizationId, input.bookId, 'supplier_payable'),
    findMappedAccount(tx, input.organizationId, input.bookId, payload.cash_account),
  ]);
  if (!payable || !cash) throw new AppError(422, 'accounting.mapping_missing');
  const lines: PostingLine[] = [
    { accountId: payable.id, branchId: payload.branch_id, debitMinor: amount, creditMinor: 0n },
    { accountId: cash.id, branchId: payload.branch_id, debitMinor: 0n, creditMinor: amount },
  ];
  return postAccountingSource(tx, { organizationId: input.organizationId, bookId: input.bookId, eventId: event.id,
    payloadHash: event.payload_hash, postingMonth: `${event.effective_day.toISOString().slice(0, 7)}-01`, actorId: input.actorId, lines });
}
