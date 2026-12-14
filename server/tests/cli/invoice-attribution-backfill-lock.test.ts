import request from 'supertest';
import app from '../../src/app';
import { backfillInvoiceAttribution } from '../../src/cli/backfill-invoice-attribution';
import { invoiceAttributionReport } from '../../src/cli/invoice-attribution-check';
import { lockInvoiceAttributionBackfill } from '../../src/shared/invoice-attribution-lock';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext } from '../cycle/fixtures';

const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

const waitForAdvisoryLockWaiter = async () => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
    if (Number(rows[0]?.count ?? 0n) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Invoice creation did not wait for the attribution cutover lock');
};

describe('invoice attribution backfill lock', () => {
  let ctx: Awaited<ReturnType<typeof seedCycleContext>>;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  }, 60_000);
  afterAll(disconnectDb);

  it('blocks a live invoice creation until the exclusive backfill batch releases its lock', async () => {
    const acquired = deferred();
    const release = deferred();
    const holder = prisma.$transaction(async (tx) => {
      await lockInvoiceAttributionBackfill(tx);
      acquired.resolve();
      await release.promise;
    }, { timeout: 30_000 });
    await acquired.promise;

    let settled = false;
    const pendingInvoice = request(app).post('/api/v1/invoices').set(bearer(ctx.accountant.token))
      .send({ patient_id: ctx.patientId, items: [{ description: 'Attribution lock check', unit_price: '25.00' }] })
      .then((response) => { settled = true; return response; });
    try {
      await waitForAdvisoryLockWaiter();
      expect(settled).toBe(false);
    } finally {
      release.resolve();
    }
    await holder;
    const response = await pendingInvoice;
    expect(response.status).toBe(201);
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: response.body.data.id } });
    expect(invoice).toMatchObject({ financial_provider_id: null, financial_provider_source: 'explicit_unattributed' });
    expect(invoice.financial_provider_recorded_at).toBeInstanceOf(Date);
  });

  it('dry-runs without writing, then applies a bounded batch and verifies zero remain', async () => {
    const legacy = await prisma.invoice.create({ data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      patient_id: ctx.patientId,
      invoice_date: new Date(),
      created_by: ctx.userId,
    } });
    const dryRun = await backfillInvoiceAttribution(prisma, 1, false);
    expect(dryRun).toMatchObject({ mode: 'dry_run', remaining_before: 1, remaining_after: 1, updated: 0 });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: legacy.id } })).financial_provider_source).toBeNull();

    const applied = await backfillInvoiceAttribution(prisma, 1, true);
    expect(applied).toMatchObject({ mode: 'apply', remaining_before: 1, remaining_after: 0, updated: 1 });
    expect(await prisma.invoice.findUniqueOrThrow({ where: { id: legacy.id } })).toMatchObject({
      financial_provider_id: null,
      financial_provider_source: 'explicit_unattributed',
      financial_provider_recorded_at: expect.any(Date),
    });
    const report = await invoiceAttributionReport(prisma);
    expect(report).toMatchObject({ invoice_count: 2, parity: true });
    expect(report.mismatches).toHaveLength(0);
  });
});
