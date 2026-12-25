import type { Prisma } from '@prisma/client';
import { AppError, conflict, notFound } from '../../shared/errors';
import { holdAccountingPeriods } from './period-lock';

/**
 * 079 WP-15 T122-03 (G70 FR-061, INV-09): stock that moves inside a period that is already closed.
 *
 * A clinic keeps counting stock in a month after its accountant has closed it: a count finds a breakage, a delivery arrives late, a transfer is written up
 * from a paper note. The stock ledger takes those movements - `costs.service.ts` writes them against the effective day the clinic states, and the period's
 * status is not its business. What is closed is the **ledger**: `accounting.service.ts` refuses to post a source event into a published period, so the
 * period's published snapshot keeps the figures it was closed with while the stock it describes has moved.
 *
 * That difference is the whole subject of this file. Two rules decide what happens to it:
 *  - **Recorded as historical, never reopened.** The movement stays where the clinic put it, dated in the month it happened. Nothing here reopens the period
 *    or moves the movement forward: reopening is an explicit, reasoned act (`reopenAccountingPeriod`), and a reconciliation that reopened on its own would be
 *    a stock screen deciding the books.
 *  - **A difference is a blocker, not an adjustment.** The value that moved after the close is reported, per period, against the publication revision it was
 *    closed at. It is not posted into the closed period, not absorbed into the next one, and not rounded away: the accountant decides between reopening with a
 *    reason and posting the difference forward, and this reports which periods need that decision.
 *
 * "Recorded as historical" is a pair the movement already carries: its `effective_day` falls inside a published month, and its `created_at` is after that
 * month's publication cutoff. The report below is what turns that pair into evidence, one entry per closed period.
 *
 * Nothing here writes.
 */

export interface HistoricalMovement {
  movementId: string;
  movementKind: string;
  /** The business day the clinic dated it, which is inside the closed month. */
  effectiveDay: string;
  /** When it was written, which is after the period was published. */
  recordedAt: string;
  reason: string;
  quantityMilli: string;
  valueMinor: string;
}

export interface ClosedPeriodReconciliation {
  monthStart: string;
  periodId: string;
  /** The revision the period was closed at - the figures the difference is measured against. */
  publicationRevision: number;
  cutoffAt: string;
  /** Journals the period reported when it was published. Late stock movements do not change it, which is the difference. */
  journalCount: number;
  historical: HistoricalMovement[];
  historicalQuantityMilli: string;
  historicalValueMinor: string;
  /** True when the closed period no longer describes the stock the book holds. */
  blocked: boolean;
  /** What the difference is, or null when there is none. Written for the person who has to decide. */
  blocker: string | null;
}

export interface ClosedPeriodReconciliationInput {
  organizationId: string;
  bookId: string;
}

const monthStart = (value: string): string => {
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(value)) throw new AppError(422, 'errors.validation_error');
  return value;
};

const followingMonth = (month: string): string =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 10);

interface PublicationRow {
  revision: number;
  cutoff_at: Date;
  journal_count: number;
}

const latestPublication = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  bookId: string,
  periodId: string,
): Promise<PublicationRow | null> => {
  const rows = await tx.$queryRaw<PublicationRow[]>`SELECT revision, cutoff_at, journal_count FROM accounting_period_publications
    WHERE organization_id = ${organizationId}::uuid AND book_id = ${bookId}::uuid AND period_id = ${periodId}::uuid
    ORDER BY revision DESC LIMIT 1`;
  return rows[0] ?? null;
};

interface HistoricalRow {
  id: string;
  movement_kind: string;
  effective_day: string;
  created_at: Date;
  reason: string;
  quantity_milli: string;
  value_minor: string;
}

/**
 * The movements dated inside the closed month that were written after it was published.
 *
 * The cutoff, not "today", is the line: a movement written before the close was part of what the period was closed on, and counting it again would report a
 * difference the accountant already accounted for.
 */
