import prisma from '../../src/config/db';
import { logger } from '../../src/config/logger';
import { disconnectDb } from '../setup/db';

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
