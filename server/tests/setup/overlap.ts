import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import { waitFor } from './wait';

/**
 * Two writes that meet on one unique key, made rather than hoped for: `first` runs in a transaction that is held open, `second` is started, and `first` is let
 * go only once the database reports a session waiting on a lock. Answers with both; `first` is null when it was told to roll back.
 */
export const overlap = async <A, B>(
  first: (tx: Prisma.TransactionClient) => Promise<A>,
  second: () => PromiseLike<B>,
  end: 'commit' | 'rollback' = 'commit',
): Promise<{ first: A | null; second: B }> => {
  let release = () => {};
  let holding = () => {};
  const mayEnd = new Promise<void>((resolve) => { release = resolve; });
  const held = new Promise<void>((resolve) => { holding = resolve; });
  const running = prisma.$transaction(async (tx) => {
    const row = await first(tx);
    holding();
    await mayEnd;
    if (end === 'rollback') throw new Error('the first write gave up');
    return row;
  }, { timeout: 15_000 }).catch((error: Error) => { if (end === 'commit') throw error; return null; });
  try {
    await Promise.race([held, running]);
    const waiting = second().then((value) => value);
    await waitFor(async () => {
      const [row] = await prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      return row!.waiting > 0;
    }, { what: 'the second write to wait on the first', timeoutMs: 10_000, intervalMs: 20 });
    release();
    return { first: await running, second: await waiting };
  } finally {
    release();
  }
};
