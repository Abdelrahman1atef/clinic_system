import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import { captureAccountingSource } from './accounting.service';
import { classifyPayrollComponent } from './payroll-import';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const nextMonth = (value: string) => { const date = day(value); return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)); };
const minor = (value: { toString(): string }, digits: number) => {
  const text = value.toString(); const [whole, fraction = ''] = text.split('.');
  const scale = 10n ** BigInt(digits); return BigInt(whole) * scale + BigInt((fraction + '0'.repeat(digits)).slice(0, digits) || '0');
};
const roundedRatio = (total: bigint, numerator: bigint, denominator: bigint) => denominator > 0n ? (total * numerator + denominator / 2n) / denominator : 0n;

async function eligibleBasis(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; providerId: string; branchId: string;
  basis: 'net_earned' | 'allocated_collections'; periodStart: string; digits: number }) {
  const start = day(input.periodStart); const end = nextMonth(input.periodStart);
  if (input.basis === 'net_earned') {
    const events = await tx.accountingSourceEvent.findMany({ where: { organization_id: input.organizationId, book_id: input.bookId,
      source_kind: 'procedure', status: 'posted', effective_day: { gte: start, lt: end }, payload: { path: ['provider_id'], equals: input.providerId } },
      select: { payload: true } });
    return events.reduce((sum, event) => {
      const payload = event.payload as Record<string, unknown>;
      return payload.branch_id === input.branchId && typeof payload.delta_minor === 'string' && /^-?(0|[1-9]\d*)$/.test(payload.delta_minor)
        ? sum + BigInt(payload.delta_minor) : sum;
    }, 0n);
  }

  // Collected invoice cash is converted to its net-of-tax service portion, then allocated across attributed invoice lines.
  // Advances never enter this query: only posted patient receipts/refunds and allocated insurer receipts qualify.
  const events = await tx.accountingSourceEvent.findMany({ where: { organization_id: input.organizationId, book_id: input.bookId,
    source_kind: { in: ['patient_payment', 'insurer_payment'] }, status: 'posted', effective_day: { gte: start, lt: end } }, select: { source_kind: true, event_kind: true, payload: true } });
  const collected = new Map<string, bigint>();
  const add = (invoiceId: string, amount: bigint) => collected.set(invoiceId, (collected.get(invoiceId) ?? 0n) + amount);
  for (const event of events) {
    const payload = event.payload as Record<string, unknown>;
    if (event.source_kind === 'patient_payment') {
      if (typeof payload.invoice_id !== 'string' || typeof payload.amount_minor !== 'string' || !/^\d+$/.test(payload.amount_minor)) continue;
      add(payload.invoice_id, (event.event_kind === 'refund' ? -1n : 1n) * BigInt(payload.amount_minor));
    } else if (Array.isArray(payload.allocations)) {
      for (const allocation of payload.allocations as Array<Record<string, unknown>>) {
        if (typeof allocation.invoice_id === 'string' && typeof allocation.amount_minor === 'string' && /^\d+$/.test(allocation.amount_minor)) {
          add(allocation.invoice_id, (payload.reversal === true ? -1n : 1n) * BigInt(allocation.amount_minor));
        }
      }
    }
  }
  if (!collected.size) return 0n;
  const invoices = await tx.invoice.findMany({ where: { organization_id: input.organizationId, branch_id: input.branchId, id: { in: [...collected.keys()] } },
    select: { id: true, subtotal: true, total: true, items: { select: { total: true, procedure: { select: { provider_id: true } },
      planned_procedure: { select: { provider_id: true } } } } } });
  let eligible = 0n;
  for (const invoice of invoices) {
    const gross = minor(invoice.total, input.digits); const net = minor(invoice.subtotal, input.digits);
    if (gross <= 0n || net <= 0n) continue;
    const grossCollected = collected.get(invoice.id) ?? 0n;
    const capped = grossCollected > gross ? gross : grossCollected < -gross ? -gross : grossCollected;
    const netCollected = roundedRatio(capped, net, gross);
    const providerNet = invoice.items.reduce((sum, item) => {
      const providerId = item.procedure?.provider_id ?? item.planned_procedure?.provider_id;
      return providerId === input.providerId ? sum + minor(item.total, input.digits) : sum;
    }, 0n);
    if (providerNet > 0n) eligible += roundedRatio(netCollected, providerNet, net);
  }
  return eligible;
}

async function expectedPayrollAmount(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; providerId: string; branchId: string;
  periodStart: string; digits: number }, compensation: { component: string; fixed_minor: bigint | null; rate_basis_points: number | null; basis: string | null }) {
  if (compensation.component === 'fixed') return compensation.fixed_minor ?? 0n;
  if (!compensation.basis || !compensation.rate_basis_points) return null;
  const basis = await eligibleBasis(tx, { ...input, basis: compensation.basis as 'net_earned' | 'allocated_collections' });
  return roundedRatio(basis, BigInt(compensation.rate_basis_points), 10_000n);
}

