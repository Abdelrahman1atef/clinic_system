import type { Prisma } from '@prisma/client';

/**
 * v1.63.13 (MVP §12 rule 47): one lock per organisation, cashier and branch. A payment or refund row and a cash count of that cashier are
 * serialised by it, so a row recorded while a count runs falls in this period or the next - never in neither, never in both.
 *
 * Taken after the invoice row's lock (the lock order: invoice, then custody; a count takes the custody lock alone, so there is no cycle).
 * Returns the database clock read AFTER the lock was granted: the payment stamps `created_at` with it and the count stamps `counted_at`
 * with it, so every row that committed before a count has a smaller instant and every row that waited for it has a larger (or equal)
 * one - a transaction's own `now()` is its start, which can be earlier than the lock and would put a late row in the wrong period.
 */
export const lockCustody = async (tx: Prisma.TransactionClient, organizationId: string, cashierId: string, branchId: string): Promise<Date> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`custody:${organizationId}:${cashierId}:${branchId}`}, 0))`;
  const [row] = await tx.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AS at`;
  return row.at;
};
