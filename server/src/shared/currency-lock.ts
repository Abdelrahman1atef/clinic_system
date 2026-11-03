import type { Prisma } from '@prisma/client';

/**
 * F1 (audit C5-20, MVP v1.37 §12 rule 34): the clinic's currency is locked by its first issued invoice or payment. "Has money records, and
 * if not change the currency" was two separate steps, so a first invoice issued between them left a currency change on money already
 * written. One advisory lock per clinic closes it:
 *   - a transaction that creates the first money record (issue an invoice, take a payment) holds the lock SHARED - they never wait for each other;
 *   - a currency change takes it EXCLUSIVE, checks for money records and writes in that same transaction - it waits for the ones in flight and
 *     then sees what they wrote, and a money record that starts later waits for the change and is made in the new currency.
 * The lock lives to the end of the transaction. It is taken after the invoice's own row lock (everywhere), so the two cannot deadlock.
 */
const keyOf = (organizationId: string) => `currency:${organizationId}`;

/** A transaction that writes money: shared, released at its end. */
export const holdCurrency = async (tx: Prisma.TransactionClient, organizationId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${keyOf(organizationId)}, 0))`;
};

/** A transaction that changes the currency: exclusive, released at its end. */
export const changeCurrency = async (tx: Prisma.TransactionClient, organizationId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${keyOf(organizationId)}, 0))`;
};
