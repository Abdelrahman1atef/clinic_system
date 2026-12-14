import type { PrismaClient } from '@prisma/client';
import { TRUNCATE_TIMEOUT_MS, truncateTables } from '../setup/truncate';
import { TEST_DATABASE_NAME } from '../setup/env';

/**
 * The test reset's TRUNCATE transaction runs with an explicit timeout well above Prisma's 5 s default (a busy machine made it fail two runs: "Transaction already
 * closed ... 9352 ms passed"), without retries.
 */
describe('truncateTables', () => {
  it('opens its transaction with an explicit, longer timeout and runs the three statements once, in order', async () => {
    const statements: string[] = [];
    const calls: { options: unknown }[] = [];
    const fake = {
      $queryRaw: async () => [{ database_name: TEST_DATABASE_NAME }],
      $transaction: async (run: (tx: { $executeRawUnsafe: (sql: string) => Promise<number> }) => Promise<void>, options: unknown) => {
        calls.push({ options });
        await run({ $executeRawUnsafe: async (sql: string) => (statements.push(sql), 0) });
      },
    } as unknown as PrismaClient;
    await truncateTables(fake, '"a", "b"');
    expect(calls).toHaveLength(1);
    expect(calls[0].options).toEqual({ timeout: TRUNCATE_TIMEOUT_MS, maxWait: TRUNCATE_TIMEOUT_MS });
    expect(TRUNCATE_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000);
    expect(statements).toHaveLength(3);
    expect(statements[0]).toContain('DISABLE TRIGGER');
    expect(statements[1]).toBe('TRUNCATE TABLE "a", "b" RESTART IDENTITY CASCADE');
    expect(statements[2]).toContain('ENABLE TRIGGER');
  });

  it('does not retry a failure: it reaches the caller', async () => {
    let attempts = 0;
    const fake = {
      $queryRaw: async () => [{ database_name: TEST_DATABASE_NAME }],
      $transaction: async () => {
        attempts += 1;
        throw new Error('deadlock detected');
      },
    } as unknown as PrismaClient;
    await expect(truncateTables(fake, '"a"')).rejects.toThrow('deadlock detected');
    expect(attempts).toBe(1);
  });
});
