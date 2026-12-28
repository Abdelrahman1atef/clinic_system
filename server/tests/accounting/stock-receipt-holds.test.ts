import request from 'supertest';
import { randomUUID } from 'node:crypto';
import app from '../../src/app';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { localDayIn, openLocalBook } from '../../src/modules/accounting/local-book.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { availabilityOf } from '../../src/modules/accounting/stock-availability';

/**
 * 079 WP-16 T102-01 (#870): a receipt can arrive held for inspection.
 *
 * What is proven: a line received for inspection still lands on the shelf and still counts in the balance, but it is held, so it is not available; the
 * release makes it available without moving a gram of stock; the list shows what is held and stops showing it once released; a receipt with no flag holds
 * nothing; and a retry that changes the flag conflicts instead of returning the receipt the first attempt wrote. What is not proven here: that every
 * consumption path refuses held stock - that is T102-02, on the next branch.
 */
describe('079 T102-01 stock held for inspection', () => {
  let ctx: CycleContext;
  let bookId: string;

  const key = () => `hold-${randomUUID()}`;
  const post = (body: Record<string, unknown>, idempotencyKey = key()) =>
    request(app).post('/api/v1/accounting/receipts').set(bearer(ctx.ownerToken)).set('Idempotency-Key', idempotencyKey).send(body);
  const newItem = async (sku: string) => (await request(app).post('/api/v1/accounting/stock-items')
    .set(bearer(ctx.ownerToken)).send({ sku, name: sku, unit: 'box' }).expect(200)).body.data.id as string;
  const availability = (itemId: string) => availabilityOf(prisma, { organizationId: ctx.organizationId, bookId, itemId, branchId: ctx.branchId });
  const receiptBody = (itemId: string, quantity: string, inspection?: boolean) => ({
    source: 'gift_or_sample', branch_id: ctx.branchId, received_on: localDayIn('Asia/Riyadh'),
    lines: [{ item_id: itemId, quantity_milli: quantity, unit_cost_minor: '0', ...(inspection === undefined ? {} : { inspection }) }],
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: '079 T102-01 stock holds', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
    await runAsOrganization(ctx.organizationId, () => withRequestOrganization(ctx.organizationId, async (tx) => {
      await openLocalBook(tx, { organizationId: ctx.organizationId, actorId: ctx.userId });
    }));
    bookId = (await prisma.accountingBook.findFirstOrThrow({ where: { organization_id: ctx.organizationId } })).id;
  });
  afterAll(disconnectDb);

  it('a line received for inspection is on the shelf and in the balance, and is not available', async () => {
    const itemId = await newItem('HOLD-1');
    const response = await post(receiptBody(itemId, '5000', true)).expect(200);
    // The stock is real: the balance rose and the shelf holds it. What the hold changes is what may be issued, not what exists.
    expect(await availability(itemId)).toEqual({ balance_milli: 5_000n, held_milli: 5_000n, available_milli: 0n });
    const hold = await prisma.accountingStockHold.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId, item_id: itemId } });
    expect(hold).toMatchObject({ reason_code: 'inspection', quantity_milli: 5_000n, receipt_line_id: response.body.data.lines[0].id });
    expect(hold.released_at).toBeNull();
  });

  it('releasing it makes it available without moving stock, and the list stops showing it', async () => {
    const itemId = await newItem('HOLD-2');
    await post(receiptBody(itemId, '4000', true)).expect(200);
    const listed = await request(app).get(`/api/v1/accounting/stock-holds?branch_id=${ctx.branchId}`).set(bearer(ctx.ownerToken)).expect(200);
    const hold = (listed.body.data.holds as Array<{ id: string; item_id: string; quantity_milli: string; reason_code: string }>)
      .find((row) => row.item_id === itemId);
    expect(hold).toMatchObject({ quantity_milli: '4000', reason_code: 'inspection' });

    await request(app).post(`/api/v1/accounting/stock-holds/${hold!.id}/release`).set(bearer(ctx.ownerToken)).expect(200);
    // Nothing moved: the same balance, the same shelf. Only the held quantity stopped being held.
    expect(await availability(itemId)).toEqual({ balance_milli: 4_000n, held_milli: 0n, available_milli: 4_000n });
    const after = await request(app).get(`/api/v1/accounting/stock-holds?branch_id=${ctx.branchId}`).set(bearer(ctx.ownerToken)).expect(200);
    expect((after.body.data.holds as Array<{ item_id: string }>).filter((row) => row.item_id === itemId)).toEqual([]);
    // Released, not deleted: the history of the hold survives the release.
    const stored = await prisma.accountingStockHold.findFirstOrThrow({ where: { id: hold!.id } });
    expect(stored.released_at).not.toBeNull();
    expect(stored.released_by).toBe(ctx.userId);
  });

  it('a receipt with no flag holds nothing', async () => {
    const itemId = await newItem('HOLD-3');
    await post(receiptBody(itemId, '3000')).expect(200);
    expect(await availability(itemId)).toEqual({ balance_milli: 3_000n, held_milli: 0n, available_milli: 3_000n });
    expect(await prisma.accountingStockHold.count({ where: { organization_id: ctx.organizationId, item_id: itemId } })).toBe(0);
  });

  it('a retry that changes the flag is a conflict, not the earlier receipt', async () => {
    const itemId = await newItem('HOLD-4');
    const idempotencyKey = key();
    const first = await post(receiptBody(itemId, '2000', true), idempotencyKey).expect(200);
    const again = await post(receiptBody(itemId, '2000', true), idempotencyKey).expect(200);
    // The same request twice is a retry: the same receipt, and no second hold.
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(again.body.data.replayed).toBe(true);
    expect(await prisma.accountingStockHold.count({ where: { organization_id: ctx.organizationId, item_id: itemId } })).toBe(1);
    // The same key with the flag changed is a different request: it conflicts rather than answering with the receipt it did not write.
    await post(receiptBody(itemId, '2000'), idempotencyKey).expect(409);
    expect(await prisma.accountingStockHold.count({ where: { organization_id: ctx.organizationId, item_id: itemId } })).toBe(1);
  });
});
