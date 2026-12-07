import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import { captureAccountingSource } from './accounting.service';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
type ManualLine = { account_id: string; debit_minor: string; credit_minor: string };
const serializeEntry = <T extends { lines: Array<{ debit_minor: bigint; credit_minor: bigint }> }>(entry: T) => ({
  ...entry, lines: entry.lines.map((line) => ({ ...line, debit_minor: line.debit_minor.toString(), credit_minor: line.credit_minor.toString() })),
});

export async function prepareManualEntry(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; branchIds?: readonly string[];
  idempotencyKey: string; processorFee?: boolean; body: { branch_id: string; effective_day: string; description: string; reason: string; lines: ManualLine[] } }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  const branch = await tx.branch.findFirst({ where: { id: input.body.branch_id, organization_id: input.organizationId }, select: { id: true } });
  if (!branch || (input.branchIds && !input.branchIds.includes(branch.id))) throw notFound('errors.branch_not_found');
  const normalized = { ...input.body, description: input.body.description.trim(), reason: input.body.reason.trim(),
    lines: input.body.lines.map((line) => ({ ...line, debit_minor: BigInt(line.debit_minor).toString(), credit_minor: BigInt(line.credit_minor).toString() })) };
  const requestHash = input.processorFee ? hash({ entry_kind: 'processor_fee', ...normalized }) : hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78103, hashtext(${`${input.organizationId}:manual:${input.idempotencyKey}`}))) SELECT true AS locked FROM held`;
  const prior = await tx.accountingManualEntry.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    idempotency_key: input.idempotencyKey }, include: { lines: { orderBy: { line_number: 'asc' } } } });
  if (prior) {
    if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { ...serializeEntry(prior), replayed: true };
  }
  const parsed = normalized.lines.map((line) => ({ debit: BigInt(line.debit_minor), credit: BigInt(line.credit_minor) }));
  if (parsed.length < 2 || parsed.some((line) => line.debit < 0n || line.credit < 0n || (line.debit > 0n) === (line.credit > 0n))
    || parsed.reduce((sum, line) => sum + line.debit, 0n) !== parsed.reduce((sum, line) => sum + line.credit, 0n)) throw conflict('accounting.journal_unbalanced');
  const accountIds = [...new Set(normalized.lines.map((line) => line.account_id))];
  const accounts = await tx.accountingAccount.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    id: { in: accountIds }, allows_posting: true, retired_at: null }, select: { id: true, is_control: true, source_mapping: true } });
  const feeLinesValid = input.processorFee && normalized.lines.length === 2 && accountIds.length === 2
    && accounts.some((account) => account.id === normalized.lines.find((line) => BigInt(line.debit_minor) > 0n)?.account_id
      && account.source_mapping === 'processing_fee_expense')
    && accounts.some((account) => account.id === normalized.lines.find((line) => BigInt(line.credit_minor) > 0n)?.account_id
      && account.source_mapping === 'processor_clearing')
    && normalized.lines.every((line) => BigInt(line.debit_minor) === 0n || BigInt(line.credit_minor) === 0n);
  const accountsValid = input.processorFee
    ? feeLinesValid && accounts.length === accountIds.length
    : accounts.length === accountIds.length && accounts.every((account) => !account.is_control && account.source_mapping === null);
  if (!accountsValid) throw conflict('accounting.manual_detail_accounts_required');
  const entry = await tx.accountingManualEntry.create({ data: { id: randomUUID(), organization_id: input.organizationId, book_id: book.id,
    branch_id: branch.id, effective_day: day(normalized.effective_day), description: normalized.description, reason: normalized.reason,
    entry_kind: input.processorFee ? 'processor_fee' : 'manual',
    prepared_by: input.actorId, idempotency_key: input.idempotencyKey, request_hash: requestHash,
    lines: { create: normalized.lines.map((line, index) => ({ line_number: index + 1, debit_minor: BigInt(line.debit_minor),
      credit_minor: BigInt(line.credit_minor), account: { connect: { organization_id_book_id_id: { organization_id: input.organizationId,
        book_id: book.id, id: line.account_id } } } })) } },
    include: { lines: { orderBy: { line_number: 'asc' } } } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_manual_entry',
    entity_id: entry.id, description: `prepare manual accounting entry ${entry.description}`, changes: { status: { before: null, after: 'draft' } } });
  return { ...serializeEntry(entry), replayed: false };
}

export async function prepareProcessorFee(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; branchIds?: readonly string[];
  idempotencyKey: string; body: { branch_id: string; effective_day: string; processor_account_id: string; fee_account_id: string; amount_minor: string; reference: string; reason: string } }) {
  return prepareManualEntry(tx, { ...input, processorFee: true, body: {
    branch_id: input.body.branch_id, effective_day: input.body.effective_day,
    description: `Processor fee ${input.body.reference}`, reason: input.body.reason,
    lines: [
      { account_id: input.body.fee_account_id, debit_minor: input.body.amount_minor, credit_minor: '0' },
      { account_id: input.body.processor_account_id, debit_minor: '0', credit_minor: input.body.amount_minor },
    ],
  } });
}

export async function approveManualEntry(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; branchIds?: readonly string[]; entryId: string }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  await tx.$queryRaw`SELECT id FROM accounting_manual_entries WHERE id = ${input.entryId}::uuid
    AND organization_id = ${input.organizationId}::uuid AND book_id = ${book.id}::uuid FOR UPDATE`;
  const entry = await tx.accountingManualEntry.findFirst({ where: { id: input.entryId, organization_id: input.organizationId, book_id: book.id },
    include: { lines: { orderBy: { line_number: 'asc' } } } });
  if (!entry || (input.branchIds && !input.branchIds.includes(entry.branch_id))) throw notFound('accounting.manual_entry_not_found');
  if (entry.status !== 'draft') throw conflict('accounting.manual_entry_already_approved');
  if (entry.prepared_by === input.actorId) throw conflict('accounting.independent_approval_required');
  const payload = { branch_id: entry.branch_id, lines: entry.lines.map((line) => ({ account_id: line.account_id,
    debit_minor: line.debit_minor.toString(), credit_minor: line.credit_minor.toString() })) };
  const event = await captureAccountingSource(tx, { organization_id: input.organizationId, book_id: book.id, source_kind: 'manual_entry',
    source_id: entry.id, event_kind: 'approved', source_version: 1, predecessor_id: null, effective_day: entry.effective_day,
    payload, payload_hash: hash(payload), attempt_count: 0, next_attempt_at: new Date() });
  await tx.accountingManualEntry.update({ where: { organization_id_book_id_id: { organization_id: input.organizationId, book_id: book.id, id: entry.id } },
    data: { status: 'approved', approved_by: input.actorId, approved_at: new Date(), event_id: event.id } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'update', entity_type: 'accounting_manual_entry',
    entity_id: entry.id, description: `approve manual accounting entry ${entry.description}`, changes: { status: { before: 'draft', after: 'approved' }, event_id: { before: null, after: event.id } } });
  return { id: entry.id, event_id: event.id, status: 'approved' as const, posting_status: event.status };
}

export async function listManualEntries(tx: Prisma.TransactionClient, input: { organizationId: string; branchIds?: readonly string[] }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  const entries = await tx.accountingManualEntry.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    ...(input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) }, include: { lines: { orderBy: { line_number: 'asc' } } },
    orderBy: { created_at: 'desc' }, take: 200 });
  return entries.map(serializeEntry);
}
