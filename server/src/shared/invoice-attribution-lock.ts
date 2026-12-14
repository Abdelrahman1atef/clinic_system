import type { Prisma } from '@prisma/client';

// All clinic invoice inserts take the shared transaction lock. The historical attribution backfill takes the matching
// exclusive transaction lock per bounded batch and for its final zero-remaining check.
const LOCK_CLASS = 20_261_210;
const LOCK_KEY = 1_006;

export const lockInvoiceAttributionWriter = (tx: Prisma.TransactionClient) =>
  tx.$queryRaw<{ locked: number }[]>`SELECT 1 AS locked FROM pg_advisory_xact_lock_shared(${LOCK_CLASS}::integer, ${LOCK_KEY}::integer)`;

export const lockInvoiceAttributionBackfill = (tx: Prisma.TransactionClient) =>
  tx.$queryRaw<{ locked: number }[]>`SELECT 1 AS locked FROM pg_advisory_xact_lock(${LOCK_CLASS}::integer, ${LOCK_KEY}::integer)`;