export async function createCompensationVersion(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; body: {
  provider_id: string; effective_from: string; effective_to?: string; component: 'fixed' | 'percentage'; fixed_minor?: string;
  rate_basis_points?: number; basis?: 'net_earned' | 'allocated_collections'; reason: string;
} }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  const provider = await tx.user.findFirst({ where: { id: input.body.provider_id, organization_id: input.organizationId, status: 'active' }, select: { id: true } });
  if (!provider) throw notFound('accounting.payroll_provider_not_found');
  const prior = await tx.accountingCompensationVersion.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
    provider_id: provider.id }, orderBy: { version: 'desc' } });
  if (prior && day(input.body.effective_from) <= prior.effective_from) throw conflict('accounting.payroll_effective_date_conflict');
  const row = await tx.accountingCompensationVersion.create({ data: { organization_id: input.organizationId, book_id: book.id,
    provider_id: provider.id, version: (prior?.version ?? 0) + 1, effective_from: day(input.body.effective_from),
    effective_to: input.body.effective_to ? day(input.body.effective_to) : null, component: input.body.component,
    fixed_minor: input.body.fixed_minor ? BigInt(input.body.fixed_minor) : null, rate_basis_points: input.body.rate_basis_points ?? null,
    basis: input.body.basis ?? null, actor_id: input.actorId, reason: input.body.reason.trim() } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_compensation_version',
    entity_id: row.id, description: `create compensation version ${row.version}`, changes: { provider_id: { before: null, after: row.provider_id }, version: { before: null, after: row.version } } });
  return { ...row, fixed_minor: row.fixed_minor?.toString() ?? null };
}

export async function previewPayrollImport(tx: Prisma.TransactionClient, input: { organizationId: string; periodStart: string;
  rows: Array<{ provider_id: string; component_key: string; amount_minor: string; branch_id: string }> }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  if (day(input.periodStart).getUTCDate() !== 1) throw conflict('accounting.payroll_period_must_start_month');
  const rows = [];
  for (const row of input.rows) {
    const provider = await tx.user.findFirst({ where: { id: row.provider_id, organization_id: input.organizationId, status: 'active' }, select: { id: true } });
    const branch = await tx.branch.findFirst({ where: { id: row.branch_id, organization_id: input.organizationId }, select: { id: true } });
    if (!provider || !branch) { rows.push({ provider_id: row.provider_id, component_key: row.component_key, outcome: 'review_invalid_owner' }); continue; }
    const compensation = await tx.accountingCompensationVersion.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
      provider_id: provider.id, effective_from: { lte: day(input.periodStart) }, OR: [{ effective_to: null }, { effective_to: { gte: day(input.periodStart) } }] },
      orderBy: { effective_from: 'desc' } });
    if (!compensation) { rows.push({ provider_id: provider.id, component_key: row.component_key, outcome: 'review_missing_compensation' }); continue; }
    const expected = await expectedPayrollAmount(tx, { organizationId: input.organizationId, bookId: book.id, providerId: provider.id,
      branchId: branch.id, periodStart: input.periodStart, digits: book.minor_digits }, compensation);
    if (expected === null) { rows.push({ provider_id: provider.id, component_key: row.component_key, outcome: 'review_missing_basis' }); continue; }
    const amount = BigInt(row.amount_minor);
    const prior = await tx.accountingPayrollRow.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
      provider_id: provider.id, component_key: row.component_key } });
    const disposition = amount === expected ? classifyPayrollComponent({ row_key: row.component_key, amount_minor: amount,
      imported: prior ? { row_key: prior.component_key, amount_minor: prior.amount_minor } : null,
      existing_accrual: prior?.event_id ? { amount_minor: prior.amount_minor } : null }) : 'review_conflict';
    rows.push({ provider_id: provider.id, branch_id: branch.id, component_key: row.component_key, imported_minor: amount.toString(),
      expected_minor: expected.toString(), outcome: disposition });
  }
  return { period_start: input.periodStart, currency: book.currency, rows };
}

