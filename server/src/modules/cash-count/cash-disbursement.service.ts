import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { dateInZone } from '../../shared/time';
import { lockCustody } from '../../shared/custody-lock';
import { toUnits } from '../../shared/currency-context';
import { captureAccountingSource } from '../accounting/accounting.service';
import { recordWithin } from '../audit/audit.service';
import * as repo from './cash-count.repository';
import { expectedOf } from './cash-count.rules';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const decimalOfMinor = (value: bigint, digits: number) => {
  const scale = 10n ** BigInt(digits);
  return digits ? `${value / scale}.${(value % scale).toString().padStart(digits, '0')}` : value.toString();
};
const ACCOUNT_MAPPINGS = ['operating_expense', 'payroll_expense', 'supplier_payable', 'payroll_payable'] as const;

export interface DisbursementActor { id: string; organization_id: string }
export interface DisbursementInput {
  branch_id: string; cashier_id: string; account_id: string; amount_minor: string; reason: string;
}

async function activeBook(tx: Prisma.TransactionClient, organizationId: string) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  return book;
}

const present = (row: { id: string; branch_id: string; cashier_id: string; account_id: string; amount_minor: bigint;
  reason: string; status: string; requested_by: string; approved_by: string | null; accounting_event_id: string | null;
  requested_at: Date; approved_at: Date | null }) => ({ ...row, amount_minor: row.amount_minor.toString() });