const historicalMovements = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  bookId: string,
  month: string,
  cutoff: Date,
): Promise<HistoricalRow[]> => tx.$queryRaw<HistoricalRow[]>`SELECT m.id::text AS id, m.movement_kind::text AS movement_kind,
    m.effective_day::text AS effective_day, m.created_at, m.reason,
    COALESCE(sum(l.quantity_milli), 0)::text AS quantity_milli, COALESCE(sum(l.value_minor), 0)::text AS value_minor
  FROM accounting_stock_movements m
  LEFT JOIN accounting_stock_movement_lines l
    ON l.organization_id = m.organization_id AND l.book_id = m.book_id AND l.movement_id = m.id
  WHERE m.organization_id = ${organizationId}::uuid AND m.book_id = ${bookId}::uuid
    AND m.effective_day >= ${month}::date AND m.effective_day < ${followingMonth(month)}::date
    AND m.created_at > ${cutoff}
  GROUP BY m.id, m.movement_kind, m.effective_day, m.created_at, m.reason
  ORDER BY m.created_at, m.id`;

/**
 * One closed period, reconciled against the revision it was closed at.
 *
 * Refuses rather than reporting when there is nothing to reconcile against: an open period has no published figures to differ from, and a period with no
 * publication was never closed - reporting "no difference" for either would be an answer to a question nobody asked.
 */
export const reconcileClosedPeriodStock = async (
  tx: Prisma.TransactionClient,
  input: ClosedPeriodReconciliationInput & { periodStart: string },
): Promise<ClosedPeriodReconciliation> => {
  const month = monthStart(input.periodStart);
  // Shared, not exclusive: this reads a closed period and must not interleave with the publish that closes it, while other readers may run beside it.
  await holdAccountingPeriods(tx, input.bookId, [month], 'shared');

  const period = await tx.accountingPeriod.findUnique({
    where: {
      organization_id_book_id_start_day: {
        organization_id: input.organizationId,
        book_id: input.bookId,
        start_day: new Date(`${month}T00:00:00Z`),
      },
    },
    select: { id: true, status: true },
  });
  if (!period) throw notFound('accounting.period_not_found');
  if (period.status !== 'published') throw conflict('accounting.period_not_published');

  const publication = await latestPublication(tx, input.organizationId, input.bookId, period.id);
  if (!publication) throw conflict('accounting.period_publication_missing');

  const rows = await historicalMovements(tx, input.organizationId, input.bookId, month, publication.cutoff_at);
  const quantityMilli = rows.reduce((total, row) => total + BigInt(row.quantity_milli), 0n);
  const valueMinor = rows.reduce((total, row) => total + BigInt(row.value_minor), 0n);
  const blocked = rows.length > 0;

  return {
    monthStart: month,
    periodId: period.id,
    publicationRevision: publication.revision,
    cutoffAt: publication.cutoff_at.toISOString(),
    journalCount: publication.journal_count,
    historical: rows.map((row) => ({
      movementId: row.id,
      movementKind: row.movement_kind,
      effectiveDay: row.effective_day,
      recordedAt: row.created_at.toISOString(),
      reason: row.reason,
      quantityMilli: row.quantity_milli,
      valueMinor: row.value_minor,
    })),
    historicalQuantityMilli: quantityMilli.toString(),
    historicalValueMinor: valueMinor.toString(),
    blocked,
    blocker: blocked
      ? `${rows.length} movement${rows.length === 1 ? '' : 's'} dated inside ${month} ${rows.length === 1 ? 'was' : 'were'} recorded after the period`
        + ` was published at revision ${publication.revision}, moving ${valueMinor.toString()} minor units of stock value that the closed period does not`
        + ` report. Reopen the period with a reason, or post the difference in the next open period - this does not adjust either.`
      : null,
  };
};

/**
 * Every closed period of the book, oldest first - the report a clinic is shown, one entry per period, so a difference cannot hide in a month nobody opened.
 */
export const reconcileClosedPeriods = async (
  tx: Prisma.TransactionClient,
  input: ClosedPeriodReconciliationInput,
): Promise<ClosedPeriodReconciliation[]> => {
  const periods = await tx.accountingPeriod.findMany({
    where: { organization_id: input.organizationId, book_id: input.bookId, status: 'published' },
    select: { start_day: true },
    orderBy: { start_day: 'asc' },
  });
  const reports: ClosedPeriodReconciliation[] = [];
  for (const period of periods) {
    reports.push(await reconcileClosedPeriodStock(tx, { ...input, periodStart: period.start_day.toISOString().slice(0, 10) }));
  }
  return reports;
};