export async function importPayroll(tx: Prisma.TransactionClient, input: { organizationId: string; actorId: string; batchKey: string;
  periodStart: string; rows: Array<{ provider_id: string; component_key: string; amount_minor: string; branch_id: string }> }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } } });
  if (!book) throw conflict('accounting.book_not_activated');
  if (day(input.periodStart).getUTCDate() !== 1) throw conflict('accounting.payroll_period_must_start_month');
  const requestHash = hash({ period_start: input.periodStart, rows: input.rows });
  const existing = await tx.accountingPayrollBatch.findFirst({ where: { organization_id: input.organizationId, book_id: book.id, batch_key: input.batchKey }, include: { rows: true } });
  if (existing) {
    if (existing.request_hash !== requestHash) throw conflict('accounting.idempotency_conflict');
    return { id: existing.id, batch_key: existing.batch_key, period_start: existing.period_start, replayed: true,
      rows: existing.rows.map((row) => ({ id: row.id, provider_id: row.provider_id, branch_id: row.branch_id, component_key: row.component_key,
        amount_minor: row.amount_minor.toString(), outcome: row.outcome, event_id: row.event_id })) };
  }
  const expense = await tx.accountingAccount.findFirst({ where: { organization_id: input.organizationId, book_id: book.id, source_mapping: 'payroll_expense', allows_posting: true } });
  const payable = await tx.accountingAccount.findFirst({ where: { organization_id: input.organizationId, book_id: book.id, source_mapping: 'payroll_payable', allows_posting: true } });
  if (!expense || !payable) throw conflict('accounting.mapping_missing');
  const batch = await tx.accountingPayrollBatch.create({ data: { organization_id: input.organizationId, book_id: book.id, batch_key: input.batchKey,
    period_start: day(input.periodStart), actor_id: input.actorId, request_hash: requestHash } });
  const outcomes = [];
  for (const source of input.rows) {
    const amount = BigInt(source.amount_minor);
    const provider = await tx.user.findFirst({ where: { id: source.provider_id, organization_id: input.organizationId, status: 'active' }, select: { id: true } });
    const branch = await tx.branch.findFirst({ where: { id: source.branch_id, organization_id: input.organizationId }, select: { id: true } });
    if (!provider || !branch) { outcomes.push({ provider_id: source.provider_id, component_key: source.component_key, outcome: 'review_invalid_owner' }); continue; }
    const compensation = await tx.accountingCompensationVersion.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
      provider_id: provider.id, effective_from: { lte: day(input.periodStart) }, OR: [{ effective_to: null }, { effective_to: { gte: day(input.periodStart) } }] },
      orderBy: { effective_from: 'desc' } });
    if (!compensation) { outcomes.push({ provider_id: provider.id, component_key: source.component_key, outcome: 'review_missing_compensation' }); continue; }
    const expected = await expectedPayrollAmount(tx, { organizationId: input.organizationId, bookId: book.id, providerId: provider.id,
      branchId: branch.id, periodStart: input.periodStart, digits: book.minor_digits }, compensation);
    if (expected === null) { outcomes.push({ provider_id: provider.id, component_key: source.component_key, outcome: 'review_missing_basis' }); continue; }
    const prior = await tx.accountingPayrollRow.findFirst({ where: { organization_id: input.organizationId, book_id: book.id,
      provider_id: provider.id, component_key: source.component_key } });
    const disposition = amount === expected ? classifyPayrollComponent({ row_key: source.component_key, amount_minor: amount,
      imported: prior ? { row_key: prior.component_key, amount_minor: prior.amount_minor } : null,
      existing_accrual: prior?.event_id ? { amount_minor: prior.amount_minor } : null }) : 'review_conflict';
    let eventId: string | null = null;
    let outcome = disposition;
    if (disposition === 'create_accrual') {
      const id = randomUUID();
      const payload = { branch_id: branch.id, provider_id: provider.id, component_key: source.component_key,
        lines: [{ account_id: expense.id, debit_minor: amount.toString(), credit_minor: '0' }, { account_id: payable.id, debit_minor: '0', credit_minor: amount.toString() }] };
      const event = await captureAccountingSource(tx, { organization_id: input.organizationId, book_id: book.id, source_kind: 'payroll', source_id: id,
        event_kind: 'accrual', source_version: 1, predecessor_id: null, effective_day: day(input.periodStart), payload, payload_hash: hash(payload), attempt_count: 0, next_attempt_at: new Date() });
      eventId = event.id;
    } else if (disposition === 'confirm_existing') outcome = 'confirm_existing';
    else if (disposition === 'review_conflict') outcome = 'review_conflict';
    else outcome = 'duplicate_replay';
    const stored = await tx.accountingPayrollRow.create({ data: { organization_id: input.organizationId, book_id: book.id, batch_id: batch.id,
      provider_id: provider.id, branch_id: branch.id, component_key: source.component_key, amount_minor: amount, outcome, event_id: eventId } });
    outcomes.push({ id: stored.id, provider_id: stored.provider_id, component_key: stored.component_key, amount_minor: amount.toString(), outcome, event_id: eventId });
  }
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'accounting_payroll_batch', entity_id: batch.id,
    description: 'import payroll outcomes', changes: { row_count: { before: 0, after: outcomes.length } } });
  return { id: batch.id, batch_key: batch.batch_key, period_start: batch.period_start, rows: outcomes, replayed: false };
}

export async function listPayroll(tx: Prisma.TransactionClient, organizationId: string, branchIds?: readonly string[]) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  const batches = await tx.accountingPayrollBatch.findMany({ where: { organization_id: organizationId, book_id: book.id },
    include: { rows: { where: { ...(branchIds ? { branch_id: { in: [...branchIds] } } : {}) } } },
    orderBy: { created_at: 'desc' }, take: 100 });
  return batches.map((batch) => ({ id: batch.id, batch_key: batch.batch_key, period_start: batch.period_start,
    rows: batch.rows.map((row) => ({ id: row.id, provider_id: row.provider_id, branch_id: row.branch_id, component_key: row.component_key,
      amount_minor: row.amount_minor.toString(), outcome: row.outcome, event_id: row.event_id })) }));
}