export async function prepareCashDisbursement(tx: Prisma.TransactionClient, input: {
  organizationId: string; actorId: string; branchIds?: readonly string[]; idempotencyKey: string; body: DisbursementInput;
}) {
  const book = await activeBook(tx, input.organizationId);
  const amountMinor = BigInt(input.body.amount_minor);
  const branch = await tx.branch.findFirst({ where: { id: input.body.branch_id, organization_id: input.organizationId }, select: { id: true } });
  if (!branch || (input.branchIds && !input.branchIds.includes(branch.id))) throw notFound('errors.branch_not_found');
  const cashier = await tx.user.findFirst({ where: { id: input.body.cashier_id, organization_id: input.organizationId }, select: { id: true } });
  if (!cashier) throw notFound('errors.not_found');
  const account = await tx.accountingAccount.findFirst({ where: { id: input.body.account_id, organization_id: input.organizationId,
    book_id: book.id, allows_posting: true, retired_at: null } });
  if (!account || !ACCOUNT_MAPPINGS.includes(account.source_mapping as (typeof ACCOUNT_MAPPINGS)[number])
    || (account.type !== 'expense' && account.type !== 'liability')) throw conflict('accounting.cash_disbursement_account_invalid');

  const normalized = { branch_id: branch.id, cashier_id: cashier.id, account_id: account.id,
    amount_minor: amountMinor.toString(), reason: input.body.reason.trim(), idempotency_key: input.idempotencyKey };
  const requestHash = hash(normalized);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78111, hashtext(${`${input.organizationId}:cash-disbursement:${input.idempotencyKey}`}))) SELECT true AS locked`;
  const prior = await tx.cashDisbursement.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    idempotency_key: input.idempotencyKey } });
  if (prior) {
    if (prior.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { ...present(prior), replayed: true };
  }
  const row = await tx.cashDisbursement.create({ data: { id: randomUUID(), organization_id: input.organizationId, book_id: book.id,
    branch_id: branch.id, cashier_id: cashier.id, account_id: account.id, amount_minor: amountMinor, reason: normalized.reason,
    status: 'draft', requested_by: input.actorId, idempotency_key: input.idempotencyKey, request_hash: requestHash } });
  return { ...present(row), replayed: false };
}

export async function approveCashDisbursement(tx: Prisma.TransactionClient, input: {
  organizationId: string; actorId: string; branchIds?: readonly string[]; id: string;
}) {
  const book = await activeBook(tx, input.organizationId);
  await tx.$queryRaw`SELECT id FROM cash_disbursements WHERE id = ${input.id}::uuid AND organization_id = ${input.organizationId}::uuid
    AND book_id = ${book.id}::uuid FOR UPDATE`;
  const row = await tx.cashDisbursement.findFirst({ where: { id: input.id, organization_id: input.organizationId, book_id: book.id } });
  if (!row || (input.branchIds && !input.branchIds.includes(row.branch_id))) throw notFound('accounting.cash_disbursement_not_found');
  if (row.status === 'approved') return { ...present(row), replayed: true };
  if (row.requested_by === input.actorId) throw conflict('accounting.independent_approval_required');

  const recordedAt = await lockCustody(tx, input.organizationId, row.cashier_id, row.branch_id);
  const previous = await repo.findLatestLive(input.organizationId, row.cashier_id, row.branch_id, tx);
  if (!previous) throw conflict('cash_count.baseline_required');
  const figures = await repo.sumByMethod(input.organizationId, row.cashier_id, row.branch_id, previous.counted_at, recordedAt, tx);
  let received = 0; let refunded = 0;
  for (const item of figures) {
    if (item.method !== 'cash') continue;
    if (item.kind === 'payment') received += toUnits(item.total);
    else refunded += toUnits(item.total);
  }
  const custody = toUnits(await repo.sumCustodyOutflow({ organization_id: input.organizationId, cashier_id: row.cashier_id,
    branch_id: row.branch_id, from: previous.counted_at, to: recordedAt, excludeCountId: previous.id }, tx));
  const available = expectedOf(toUnits(previous.float_amount.toString()), received, refunded, custody);
  if (BigInt(available) < row.amount_minor) throw conflict('cash_count.disbursement_exceeds_custody');

  const effectiveDay = new Date(`${dateInZone(recordedAt, book.timezone)}T00:00:00.000Z`);
  const cashAccount = await tx.accountingAccount.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    source_mapping: 'cash_drawer', allows_posting: true, retired_at: null } });
  if (!cashAccount) throw conflict('accounting.mapping_missing');
  const payload = { branch_id: row.branch_id, lines: [
    { account_id: row.account_id, debit_minor: row.amount_minor.toString(), credit_minor: '0' },
    { account_id: cashAccount.id, debit_minor: '0', credit_minor: row.amount_minor.toString() },
  ] };
  const event = await captureAccountingSource(tx, { organization_id: input.organizationId, book_id: book.id,
    source_kind: 'cash_disbursement', source_id: row.id, event_kind: 'disbursement', source_version: 1,
    predecessor_id: null, effective_day: effectiveDay, payload, payload_hash: row.request_hash, attempt_count: 0,
    next_attempt_at: recordedAt });
  if (event.status !== 'pending') throw conflict('accounting.period_not_open');
  const approved = await tx.cashDisbursement.update({ where: { organization_id_id: {
    organization_id: input.organizationId, id: row.id } }, data: { status: 'approved', approved_by: input.actorId,
      approved_at: recordedAt, accounting_event_id: event.id } });
  await repo.createCustodyMovement(tx, { organization_id: input.organizationId, branch_id: row.branch_id, cashier_id: row.cashier_id,
    recorded_by: input.actorId, kind: 'disbursement', amount: decimalOfMinor(row.amount_minor, book.minor_digits),
    cash_disbursement_id: row.id, idempotency_key: `cash-disbursement:${row.id}`, reason: row.reason, recorded_at: recordedAt });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'update',
    entity_type: 'cash_disbursement', entity_id: row.id, description: `approve cash disbursement ${row.id}`,
    changes: { status: { before: 'draft', after: 'approved' }, accounting_event_id: { before: null, after: event.id } } });
  return { ...present(approved), replayed: false };
}

export async function listCashDisbursements(tx: Prisma.TransactionClient, input: {
  organizationId: string; branchIds?: readonly string[];
}) {
  const book = await activeBook(tx, input.organizationId);
  const rows = await tx.cashDisbursement.findMany({ where: { organization_id: input.organizationId, book_id: book.id,
    ...(input.branchIds ? { branch_id: { in: [...input.branchIds] } } : {}) },
    orderBy: [{ requested_at: 'desc' }, { id: 'desc' }], take: 200 });
  const eventIds = rows.map((row) => row.accounting_event_id).filter((id): id is string => !!id);
  const events = eventIds.length ? await tx.accountingSourceEvent.findMany({ where: { organization_id: input.organizationId,
    book_id: book.id, id: { in: eventIds } }, select: { id: true, status: true, last_error_code: true } }) : [];
  const state = new Map(events.map((event) => [event.id, { status: event.status, error_code: event.last_error_code }]));
  return rows.map((row) => ({ ...present(row), posting: row.accounting_event_id ? state.get(row.accounting_event_id) : null }));
}
