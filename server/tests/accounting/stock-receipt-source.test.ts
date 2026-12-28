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
import { receiveStock } from '../../src/modules/accounting/costs.service';

/**
 * #1002: a box of gloves that arrives as a sample, a gift or a return from another branch has no supplier and no invoice
 * number, and before this the system could not record it at all. These cases are the issue's own list, and the two that
 * matter most are the ones a passing type-check cannot show: the partial index keeping two supplier-less receipts apart,
 * and the CHECK refusing a bad write that never went through the validator.
 */
describe('#1002 stock that arrives without a supplier', () => {
  let ctx: CycleContext;
  let bookId: string;
  let supplierId: string;
  let sampleReceiptId: string;
  let sampleLineId: string;

  const key = () => `source-${randomUUID()}`;
  const post = (body: Record<string, unknown>, idempotencyKey = key()) =>
    request(app).post('/api/v1/accounting/receipts').set(bearer(ctx.ownerToken)).set('Idempotency-Key', idempotencyKey).send(body);
  const newItem = async (sku: string) => (await request(app).post('/api/v1/accounting/stock-items')
    .set(bearer(ctx.ownerToken)).send({ sku, name: sku, unit: 'box' }).expect(200)).body.data.id as string;
  const balanceOf = (itemId: string) => prisma.accountingStockBalance.findFirstOrThrow({
    where: { organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: ctx.branchId } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: '#1002 stock receipt source', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
    await runAsOrganization(ctx.organizationId, () => withRequestOrganization(ctx.organizationId, async (tx) => {
      await openLocalBook(tx, { organizationId: ctx.organizationId, actorId: ctx.userId });
    }));
    bookId = (await prisma.accountingBook.findFirstOrThrow({ where: { organization_id: ctx.organizationId } })).id;
    supplierId = (await request(app).post('/api/v1/accounting/suppliers').set(bearer(ctx.ownerToken))
      .send({ code: 'SUP-1002', name: 'Dental Supply Co' }).expect(200)).body.data.id;
  });
  afterAll(disconnectDb);

  it('posts a sample: no supplier, no number in the body, a generated number, and the balance rises', async () => {
    const itemId = await newItem('SAMPLE-1');
    const response = await post({ source: 'gift_or_sample', branch_id: ctx.branchId, received_on: localDayIn('Asia/Riyadh'),
      lines: [{ item_id: itemId, quantity_milli: '20000', unit_cost_minor: '0' }] }).expect(200);
    sampleReceiptId = response.body.data.id;
    sampleLineId = response.body.data.lines[0].id;
    expect(response.body.data).toMatchObject({ supplier_id: null, source: 'gift_or_sample', total_minor: '0' });
    expect(response.body.data.receipt_number).toMatch(/^SAMPLE-\d{6}$/);
    expect((await balanceOf(itemId)).quantity_milli).toBe(20000n);
    // The row reads back the way it was written, not only in the response.
    const stored = await prisma.accountingStockReceipt.findFirstOrThrow({ where: { id: sampleReceiptId } });
    expect(stored).toMatchObject({ supplier_id: null, source: 'gift_or_sample' });
    expect(stored.receipt_number).toMatch(/^SAMPLE-\d{6}$/);
    // The issue's "done when" ends at the log: a sample is still a receipt row, so it reads استلام / Receipt there, with its
    // generated number where a purchase receipt shows the supplier's - and no supplier to dereference.
    const log = await request(app).get('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken)).expect(200);
    const row = (log.body.data.items as Array<{ id: string; movement_kind: string; reason: string; supplier: unknown }>)
      .find((item) => item.id === sampleReceiptId);
    expect(row).toMatchObject({ movement_kind: 'receipt', reason: response.body.data.receipt_number, supplier: null });
  });

  it('refuses a purchase with no supplier with a field answer, not a 500', async () => {
    const itemId = await newItem('PURCHASE-1');
    const response = await post({ branch_id: ctx.branchId, received_on: localDayIn('Asia/Riyadh'),
      lines: [{ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '100' }] }).expect(422);
    expect(JSON.stringify(response.body)).toContain('A purchase needs a supplier');
  });

  it('refuses a purchase with a supplier and no receipt number, and writes nothing', async () => {
    const itemId = await newItem('PURCHASE-3');
    const before = await prisma.accountingStockReceipt.count({ where: { organization_id: ctx.organizationId } });
    const response = await post({ supplier_id: supplierId, branch_id: ctx.branchId, received_on: localDayIn('Asia/Riyadh'),
      lines: [{ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '100' }] }).expect(422);
    expect(JSON.stringify(response.body)).toContain("A purchase needs the supplier's receipt number");
    // The half that matters: a purchase must not land in the records numbered SAMPLE-000001 because nobody typed a number.
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: ctx.organizationId } })).toBe(before);
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: ctx.organizationId, receipt_number: { startsWith: 'SAMPLE-' }, supplier_id: { not: null } } })).toBe(0);
    // And the generator asks the source, not the absence of a number: a caller that never passes the validator is refused too.
    await expect(runAsOrganization(ctx.organizationId, () => withRequestOrganization(ctx.organizationId, (tx) =>
      receiveStock(tx, { organizationId: ctx.organizationId, actorId: ctx.userId, idempotencyKey: key(), body: {
        supplier_id: supplierId, branch_id: ctx.branchId, received_on: localDayIn('Asia/Riyadh'),
        lines: [{ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '100' }] } }))))
      .rejects.toMatchObject({ details: [{ field: 'receipt_number', key: 'accounting.receipt_number_required' }] });
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: ctx.organizationId } })).toBe(before);
  });

  it('keeps the old behaviour for a purchase: same supplier, same number is refused as a conflict', async () => {
    const itemId = await newItem('PURCHASE-2');
    const body = { supplier_id: supplierId, branch_id: ctx.branchId, receipt_number: 'GRN-1002', received_on: localDayIn('Asia/Riyadh'),
      lines: [{ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '100' }] };
    const first = await post(body).expect(200);
    expect(first.body.data).toMatchObject({ supplier_id: supplierId, source: 'purchase', receipt_number: 'GRN-1002' });
    await post(body).expect(409);
    // And a supplier on a non-purchase is refused too: the CHECK cannot see this one, so the validator has to.
    const giftWithSupplier = await post({ supplier_id: supplierId, source: 'gift_or_sample', branch_id: ctx.branchId,
      received_on: localDayIn('Asia/Riyadh'), lines: [{ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '0' }] }).expect(422);
    expect(JSON.stringify(giftWithSupplier.body)).toContain('Only a purchase has a supplier');
    // And a client-chosen number with no supplier: the server numbers those, so a number in the body is a refusal.
    const chosenNumber = await post({ source: 'return', branch_id: ctx.branchId, receipt_number: 'MINE-1',
      received_on: localDayIn('Asia/Riyadh'), lines: [{ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '0' }] }).expect(422);
    expect(JSON.stringify(chosenNumber.body)).toContain('Leave the receipt number empty');
  });

  it('gives two concurrent supplier-less receipts two different numbers, and the partial index refuses a repeat', async () => {
    const itemId = await newItem('SAMPLE-2');
    const body = { source: 'gift_or_sample', branch_id: ctx.branchId, received_on: localDayIn('Asia/Riyadh'),
      lines: [{ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '0' }] };
    const [left, right] = await Promise.all([post(body).expect(200), post(body).expect(200)]);
    expect(left.body.data.receipt_number).not.toBe(right.body.data.receipt_number);
    expect(left.body.data.receipt_number).toMatch(/^SAMPLE-\d{6}$/);
    expect(right.body.data.receipt_number).toMatch(/^SAMPLE-\d{6}$/);
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: ctx.organizationId, id: { in: [left.body.data.id, right.body.data.id] } } })).toBe(2);

    // The index is what makes the number unique among supplier-less rows: Postgres treats NULLs as distinct, so the
    // composite unique index on (organization_id, book_id, supplier_id, receipt_number) does not apply to them.
    const raw = (receiptNumber: string) => prisma.$executeRawUnsafe(
      `INSERT INTO accounting_stock_receipts (id, organization_id, book_id, supplier_id, source, branch_id, receipt_number,
         received_on, actor_id, idempotency_key, request_hash)
       VALUES ($1::uuid, $2::uuid, $3::uuid, NULL, 'gift_or_sample', $4::uuid, $5, $6::date, $7::uuid, $8, $9)`,
      randomUUID(), ctx.organizationId, bookId, ctx.branchId, receiptNumber, localDayIn('Asia/Riyadh'), ctx.userId,
      `raw-${randomUUID()}`, 'a'.repeat(64));
    await raw('SAMPLE-DUPLICATE');
    await expect(raw('SAMPLE-DUPLICATE')).rejects.toThrow(/already exists|23505/);
  });

  it('refuses a purchase row with no supplier at the database, bypassing the validator', async () => {
    await expect(prisma.$executeRawUnsafe(
      `INSERT INTO accounting_stock_receipts (id, organization_id, book_id, supplier_id, source, branch_id, receipt_number,
         received_on, actor_id, idempotency_key, request_hash)
       VALUES ($1::uuid, $2::uuid, $3::uuid, NULL, 'purchase', $4::uuid, 'BYPASS-1', $5::date, $6::uuid, $7, $8)`,
      randomUUID(), ctx.organizationId, bookId, ctx.branchId, localDayIn('Asia/Riyadh'), ctx.userId, `raw-${randomUUID()}`, 'b'.repeat(64)))
      .rejects.toThrow(/accounting_stock_receipts_purchase_needs_supplier/);
  });

  it('refuses a supplier bill against a receipt with no supplier, with its own code', async () => {
    const response = await request(app).post('/api/v1/accounting/supplier-bills').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', key()).send({ receipt_id: sampleReceiptId, supplier_number: 'INV-1',
        invoice_day: localDayIn('Asia/Riyadh'), due_day: localDayIn('Asia/Riyadh'), net_minor: '100', tax_minor: '0',
        lines: [{ receipt_line_id: sampleLineId, quantity_milli: '1000', net_minor: '100', tax_minor: '0' }] }).expect(409);
    expect(JSON.stringify(response.body)).toContain('no supplier bill to record');
  });

  it('replays the same key and conflicts when the same key changes the source', async () => {
    const itemId = await newItem('SAMPLE-3');
    const idempotencyKey = key();
    const gift = { source: 'gift_or_sample', branch_id: ctx.branchId, received_on: localDayIn('Asia/Riyadh'),
      lines: [{ item_id: itemId, quantity_milli: '1000', unit_cost_minor: '0' }] };
    const first = await post(gift, idempotencyKey).expect(200);
    const replay = await post(gift, idempotencyKey).expect(200);
    expect(replay.body.data).toMatchObject({ id: first.body.data.id, replayed: true, source: 'gift_or_sample' });
    const changed = await post({ ...gift, source: 'return' }, idempotencyKey).expect(409);
    expect(JSON.stringify(changed.body)).toContain('already sent with different content');
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: ctx.organizationId, id: first.body.data.id } })).toBe(1);
  });

  it('accepts a zero-cost line and values an issue from it at zero', async () => {
    const itemId = await newItem('SAMPLE-4');
    await post({ source: 'gift_or_sample', branch_id: ctx.branchId, received_on: localDayIn('Asia/Riyadh'),
      lines: [{ item_id: itemId, quantity_milli: '5000', unit_cost_minor: '0' }] }).expect(200);
    const movement = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', key()).send({ branch_id: ctx.branchId, movement_kind: 'consumption',
        effective_day: localDayIn('Asia/Riyadh'), reason: 'sample used in clinic', lines: [{ item_id: itemId, quantity_milli: '2000' }] })
      .expect(200);
    expect(movement.body.data.total_minor).toBe('0');
    const balance = await balanceOf(itemId);
    expect(balance).toMatchObject({ quantity_milli: 3000n, value_minor: 0n });
  });
});
