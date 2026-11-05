import prisma, { nestedQueryIsFatal } from '../../src/config/db';
import { logger } from '../../src/config/logger';
import { disconnectDb } from '../setup/db';

/**
 * F1 (audit TEN-04, C1-07): under the test runner a nested app-client query from `src/` is an error, not a warning - the call sites were
 * moved onto `tx` and a new one fails the test that reaches it. `DB_NESTED_QUERY_LOG` collects instead; a test's own query is only reported.
 */
describe('the detector is fatal under the test runner (audit TEN-04)', () => {
  const SRC_CALLER = 'at x (D:\\app\\server\\src\\modules\\x\\x.service.ts:1:1)';
  it.each([
    ['a src/ caller under NODE_ENV=test', SRC_CALLER, { NODE_ENV: 'test' }, true],
    ['a test-only caller (no src/ frame)', 'unknown', { NODE_ENV: 'test' }, false],
    ['a src/ caller while the audit collects (DB_NESTED_QUERY_LOG)', SRC_CALLER, { NODE_ENV: 'test', DB_NESTED_QUERY_LOG: 'sites.txt' }, false],
    ['a src/ caller in development or production', SRC_CALLER, { NODE_ENV: 'development' }, false],
    ['any caller with DB_NESTED_QUERY_STRICT=true', 'unknown', { NODE_ENV: 'production', DB_NESTED_QUERY_STRICT: 'true' }, true],
  ])('%s -> fatal: %s', (_label, caller, env, expected) => {
    expect(nestedQueryIsFatal(caller, env as NodeJS.ProcessEnv)).toBe(expected);
  });

  it('rejects the nested query itself when strict', async () => {
    process.env.DB_NESTED_QUERY_STRICT = 'true';
    try {
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.organization.count();
          await prisma.organization.count();
        })
      ).rejects.toThrow(/AUD-14: Organization\.count ran on a second connection/);
    } finally {
      delete process.env.DB_NESTED_QUERY_STRICT;
    }
  });
});

/**
 * Audit 2026-10-19 (AUD-14): a query through the application client while the same flow holds an interactive
 * transaction takes a second pooled connection (pool exhaustion under bursts). The client reports each such call site
 * once; queries on the transaction's own client are never reported.
 */
describe('queries on a second connection inside a transaction (audit AUD-14)', () => {
  afterEach(() => jest.restoreAllMocks());
  afterAll(disconnectDb);

  const nestedWarnings = (spy: jest.SpyInstance) => spy.mock.calls.filter(([message]) => message === 'Query on a second connection inside a transaction');

  it('reports an app-client query made inside prisma.$transaction(fn), once per call site', async () => {
    const warn = jest.spyOn(logger, 'warn');
    const inside = () => prisma.organization.count();
    for (let i = 0; i < 2; i += 1) {
      await prisma.$transaction(async (tx) => {
        await tx.organization.count();
        await inside();
      });
    }
    const reports = nestedWarnings(warn);
    expect(reports).toHaveLength(1);
    expect(reports[0][1]).toMatchObject({ model: 'Organization', operation: 'count' });
  });

  it('reports nothing for the transaction client or for queries outside a transaction', async () => {
    const warn = jest.spyOn(logger, 'warn');
    await prisma.organization.count();
    await prisma.$transaction(async (tx) => {
      await tx.organization.count();
    });
    expect(nestedWarnings(warn)).toHaveLength(0);
  });
});
