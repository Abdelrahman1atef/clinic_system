import type { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { AppError, conflict, notFound } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import { holdAccountingPeriods } from './period-lock';
import { reconcileStockAllocations } from './costs.service';

const monthStart = (value: string) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(value)) throw new AppError(422, 'errors.validation_error');
  return value;
};

export async function periodCloseChecklist(tx: Prisma.TransactionClient, organizationId: string, bookId: string, start: string) {
  const month = monthStart(start);
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 10);
  const period = await tx.accountingPeriod.findUnique({ where: { organization_id_book_id_start_day: {
    organization_id: organizationId, book_id: bookId, start_day: new Date(`${month}T00:00:00Z`),
  } } });
  const [events, unbalanced, unmatched, cashDifferences, pendingManualEntries, pendingCostAllocations, allocationDrift] = await Promise.all([
    tx.$queryRaw<Array<{ status: string; count: bigint }>>`SELECT status::text, count(*)::bigint AS count FROM accounting_source_events
      WHERE organization_id=${organizationId}::uuid AND book_id=${bookId}::uuid AND effective_day >= ${month}::date AND effective_day < ${end}::date
      GROUP BY status`,
    tx.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM accounting_journals j
      WHERE j.organization_id=${organizationId}::uuid AND j.book_id=${bookId}::uuid AND j.effective_day >= ${month}::date AND j.effective_day < ${end}::date
      AND EXISTS (SELECT 1 FROM accounting_journal_lines l WHERE l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id)
      AND (SELECT COALESCE(sum(l.debit_minor-l.credit_minor),0) FROM accounting_journal_lines l WHERE l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id) <> 0`,
    tx.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM bank_statement_lines l JOIN bank_statements s
      ON s.organization_id=l.organization_id AND s.id=l.statement_id WHERE s.organization_id=${organizationId}::uuid AND s.book_id=${bookId}::uuid
      AND l.transaction_day >= ${month}::date AND l.transaction_day < ${end}::date AND l.status <> 'matched'`,
    tx.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM cash_counts
      WHERE organization_id=${organizationId}::uuid AND counted_at >= ${month}::date AND counted_at < ${end}::date
      AND voided_at IS NULL AND difference IS NOT NULL AND difference <> 0 AND resolution IS NULL`,
    tx.accountingManualEntry.count({ where: { organization_id: organizationId, book_id: bookId,
      effective_day: { gte: new Date(`${month}T00:00:00Z`), lt: new Date(`${end}T00:00:00Z`) }, status: 'draft' } }),
    tx.accountingCostAllocation.count({ where: { organization_id: organizationId, book_id: bookId,
      period_start: new Date(`${month}T00:00:00Z`), status: 'draft' } }),
    // 079 WP-16 T101-02: the shelves against the branch balance. A difference is a blocker with its rows named, and never an adjusting entry: a close that
    // wrote the difference away would destroy the only record that the detail and the balance had stopped agreeing.
    reconcileStockAllocations(tx, organizationId),
  ]);
  const pendingApprovals = pendingManualEntries + pendingCostAllocations;
  return { period: period ? { id: period.id, status: period.status } : null, month_start: month,
    pending_events: Number(events.find((e) => e.status === 'pending')?.count ?? 0n), review_events: Number(events.find((e) => e.status === 'review')?.count ?? 0n),
    unbalanced_journals: Number(unbalanced[0]?.count ?? 0n), unreconciled_bank_lines: Number(unmatched[0]?.count ?? 0n),
    unresolved_cash_differences: Number(cashDifferences[0]?.count ?? 0n), pending_approvals: pendingApprovals,
    // 079 T102-01: these keys keep the names they had, and a row's `finding` is what tells the reader which question failed - `allocation` for the
    // shelves against the balance, `over_held` for stock held beyond it, `allocation_and_over_held` for both. The count is of rows, not of allocations.
    stock_allocation_differences: allocationDrift.differences.length, stock_allocation_rows: allocationDrift.differences,
    ready: !!period && period.status !== 'published' && !events.some((e) => ['pending', 'review'].includes(e.status)) &&
      Number(unbalanced[0]?.count ?? 0n) === 0 && Number(unmatched[0]?.count ?? 0n) === 0 &&
      Number(cashDifferences[0]?.count ?? 0n) === 0 && pendingApprovals === 0 && allocationDrift.differences.length === 0 };
}

export async function publishAccountingPeriod(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; start: string; actorId: string }) {
  const start = monthStart(input.start);
  await holdAccountingPeriods(tx, input.bookId, [start], 'exclusive');
  const checklist = await periodCloseChecklist(tx, input.organizationId, input.bookId, start);
  if (!checklist.period) throw notFound('accounting.period_not_found');
  // The count travels with the refusal, not only to this screen: a caller that is not the accounting page has to be able to say what is blocking it, and
  // "some checks did not pass" with nothing named is a wall rather than a guard (T101-02).
  if (!checklist.ready) throw new AppError(409, 'accounting.period_close_checks_failed', {
    stock_allocation_differences: checklist.stock_allocation_differences,
  });
  const cutoff = new Date();
  const end = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 1)).toISOString().slice(0, 10);
  const journalCount = await tx.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM accounting_journals
      WHERE organization_id=${input.organizationId}::uuid AND book_id=${input.bookId}::uuid AND effective_day >= ${start}::date AND effective_day < ${end}::date`;
  const accounts = await tx.$queryRaw<Array<{ account_id: string; debit_minor: string; credit_minor: string }>>`SELECT a.account_id,
      sum(a.debit_minor)::text AS debit_minor, sum(a.credit_minor)::text AS credit_minor
      FROM accounting_journal_lines a
      JOIN accounting_journals x ON x.organization_id=a.organization_id AND x.book_id=a.book_id AND x.id=a.journal_id
      WHERE x.organization_id=${input.organizationId}::uuid AND x.book_id=${input.bookId}::uuid AND x.effective_day >= ${start}::date AND x.effective_day < ${end}::date
      GROUP BY a.account_id ORDER BY a.account_id`;
  const eventCounts = await tx.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM accounting_source_events
    WHERE organization_id=${input.organizationId}::uuid AND book_id=${input.bookId}::uuid AND effective_day >= ${start}::date AND effective_day < ${end}::date`;
  const snapshot = { month_start: start, cutoff_at: cutoff.toISOString(), journal_count: Number(journalCount[0]?.count ?? 0n),
    source_event_count: Number(eventCounts[0]?.count ?? 0n), accounts };
  const snapshotHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  const revisionRows = await tx.$queryRaw<Array<{ revision: number }>>`SELECT COALESCE(max(revision),0)::int+1 AS revision FROM accounting_period_publications
    WHERE organization_id=${input.organizationId}::uuid AND book_id=${input.bookId}::uuid AND period_id=${checklist.period.id}::uuid`;
  const revision = revisionRows[0].revision;
  await tx.$executeRaw`INSERT INTO accounting_period_publications(id,organization_id,book_id,period_id,revision,cutoff_at,published_by,journal_count,source_event_count,snapshot_hash,snapshot)
    VALUES (${randomUUID()}::uuid,${input.organizationId}::uuid,${input.bookId}::uuid,${checklist.period.id}::uuid,${revision},${cutoff},${input.actorId}::uuid,
      ${snapshot.journal_count},${snapshot.source_event_count},${snapshotHash},${JSON.stringify(snapshot)}::jsonb)`;
  await tx.accountingPeriod.update({ where: { organization_id_book_id_id: { organization_id: input.organizationId, book_id: input.bookId, id: checklist.period.id } }, data: { status: 'published' } });
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'update', entity_type: 'accounting_period', entity_id: checklist.period.id,
    description: `publish accounting period ${start} v${revision}`, changes: { status: { before: checklist.period.status, after: 'published' }, revision: { before: null, after: revision }, snapshot_hash: { before: null, after: snapshotHash } } });
  return { ...snapshot, revision, snapshot_hash: snapshotHash, status: 'published' };
}

export async function reopenAccountingPeriod(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; start: string; actorId: string; reason: string }) {
  const start = monthStart(input.start);
  if (input.reason.trim().length < 3) throw new AppError(422, 'errors.validation_error');
  await holdAccountingPeriods(tx, input.bookId, [start], 'exclusive');
  const period = await tx.accountingPeriod.findUnique({ where: { organization_id_book_id_start_day: {
    organization_id: input.organizationId, book_id: input.bookId, start_day: new Date(`${start}T00:00:00Z`),
  } } });
  if (!period || period.status !== 'published') throw conflict('accounting.period_not_published');
  const latest = await tx.$queryRaw<Array<{ revision: number }>>`SELECT max(revision)::int AS revision FROM accounting_period_publications
    WHERE organization_id=${input.organizationId}::uuid AND book_id=${input.bookId}::uuid AND period_id=${period.id}::uuid`;
  if (!latest[0]?.revision) throw conflict('accounting.period_publication_missing');
  const reopenId = randomUUID();
  await tx.$executeRaw`INSERT INTO accounting_period_reopens(id,organization_id,book_id,period_id,publication_revision,reopened_by,reason)
    VALUES (${reopenId}::uuid,${input.organizationId}::uuid,${input.bookId}::uuid,${period.id}::uuid,${latest[0].revision},${input.actorId}::uuid,${input.reason.trim()})`;
  await tx.$executeRaw`SELECT set_config('app.accounting_reopen_id',${reopenId},true)`;
  await tx.accountingPeriod.update({ where: { organization_id_book_id_id: { organization_id: input.organizationId, book_id: input.bookId, id: period.id } }, data: { status: 'open' } });
  const next = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 1)).toISOString().slice(0, 10);
  await tx.$executeRaw`UPDATE accounting_periods SET status='in_review' WHERE organization_id=${input.organizationId}::uuid AND book_id=${input.bookId}::uuid
    AND start_day >= ${next}::date AND status='published'`;
  await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'update', entity_type: 'accounting_period', entity_id: period.id,
    description: `reopen accounting period ${start}`, changes: { status: { before: 'published', after: 'open' }, reason: { before: null, after: input.reason.trim() }, publication_revision: { before: null, after: latest[0].revision } } });
  return { id: period.id, month_start: start, status: 'open', preserved_revision: latest[0].revision, dependent_periods_requiring_review: true };
}
