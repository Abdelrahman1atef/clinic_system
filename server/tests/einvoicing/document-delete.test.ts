import app from '../../src/app';
import appPrisma from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import * as deletionRepo from '../../src/modules/tenant-deletion/tenant-deletion.repository';
import { issueFor, onboard } from './fixtures';

/**
 * 063 hardening (review item h): a signed e-invoice document is a tax record. The application role cannot delete one - not from a route, not by a bug or an injection -
 * and the clinic's own deletion (the data lifecycle) still removes them, through the audited bypass client.
 */
describe('clinic e-invoicing: documents cannot be deleted by the application (063 hardening)', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await onboard(app, ctx);
    await issueFor(app, ctx);
  });
  afterAll(disconnectDb);

  it('the application role is refused a DELETE, and the document stays', async () => {
    expect(await prisma.eInvoiceDocument.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
    await expect(runAsOrganization(ctx.organizationId, () => appPrisma.eInvoiceDocument.deleteMany({ where: { organization_id: ctx.organizationId } }))).rejects.toThrow(/permission denied/i);
    expect(await prisma.eInvoiceDocument.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
  });

  it('the clinic deletion still removes them (after its attempts, through the bypass client)', async () => {
    const removedAttempts = await runAsOrganization(ctx.organizationId, () => deletionRepo.deleteAll('EInvoiceAttempt', ctx.organizationId));
    expect(removedAttempts).toBeGreaterThanOrEqual(0);
    const removed = await runAsOrganization(ctx.organizationId, () => deletionRepo.deleteAll('EInvoiceDocument', ctx.organizationId));
    expect(removed).toBe(1);
    expect(await prisma.eInvoiceDocument.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
  });
});
