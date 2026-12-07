import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import { allocateMinorAmount } from './costing';

type Dimension = 'branch'|'department'|'service'|'doctor';
type AllocationInput = { source_line_id: string; reason: string; lines: Array<{ dimension: Dimension; dimension_id: string; weight: string }> };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const serialize = <T extends { source_amount_minor: bigint; lines: Array<{ weight: bigint; amount_minor: bigint }> }>(row: T) => ({
  ...row, source_amount_minor: row.source_amount_minor.toString(),
  lines: row.lines.map((line) => ({ ...line, weight: line.weight.toString(), amount_minor: line.amount_minor.toString() })),
});

async function dimensionLabel(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; branchIds?: readonly string[];
  sourceBranchId: string; dimension: Dimension; id: string }) {
  if (input.dimension === 'branch') {
    const row = await tx.branch.findFirst({ where: { id: input.id, organization_id: input.organizationId }, select: { id: true, name: true } });
    if (!row || (input.branchIds && !input.branchIds.includes(row.id))) throw notFound('accounting.cost_allocation_dimension_not_found');
    return { id: row.id, en: row.name, ar: row.name };
  }
  if (input.dimension === 'department') {
    const row = await tx.serviceCategory.findFirst({ where: { id: input.id, organization_id: input.organizationId }, select: { id: true, name: true, name_ar: true } });
    if (!row) throw notFound('accounting.cost_allocation_dimension_not_found');
    return { id: row.id, en: row.name, ar: row.name_ar || row.name };
  }
  if (input.dimension === 'service') {
    const row = await tx.service.findFirst({ where: { id: input.id, organization_id: input.organizationId }, select: { id: true, branch_id: true, name: true, name_ar: true } });
    if (!row || (input.branchIds && !input.branchIds.includes(row.branch_id))) throw notFound('accounting.cost_allocation_dimension_not_found');
    return { id: row.id, en: row.name, ar: row.name_ar || row.name };
  }
  const row = await tx.user.findFirst({ where: { id: input.id, organization_id: input.organizationId }, select: { id: true, branch_id: true,
    first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } });
  if (!row) throw notFound('accounting.cost_allocation_dimension_not_found');
  if ((input.branchIds && !input.branchIds.includes(input.sourceBranchId)) || row.branch_id !== input.sourceBranchId)
    throw notFound('accounting.cost_allocation_dimension_not_found');
  return { id: row.id, en: `${row.first_name} ${row.last_name}`.trim(), ar: `${row.first_name_ar || row.first_name} ${row.last_name_ar || row.last_name}`.trim() };
}

