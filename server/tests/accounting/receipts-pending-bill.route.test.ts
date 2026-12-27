import request from 'supertest';
import app from '../../src/app';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { localDayIn, openLocalBook } from '../../src/modules/accounting/local-book.service';
import { createStockItem, createSupplier, receiveStock } from '../../src/modules/accounting/costs.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';

/**
 * #990: the list is a route, not a screen someone has to have open - the whole point is that the bill step survives a closed
 * tab and a different person. So the gate is `accounting:read`, and what the route answers is a quantity, not a flag.
 */
describe('GET /accounting/receipts (#990)', () => {
  let ctx: CycleContext;
  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'pending-bill route test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
    await runAsOrganization(ctx.organizationId, () => withRequestOrganization(ctx.organizationId, async (tx) => {
      await openLocalBook(tx, { organizationId: ctx.organizationId, actorId: ctx.userId });
      const supplier = await createSupplier(tx, { organizationId: ctx.organizationId, actorId: ctx.userId, code: 'SUP-1', name: 'Supplier' });
      const item = await createStockItem(tx, { organizationId: ctx.organizationId, actorId: ctx.userId, sku: 'GLOVE', name: 'Gloves', unit: 'box' });
      await receiveStock(tx, { organizationId: ctx.organizationId, actorId: ctx.userId, idempotencyKey: 'receipt-route-1', body: {
        supplier_id: supplier.id, branch_id: ctx.branchId, receipt_number: 'GRN-1', received_on: localDayIn('Asia/Riyadh'),
        lines: [{ item_id: item.id, quantity_milli: '20000', unit_cost_minor: '100' }],
      } });
    }));
  });
  afterAll(disconnectDb);

  it('answers the receipt with what arrived and what is still unbilled', async () => {
    const response = await request(app).get('/api/v1/accounting/receipts').set(bearer(ctx.ownerToken)).expect(200);
    expect(response.body.data.items).toHaveLength(1);
    expect(response.body.data.items[0]).toMatchObject({ receipt_number: 'GRN-1', received_milli: '20000', billed_milli: '0', pending_milli: '20000' });
    expect(response.body.data.items[0].lines[0]).toMatchObject({ quantity_milli: '20000', billed_milli: '0' });
    // The count travels with the page, so a capped list can say "200 of 340" instead of showing 200 as if that were all.
    expect(response.body.data.total).toBe(1);
  });

  // The gate is `any(accounting:read, procurement:read)` - the same pair as `/supplier-bills`, and deliberately not the
  // `accounting:read` that `/accounts` and `/reports` use. This list feeds the bill screen, so whoever may read a bill must be
  // able to see what still needs one, and the Accountant holds `procurement:read` without `accounting:read`: they are
  // admitted here on purpose. The exclusion below is a receptionist, who holds neither pair.
  it('refuses a role without the accounting grant', async () => {
    await request(app).get('/api/v1/accounting/receipts').set(bearer(ctx.receptionist.token)).expect(403);
  });
});
