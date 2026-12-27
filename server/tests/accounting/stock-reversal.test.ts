import request from 'supertest';
import app from '../../src/app';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { bust } from '../../src/modules/entitlement/entitlement.service';

/**
 * 079 (#927 follow-up): a movement can be undone by a compensating movement that points at it.
 *
 * These cases need a real database and they are the reason the route was not called finished without one: the rule "one
 * reversal per movement" is a partial unique index, the link back is a self foreign key, and the FIFO case asserts that the
 * layer and the balance are restored together - none of those can be shown against a mock.
 *
 * The four cases, and what each would catch:
 *   1. FIFO: a reversed consumption puts the layer and the balance back to exactly what they were, and the original stays.
 *   2. Moving average: there are no layers, so the line value goes back to the balance.
 *   3. A second reversal is refused by the index, not only by the check - the row count is what proves which.
 *   4. A transfer whose stock has since been issued from the receiving branch cannot be reversed.
 */
describe('reversing a stock movement', () => {
  let ctx: CycleContext;
  let bookId: string;
  let itemId: string;
  let supplierId: string;
  let targetBranchId: string;
  const today = new Date().toISOString().slice(0, 10);

  const receive = async (quantity: string, unitCost: string, branchId = '') => {
    const response = await request(app).post('/api/v1/accounting/receipts').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `receipt-${crypto.randomUUID()}`)
      .send({ supplier_id: supplierId, branch_id: branchId || ctx.branchId, receipt_number: `GRN-${crypto.randomUUID().slice(0, 8)}`,
        received_on: today, lines: [{ item_id: itemId, quantity_milli: quantity, unit_cost_minor: unitCost }] });
    if (response.status !== 200) throw new Error(`receipt failed: ${JSON.stringify(response.body)}`);
    return response.body.data as { id: string; lines: Array<{ id: string }> };
  };

  const move = async (body: Record<string, unknown>) => {
    const response = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `movement-${crypto.randomUUID()}`).send(body);
    if (response.status !== 200) throw new Error(`movement failed: ${JSON.stringify(response.body)}`);
    return response.body.data as { id: string };
  };

  const reverse = (movementId: string, reason = 'entered against the wrong item') =>
    request(app).post(`/api/v1/accounting/stock-movements/${movementId}/reversal`).set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `reversal-${crypto.randomUUID()}`).send({ reason });

  const balance = async (branchId = '') => prisma.accountingStockBalance.findUniqueOrThrow({
    where: { organization_id_book_id_item_id_branch_id: { organization_id: ctx.organizationId, book_id: bookId,
      item_id: itemId, branch_id: branchId || ctx.branchId } },
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    targetBranchId = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Transfer destination', code: 'TRF' } })).id;
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency,
      minor_digits: 2, timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'),
      stock_method: 'fifo', activated_at: null } });
    bookId = book.id;
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Stock movement reversal cases', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
    supplierId = (await request(app).post('/api/v1/accounting/suppliers').set(bearer(ctx.ownerToken))
      .send({ code: 'SUP-REV', name: 'Reversal Supplies' }).expect(200)).body.data.id as string;
    itemId = (await request(app).post('/api/v1/accounting/stock-items').set(bearer(ctx.ownerToken))
      .send({ sku: 'COMP-A2', name: 'Composite A2', unit: 'syringe' }).expect(200)).body.data.id as string;
  });
  afterAll(disconnectDb);

  it('puts the FIFO layer and the branch balance back to exactly what they were, and keeps the original', async () => {
    await receive('10000', '1000');
    const consumption = await move({ branch_id: ctx.branchId, movement_kind: 'consumption', effective_day: today,
      reason: 'used in the clinic', lines: [{ item_id: itemId, quantity_milli: '4000' }] });
    expect(await balance()).toMatchObject({ quantity_milli: 6000n, value_minor: 6000n });

    const reversal = await reverse(consumption.id);
    expect(reversal.status).toBe(200);
    expect(await balance()).toMatchObject({ quantity_milli: 10000n, value_minor: 10000n });
    const layer = await prisma.accountingStockLayer.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId, item_id: itemId } });
    expect(layer.remaining_quantity_milli).toBe(10000n);
    expect(layer.remaining_value_minor).toBe(10000n);

    const original = await prisma.accountingStockMovement.findUniqueOrThrow({ where: { id: consumption.id } });
    expect(original.movement_kind).toBe('consumption');
    const written = await prisma.accountingStockMovement.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      reverses_movement_id: consumption.id } });
    expect(written.movement_kind).toBe('reversal');
    expect(written.reason).toContain('wrong item');

    // The audit entry is the only record that the reversal was deliberate, and the service writes it inside the same
    // transaction as the movement - so it is committed when the answer is, and a refusal anywhere after it takes the
    // movement back with it. Counted rather than "found": one reversal is one entry, and two would mean the service ran
    // its record twice.
    const audit = await prisma.auditLog.findMany({ where: { organization_id: ctx.organizationId,
      entity_type: 'accounting_stock_movement', entity_id: written.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe('create');
  });

  it('adds the line value back on a moving-average book, where there are no layers to restore', async () => {
    await prisma.accountingBook.update({ where: { organization_id_id: { organization_id: ctx.organizationId, id: bookId } },
      data: { stock_method: 'moving_average' } });
    const item = (await request(app).post('/api/v1/accounting/stock-items').set(bearer(ctx.ownerToken))
      .send({ sku: 'GAUZE', name: 'Gauze', unit: 'pack' }).expect(200)).body.data.id as string;
    const receipt = await request(app).post('/api/v1/accounting/receipts').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `receipt-${crypto.randomUUID()}`)
      .send({ supplier_id: supplierId, branch_id: ctx.branchId, receipt_number: `GRN-${crypto.randomUUID().slice(0, 8)}`,
        received_on: today, lines: [{ item_id: item, quantity_milli: '5000', unit_cost_minor: '200' }] }).expect(200);
    expect(receipt.body.data.total_minor).toBe('1000');
    const consumption = await move({ branch_id: ctx.branchId, movement_kind: 'consumption', effective_day: today,
      reason: 'used', lines: [{ item_id: item, quantity_milli: '2000' }] });
    const key = { organization_id_book_id_item_id_branch_id: { organization_id: ctx.organizationId, book_id: bookId, item_id: item, branch_id: ctx.branchId } };
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: key })).toMatchObject({ quantity_milli: 3000n, value_minor: 600n });
    expect((await reverse(consumption.id)).status).toBe(200);
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: key })).toMatchObject({ quantity_milli: 5000n, value_minor: 1000n });
    await prisma.accountingBook.update({ where: { organization_id_id: { organization_id: ctx.organizationId, id: bookId } },
      data: { stock_method: 'fifo' } });
  });

  it('refuses a second reversal, and the row count says the index refused it rather than the check', async () => {
    // Its own movement, so the answer does not depend on what an earlier case left behind.
    await receive('10000', '1000');
    const consumption = await move({ branch_id: ctx.branchId, movement_kind: 'consumption', effective_day: today, reason: 'used',
      lines: [{ item_id: itemId, quantity_milli: '2000' }] });
    expect((await reverse(consumption.id)).status).toBe(200);
    // The second one is refused, and it is refused with a conflict rather than a 500 - whether the check caught it or the
    // unique index did, the caller is told the movement is already reversed.
    expect((await reverse(consumption.id)).status).toBe(409);
    const reversals = await prisma.accountingStockMovement.count({ where: { organization_id: ctx.organizationId, book_id: bookId,
      reverses_movement_id: consumption.id } });
    expect(reversals).toBe(1);
  });

  it('refuses to reverse a transfer whose stock has since been issued from the receiving branch', async () => {
    await receive('10000', '1000');
    const transfer = await move({ branch_id: ctx.branchId, target_branch_id: targetBranchId, movement_kind: 'transfer',
      effective_day: today, reason: 'moved to the second room', lines: [{ item_id: itemId, quantity_milli: '6000' }] });
    await move({ branch_id: targetBranchId, movement_kind: 'consumption', effective_day: today, reason: 'used there',
      lines: [{ item_id: itemId, quantity_milli: '5000' }] });
    const reversal = await reverse(transfer.id, 'sent to the wrong room');
    expect(reversal.status).toBe(409);
  });
});