export async function prepareCostAllocation(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; branchIds?: readonly string[];
  idempotencyKey: string; body: AllocationInput }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  const normalized = { source_line_id: input.body.source_line_id, reason: input.body.reason.trim(), lines: input.body.lines.map((line) => ({
    dimension: line.dimension, dimension_id: line.dimension_id, weight: BigInt(line.weight).toString(),
  })).sort((a,b) => a.dimension.localeCompare(b.dimension) || a.dimension_id.localeCompare(b.dimension_id)) };
  const requestHash = hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78103, hashtext(${`${input.organizationId}:cost-allocation:${input.idempotencyKey}`}))) SELECT true AS locked`;
  const prior = await tx.accountingCostAllocation.findFirst({ where: { organization_id: input.organizationId, book_id: book.id, idempotency_key: input.idempotencyKey },
    include: { lines: { orderBy: { line_number: 'asc' } } } });
  if (prior) { if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict'); return { ...serialize(prior), replayed: true }; }
  const source = await tx.accountingJournalLine.findFirst({ where: { id: normalized.source_line_id, organization_id: input.organizationId, book_id: book.id },
    include: { journal: { include: { period: true } }, account: true } });
  if (!source) throw notFound('accounting.cost_allocation_source_not_found');
  if (await tx.accountingCostAllocation.findFirst({ where: { organization_id: input.organizationId, book_id: book.id, source_line_id: source.id }, select: { id: true } }))
    throw conflict('accounting.cost_allocation_source_already_allocated');
  if (input.branchIds && !input.branchIds.includes(source.branch_id)) throw notFound('accounting.cost_allocation_source_not_found');
  const sourceAmount = source.debit_minor - source.credit_minor;
  if (source.account.type !== 'expense' || sourceAmount <= 0n) throw conflict('accounting.cost_allocation_expense_source_required');
  if (source.journal.period.status === 'published') throw conflict('accounting.period_published');
  if (!normalized.reason || normalized.lines.length < 2 || normalized.lines.length > 100 || normalized.lines.some((line) => BigInt(line.weight) <= 0n)
    || new Set(normalized.lines.map((line) => line.dimension)).size !== 1
    || new Set(normalized.lines.map((line) => `${line.dimension}:${line.dimension_id}`)).size !== normalized.lines.length) throw conflict('errors.validation_error');
  const ids = new Set<string>();
  const targets = [] as Array<{ dimension: Dimension; dimension_id: string; dimension_name_en: string; dimension_name_ar: string; weight: bigint }>;
  for (const line of normalized.lines) {
    const key = `${line.dimension}:${line.dimension_id}`; if (ids.has(key)) throw conflict('errors.validation_error'); ids.add(key);
    const label = await dimensionLabel(tx, { organizationId: input.organizationId, bookId: book.id, branchIds: input.branchIds,
      sourceBranchId: source.branch_id, dimension: line.dimension, id: line.dimension_id });
    targets.push({ dimension: line.dimension, dimension_id: label.id, dimension_name_en: label.en, dimension_name_ar: label.ar, weight: BigInt(line.weight) });
  }
  const amounts = allocateMinorAmount(sourceAmount, targets.map((line) => ({ id: `${line.dimension}:${line.dimension_id}`, weight: line.weight })));
  const amountById = new Map(amounts.map((part) => [part.id, part.amount_minor]));
  const created = await tx.accountingCostAllocation.create({ data: { id: randomUUID(), organization_id: input.organizationId, book_id: book.id,
    source_line_id: source.id, source_effective_day: source.journal.effective_day, period_start: source.journal.period.start_day,
    source_branch_id: source.branch_id, source_account_id: source.account_id, source_amount_minor: sourceAmount, reason: normalized.reason,
    prepared_by: input.actorId, idempotency_key: input.idempotencyKey, request_hash: requestHash,
    lines: { create: targets.map((line,index) => ({ line_number: index+1, dimension: line.dimension, dimension_id: line.dimension_id,
      dimension_name_en: line.dimension_name_en, dimension_name_ar: line.dimension_name_ar, weight: line.weight,
      amount_minor: amountById.get(`${line.dimension}:${line.dimension_id}`)! })) } }, include: { lines: { orderBy: { line_number: 'asc' } } } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_cost_allocation', entity_id: created.id,
    description: `prepare management cost allocation: ${normalized.reason}`, changes: { source_line_id: { before: null, after: source.id },
      amount_minor: { before: null, after: sourceAmount.toString() }, status: { before: null, after: 'draft' } } });
  return { ...serialize(created), replayed: false };
}

export async function approveCostAllocation(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; branchIds?: readonly string[]; id: string }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  await tx.$queryRaw`SELECT id FROM accounting_cost_allocations WHERE id=${input.id}::uuid AND organization_id=${input.organizationId}::uuid
    AND book_id=${book.id}::uuid FOR UPDATE`;
  const allocation = await tx.accountingCostAllocation.findFirst({ where: { id: input.id, organization_id: input.organizationId, book_id: book.id },
    include: { lines: { orderBy: { line_number: 'asc' } } } });
  if (!allocation || (input.branchIds && !input.branchIds.includes(allocation.source_branch_id))) throw notFound('accounting.cost_allocation_not_found');
  if (allocation.status !== 'draft') return { id: allocation.id, status: allocation.status, replayed: true };
  if (allocation.prepared_by === input.actorId) throw conflict('accounting.independent_approval_required');
  const updated = await tx.accountingCostAllocation.update({ where: { organization_id_book_id_id: { organization_id: input.organizationId, book_id: book.id, id: allocation.id } },
    data: { status: 'approved', approved_by: input.actorId, approved_at: new Date() } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'update', entity_type: 'accounting_cost_allocation', entity_id: allocation.id,
    description: 'approve management cost allocation', changes: { status: { before: 'draft', after: 'approved' },
      approved_by: { before: null, after: input.actorId } } });
  return { id: updated.id, status: updated.status, approved_by: updated.approved_by, replayed: false };
}

export async function listCostAllocations(tx: Prisma.TransactionClient, input: { organizationId: string; branchIds?: readonly string[] }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  const rows = await tx.accountingCostAllocation.findMany({
    where: { organization_id: input.organizationId, book_id: book.id,
      ...(input.branchIds ? { source_branch_id: { in: [...input.branchIds] } } : {}) },
    include: {
      lines: { orderBy: { line_number: 'asc' } },
      source_line: {
        include: {
          account: { select: { code: true, name_en: true, name_ar: true } },
          journal: { include: { event: { select: { id: true, source_kind: true, source_id: true, event_kind: true } } } },
        },
      },
    },
    orderBy: [{ source_effective_day: 'desc' }, { created_at: 'desc' }], take: 500,
  });
  return rows.map((row) => ({ ...serialize(row), source_line: { id: row.source_line_id, effective_day: row.source_effective_day.toISOString().slice(0,10),
    branch_id: row.source_branch_id, account: row.source_line.account, journal_id: row.source_line.journal_id, source: row.source_line.journal.event } }));
}
