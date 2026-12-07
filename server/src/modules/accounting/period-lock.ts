import type { Prisma } from '@prisma/client';

/** Dates are book-local month starts in YYYY-MM-DD form. Call within the source or posting transaction. */
export async function holdAccountingPeriods(
  tx: Prisma.TransactionClient,
  bookId: string,
  monthStarts: readonly string[],
  mode: 'shared' | 'exclusive',
): Promise<void> {
  for (const monthStart of [...new Set(monthStarts)].sort()) {
    const key = `accounting-period:${bookId}:${monthStart}`;
    if (mode === 'exclusive') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    } else {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`;
    }
  }
}
