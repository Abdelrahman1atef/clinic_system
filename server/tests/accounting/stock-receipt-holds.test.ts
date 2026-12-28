import request from 'supertest';
import { randomUUID } from 'node:crypto';
import app from '../../src/app';
import bcrypt from 'bcryptjs';
import { ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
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
    // A release changes what may be issued, so it leaves a record of who decided it - the route is not one the audit middleware can derive a resource
    // from, so the service writes the entry itself and this is what proves the route is not silently unrecorded.
    const audited = await prisma.auditLog.count({ where: { organization_id: ctx.organizationId, entity_type: 'accounting_stock_hold',
      entity_id: hold!.id, action: 'update' } });
    expect(audited).toBe(1);
  });

  it('a receipt with no flag holds nothing', async () => {
    const itemId = await newItem('HOLD-3');
    await post(receiptBody(itemId, '3000')).expect(200);
    expect(await availability(itemId)).toEqual({ balance_milli: 3_000n, held_milli: 0n, available_milli: 3_000n });
    expect(await prisma.accountingStockHold.count({ where: { organization_id: ctx.organizationId, item_id: itemId } })).toBe(0);
  });

  it('a member restricted to one branch does not read another branch holds, and cannot release one', async () => {
    // A hold that belongs to a branch this member is not assigned to. It is a real row with its own balance and shelf, not a filter on an empty table.
    const itemId = await newItem('HOLD-5');
    const otherBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SECOND' } });
    const warehouse = await prisma.warehouse.create({ data: { organization_id: ctx.organizationId, branch_id: otherBranch.id, code: 'WH-2', name: 'Store 2' } });
    const location = await prisma.storageLocation.create({ data: { organization_id: ctx.organizationId, warehouse_id: warehouse.id, code: 'SHELF-2', name: 'Shelf 2' } });
    await prisma.accountingStockBalance.create({ data: { organization_id: ctx.organizationId, book_id: bookId, item_id: itemId,
      branch_id: otherBranch.id, quantity_milli: 1_000n, value_minor: 0n } });
    const otherHold = await prisma.accountingStockHold.create({ data: { organization_id: ctx.organizationId, book_id: bookId, item_id: itemId,
      branch_id: otherBranch.id, storage_location_id: location.id, reason_code: 'inspection', quantity_milli: 1_000n, placed_by: ctx.userId } });

    // A role that may read stock and not every branch: the two grants the route asks for are inventory read and prepare, and `branches:access_all` is
    // deliberately not one of them, so this member's access is the one branch they are assigned to.
    const read = await prisma.permission.findFirstOrThrow({ where: { resource: 'inventory', action: 'read' } });
    const prepare = await prisma.permission.findFirstOrThrow({ where: { resource: 'inventory', action: 'prepare' } });
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Shelf reader', slug: 'shelf-reader',
      role_permissions: { create: [{ permission_id: read.id }, { permission_id: prepare.id }] } } });
    const email = `shelf-reader-${randomUUID().slice(0, 8)}@test.clinic`;
    await prisma.user.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Shelf', last_name: 'Reader', user_roles: { create: [{ role_id: role.id }] } } });
    const token = await loginAs(app, email);

    // Their own branch's holds are theirs to see; the other branch's are not there, and the row is the one that exists rather than an empty table.
    await post(receiptBody(itemId, '7000', true)).expect(200);
    const mine = await request(app).get('/api/v1/accounting/stock-holds').set(bearer(token)).expect(200);
    const ids = (mine.body.data.holds as Array<{ id: string; branch_id: string }>).map((row) => row.id);
    expect(ids).not.toContain(otherHold.id);
    expect((mine.body.data.holds as Array<{ branch_id: string }>).every((row) => row.branch_id === ctx.branchId)).toBe(true);
    // Naming a branch outside their access is refused, not answered with an empty list - the difference between "nothing is held there" and "you may not ask".
    await request(app).get(`/api/v1/accounting/stock-holds?branch_id=${otherBranch.id}`).set(bearer(token)).expect(404);
    await request(app).post(`/api/v1/accounting/stock-holds/${otherHold.id}/release`).set(bearer(token)).expect(404);
    const untouched = await prisma.accountingStockHold.findFirstOrThrow({ where: { id: otherHold.id } });
    expect(untouched.released_at).toBeNull();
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
