import request from 'supertest';
import app from '../../src/app';
import { bearer } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import appDb from '../../src/config/db';
import { receiveStock, recordStockMovement } from '../../src/modules/accounting/costs.service';
import { runAsOrganization } from '../../src/shared/request-context';

describe('accounting supplier stock receipt integration', () => {
  let ctx: CycleContext;
  let bookId: string;
  let periodId: string;
  let targetBranchId: string;
  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    targetBranchId = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Transfer destination', code: 'TRF' } })).id;
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: organization.currency,
      minor_digits: 2, timezone: organization.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'),
      stock_method: 'fifo', activated_at: new Date() } });
    bookId = book.id;
    const now = new Date();
    const period = await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
      start_day: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) } });
    periodId = period.id;
    for (const [source_mapping, code, name_en, type, statement_key] of [
      ['inventory', 'STOCK_ASSET', 'Stock on hand', 'asset', 'inventory'],
      ['recoverable_tax', 'INPUT_TAX', 'Recoverable purchase tax', 'asset', 'tax_assets'],
      ['bank', 'BANK', 'Operating bank', 'asset', 'cash'],
      ['supplier_payable', 'SUPPLIER_AP', 'Supplier payable', 'liability', 'payables'],
      ['goods_received', 'RECEIPT_ACCRUAL', 'Goods received not invoiced', 'liability', 'payables'],
      ['operating_expense', 'OPERATING_EXPENSE', 'Operating expense', 'expense', 'operating_expenses'],
      ['stock_loss', 'STOCK_LOSS', 'Stock loss', 'expense', 'operating_expenses'],
    ] as const) await prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: book.id,
      source_mapping, code, name_en, name_ar: name_en, type, statement_key } });
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'Supplier stock receipt integration test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await bust(ctx.organizationId);
  });
  afterAll(disconnectDb);

  it('captures a supplier receipt once, updates branch valuation, and posts the inventory/accrual journal', async () => {
    const supplierResponse = await request(app).post('/api/v1/accounting/suppliers').set(bearer(ctx.ownerToken))
      .send({ code: 'SUP-001', name: 'Dental Supply Co' }).expect(200);
    const supplierId = supplierResponse.body.data.id as string;
    const itemResponse = await request(app).post('/api/v1/accounting/stock-items').set(bearer(ctx.ownerToken))
      .send({ sku: 'GLOVE-M', name: 'Examination gloves, medium', unit: 'box' }).expect(200);
    const itemId = itemResponse.body.data.id as string;
    const stockItems = await request(app).get('/api/v1/accounting/stock-items').set(bearer(ctx.ownerToken)).expect(200);
    expect(stockItems.body.data.items).toContainEqual(expect.objectContaining({ id: itemId, sku: 'GLOVE-M', unit: 'box' }));
    const chartAccounts = await request(app).get('/api/v1/accounting/accounts').set(bearer(ctx.ownerToken)).expect(200);
    expect(chartAccounts.body.data).toContainEqual(expect.objectContaining({ id: expect.any(String), code: 'STOCK_ASSET', source_mapping: 'inventory' }));
    expect(chartAccounts.body.data[0]).not.toHaveProperty('balance_minor');
    const key = `receipt-${crypto.randomUUID()}`;
    const body = { supplier_id: supplierId, branch_id: ctx.branchId, receipt_number: 'GRN-001',
      received_on: new Date().toISOString().slice(0, 10),
      lines: [{ item_id: itemId, quantity_milli: '10000', unit_cost_minor: '1000', lot_number: 'LOT-1' }] };
    const receipt = await request(app).post('/api/v1/accounting/receipts').set(bearer(ctx.ownerToken)).set('Idempotency-Key', key)
      .send(body);
    if (receipt.status !== 200) throw new Error(`receipt failed: ${JSON.stringify(receipt.body)}`);
    expect(receipt.body.data.total_minor).toBe('10000');
    const replay = await request(app).post('/api/v1/accounting/receipts').set(bearer(ctx.ownerToken)).set('Idempotency-Key', key)
      .send(body).expect(200);
    expect(replay.body.data.id).toBe(receipt.body.data.id);
    expect(replay.body.data.replayed).toBe(true);
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: ctx.organizationId, book_id: bookId } })).toBe(1);

    await processAccountingBatch({ now: new Date(Date.now() + 60_000), batchSize: 50 });
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'supplier_receipt', source_id: receipt.body.data.id, event_kind: 'received' } });
    expect(event.status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId, journal_id: journal.id } });
    const inventory = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'inventory',
    } } });
    const goodsReceived = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'goods_received',
    } } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: inventory.id, branch_id: ctx.branchId, debit_minor: 10000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: goodsReceived.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 10000n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(10000n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(10000n);
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 10000n, value_minor: 10000n });

    const receiptLine = receipt.body.data.lines[0] as { id: string };
    const today = new Date().toISOString().slice(0, 10);
    const bill = await request(app).post('/api/v1/accounting/supplier-bills').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `bill-${crypto.randomUUID()}`).send({
        receipt_id: receipt.body.data.id, supplier_number: 'INV-SUP-1', invoice_day: today, due_day: today,
        net_minor: '12000', tax_minor: '1000',
        lines: [{ receipt_line_id: receiptLine.id, quantity_milli: '10000', net_minor: '12000', tax_minor: '1000' }],
      });
    if (bill.status !== 200) throw new Error(`supplier bill failed: ${JSON.stringify(bill.body)}`);
    expect(bill.body.data.total_minor).toBe('13000');
    const billEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'supplier_bill', source_id: bill.body.data.id, event_kind: 'issued' } });
    expect(billEvent.predecessor_id).toBe(event.id);
    await processAccountingBatch({ now: new Date(Date.now() + 120_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: billEvent.id } })).status).toBe('posted');
    const billJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: billEvent.id } });
    const billLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: billJournal.id } });
    const supplierPayable = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'supplier_payable',
    } } });
    const inputTax = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'recoverable_tax',
    } } });
    expect(billLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: goodsReceived.id, debit_minor: 10000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inventory.id, debit_minor: 2000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inputTax.id, debit_minor: 1000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: supplierPayable.id, debit_minor: 0n, credit_minor: 13000n }),
    ]));
    expect(billLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(13000n);
    expect(billLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(13000n);
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 10000n, value_minor: 12000n });

    const consumeKey = `consume-${crypto.randomUUID()}`;
    const consumptionBody = { branch_id: ctx.branchId, movement_kind: 'consumption', effective_day: today,
      reason: 'Use gloves for clinical care', lines: [{ item_id: itemId, quantity_milli: '4000' }] };
    const consumption = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', consumeKey).send(consumptionBody);
    if (consumption.status !== 200) throw new Error(`stock consumption failed: ${JSON.stringify(consumption.body)}`);
    const consumptionReplay = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', consumeKey).send(consumptionBody).expect(200);
    expect(consumptionReplay.body.data).toMatchObject({ id: consumption.body.data.id, replayed: true, total_minor: '4800' });
    const consumptionEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'stock_movement', source_id: consumption.body.data.id, event_kind: 'movement' } });
    expect(consumptionEvent.predecessor_id).toBe(billEvent.id);
    await processAccountingBatch({ now: new Date(Date.now() + 240_000), batchSize: 50 });
    const postedConsumption = await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: consumptionEvent.id } });
    if (postedConsumption.status !== 'posted') throw new Error(`stock consumption posting failed: ${postedConsumption.last_error_code}`);
    const consumptionJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: consumptionEvent.id } });
    const consumptionLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: consumptionJournal.id } });
    const operatingExpense = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'operating_expense',
    } } });
    expect(consumptionLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: operatingExpense.id, branch_id: ctx.branchId, debit_minor: 4800n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inventory.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 4800n }),
    ]));
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 6000n, value_minor: 7200n });
    await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken)).set('Idempotency-Key', `consume-over-${crypto.randomUUID()}`)
      .send({ ...consumptionBody, reason: 'Reject over-issue', lines: [{ item_id: itemId, quantity_milli: '7000' }] }).expect(409);

    const writeDown = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `write-down-${crypto.randomUUID()}`).send({ ...consumptionBody, movement_kind: 'write_down',
        reason: 'Damaged packaging', lines: [{ item_id: itemId, quantity_milli: '1000' }] }).expect(200);
    expect(writeDown.body.data.total_minor).toBe('1200');
    const writeDownEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'stock_movement', source_id: writeDown.body.data.id, event_kind: 'movement' } });
    await processAccountingBatch({ now: new Date(Date.now() + 300_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: writeDownEvent.id } })).status).toBe('posted');
    const writeDownJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: writeDownEvent.id } });
    const writeDownLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: writeDownJournal.id } });
    const stockLoss = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'stock_loss',
    } } });
    expect(writeDownLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: stockLoss.id, debit_minor: 1200n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inventory.id, debit_minor: 0n, credit_minor: 1200n }),
    ]));
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 6000n, value_minor: 6000n });

    const loss = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `loss-${crypto.randomUUID()}`).send({ ...consumptionBody, movement_kind: 'loss',
        reason: 'Expired stock', lines: [{ item_id: itemId, quantity_milli: '1000' }] }).expect(200);
    const lossEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'stock_movement', source_id: loss.body.data.id, event_kind: 'movement' } });
    await processAccountingBatch({ now: new Date(Date.now() + 330_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: lossEvent.id } })).status).toBe('posted');
    const lossJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: lossEvent.id } });
    const lossLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: lossJournal.id } });
    expect(lossLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: stockLoss.id, debit_minor: 1000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inventory.id, debit_minor: 0n, credit_minor: 1000n }),
    ]));
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 5000n, value_minor: 5000n });

    const transfer = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `transfer-${crypto.randomUUID()}`).send({ branch_id: ctx.branchId, target_branch_id: targetBranchId,
        movement_kind: 'transfer', effective_day: today, reason: 'Move stock to treatment branch',
        lines: [{ item_id: itemId, quantity_milli: '2000' }] }).expect(200);
    const transferEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'stock_movement', source_id: transfer.body.data.id, event_kind: 'movement' } });
    await processAccountingBatch({ now: new Date(Date.now() + 360_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: transferEvent.id } })).status).toBe('posted');
    const transferJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: transferEvent.id } });
    const transferLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: transferJournal.id } });
    expect(transferLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: inventory.id, branch_id: targetBranchId, debit_minor: 2000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inventory.id, branch_id: ctx.branchId, debit_minor: 0n, credit_minor: 2000n }),
    ]));
    expect(transferLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(2000n);
    expect(transferLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(2000n);
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 3000n, value_minor: 3000n });
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: targetBranchId,
    } } })).toMatchObject({ quantity_milli: 2000n, value_minor: 2000n });

    const paymentKey = `supplier-payment-${crypto.randomUUID()}`;
    const payment = await request(app).post(`/api/v1/accounting/supplier-bills/${bill.body.data.id}/payments`)
      .set(bearer(ctx.ownerToken)).set('Idempotency-Key', paymentKey)
      .send({ amount_minor: '5000', payment_method: 'bank_transfer', paid_on: today }).expect(200);
    const paymentReplay = await request(app).post(`/api/v1/accounting/supplier-bills/${bill.body.data.id}/payments`)
      .set(bearer(ctx.ownerToken)).set('Idempotency-Key', paymentKey)
      .send({ amount_minor: '5000', payment_method: 'bank_transfer', paid_on: today }).expect(200);
    expect(paymentReplay.body.data.id).toBe(payment.body.data.id);
    const paymentEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'supplier_payment', source_id: payment.body.data.id, event_kind: 'disbursement' } });
    expect(paymentEvent.predecessor_id).toBe(billEvent.id);
    await processAccountingBatch({ now: new Date(Date.now() + 180_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: paymentEvent.id } })).status).toBe('posted');
    const paymentJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: paymentEvent.id } });
    const paymentLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: paymentJournal.id } });
    const bank = await prisma.accountingAccount.findUniqueOrThrow({ where: { organization_id_book_id_source_mapping: {
      organization_id: ctx.organizationId, book_id: bookId, source_mapping: 'bank',
    } } });
    expect(paymentLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: supplierPayable.id, debit_minor: 5000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: bank.id, debit_minor: 0n, credit_minor: 5000n }),
    ]));
    expect(paymentLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(5000n);
    expect(paymentLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(5000n);
    const bills = await request(app).get('/api/v1/accounting/supplier-bills').set(bearer(ctx.ownerToken)).expect(200);
    expect(bills.body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({
      id: bill.body.data.id, total_minor: '13000', paid_minor: '5000', outstanding_minor: '8000',
    })]));
    await request(app).post(`/api/v1/accounting/supplier-bills/${bill.body.data.id}/payments`)
      .set(bearer(ctx.ownerToken)).set('Idempotency-Key', `supplier-overpay-${crypto.randomUUID()}`)
      .send({ amount_minor: '8001', payment_method: 'bank_transfer', paid_on: today }).expect(409);

    const period = await prisma.accountingPeriod.findUniqueOrThrow({ where: { id: periodId } });
    await request(app).post('/api/v1/accounting/periods/close').set(bearer(ctx.ownerToken))
      .send({ month_start: period.start_day.toISOString().slice(0, 10) }).expect(200);

    const returnKey = `supplier-return-${crypto.randomUUID()}`;
    const returnBody = { branch_id: ctx.branchId,
        supplier_bill_id: bill.body.data.id, movement_kind: 'return', effective_day: today, reason: 'Return damaged gloves',
        lines: [{ item_id: itemId, quantity_milli: '1000', supplier_bill_line_id: bill.body.data.lines[0].id }] };
    const returned = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', returnKey).send(returnBody).expect(200);
    expect(returned.body.data.total_minor).toBe('1000');
    const returnedEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'stock_movement', source_id: returned.body.data.id, event_kind: 'movement' } });
    await processAccountingBatch({ now: new Date(Date.now() + 420_000), batchSize: 50 });
    const heldReturnEvent = await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: returnedEvent.id } });
    expect(heldReturnEvent).toMatchObject({ status: 'review', last_error_code: null });
    expect(heldReturnEvent.next_attempt_at).toBeInstanceOf(Date);
    expect(await prisma.accountingJournal.count({ where: { organization_id: ctx.organizationId, book_id: bookId, event_id: returnedEvent.id } })).toBe(0);
    const closedPeriod = await prisma.accountingPeriod.findUniqueOrThrow({ where: { id: periodId } });
    await request(app).post('/api/v1/accounting/periods/reopen').set(bearer(ctx.ownerToken))
      .send({ month_start: closedPeriod.start_day.toISOString().slice(0, 10), reason: 'Remediate supplier return posting' }).expect(200);
    await request(app).post(`/api/v1/accounting/events/${returnedEvent.id}/retry`).set(bearer(ctx.ownerToken)).send({}).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 450_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: returnedEvent.id } })).status).toBe('posted');
    const returnedReplay = await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', returnKey).send(returnBody).expect(200);
    expect(returnedReplay.body.data).toMatchObject({ id: returned.body.data.id, replayed: true, total_minor: '1000' });
    const returnJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: returnedEvent.id } });
    const returnLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: returnJournal.id } });
    expect(returnLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: supplierPayable.id, debit_minor: 1300n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inventory.id, debit_minor: 0n, credit_minor: 1000n }),
      expect.objectContaining({ account_id: inputTax.id, debit_minor: 0n, credit_minor: 100n }),
      expect.objectContaining({ account_id: operatingExpense.id, debit_minor: 0n, credit_minor: 200n }),
    ]));
    expect(returnLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(1300n);
    expect(returnLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(1300n);
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: itemId, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 2000n, value_minor: 2000n });
    const billsAfterReturn = await request(app).get('/api/v1/accounting/supplier-bills').set(bearer(ctx.ownerToken)).expect(200);
    expect(billsAfterReturn.body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({
      id: bill.body.data.id, total_minor: '13000', paid_minor: '5000', credited_minor: '1300', outstanding_minor: '6700',
    })]));
    const returnHistory = await request(app).get(`/api/v1/accounting/stock-movements?movement_kind=return&item_id=${itemId}&take=10`)
      .set(bearer(ctx.ownerToken)).expect(200);
    expect(returnHistory.body.data.items).toEqual([expect.objectContaining({ id: returned.body.data.id, movement_kind: 'return',
      branch_id: ctx.branchId, supplier_bill_id: bill.body.data.id, supplier_credit_minor: '1300', supplier_tax_minor: '100',
      total_minor: '1000', event: expect.objectContaining({ status: 'posted' }),
      lines: [expect.objectContaining({ item: expect.objectContaining({ id: itemId }), quantity_milli: '1000', value_minor: '1000' })],
    })]);
    await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `supplier-return-over-${crypto.randomUUID()}`).send({ branch_id: ctx.branchId,
        supplier_bill_id: bill.body.data.id, movement_kind: 'return', effective_day: today, reason: 'Reject duplicate return',
        lines: [{ item_id: itemId, quantity_milli: '10000', supplier_bill_line_id: bill.body.data.lines[0].id }] }).expect(409);
    const competingReturn = request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `supplier-return-race-${crypto.randomUUID()}`).send({ branch_id: ctx.branchId,
        supplier_bill_id: bill.body.data.id, movement_kind: 'return', effective_day: today, reason: 'Concurrent return settlement check',
        lines: [{ item_id: itemId, quantity_milli: '1000', supplier_bill_line_id: bill.body.data.lines[0].id }] });
    const competingPayment = request(app).post(`/api/v1/accounting/supplier-bills/${bill.body.data.id}/payments`)
      .set(bearer(ctx.ownerToken)).set('Idempotency-Key', `supplier-payment-race-${crypto.randomUUID()}`)
      .send({ amount_minor: '6700', payment_method: 'bank_transfer', paid_on: today });
    const raceResults = await Promise.all([competingReturn, competingPayment]);
    expect(raceResults.map((result) => result.status).sort()).toEqual([200, 409]);
    const raceOutstanding = (await request(app).get('/api/v1/accounting/supplier-bills').set(bearer(ctx.ownerToken)).expect(200))
      .body.data.items.find((candidate: { id: string }) => candidate.id === bill.body.data.id).outstanding_minor;
    expect(BigInt(raceOutstanding)).toBeGreaterThanOrEqual(0n);

    const overbill = await request(app).post('/api/v1/accounting/supplier-bills').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `supplier-overbill-${crypto.randomUUID()}`).send({
        receipt_id: receipt.body.data.id, supplier_number: 'INV-SUP-OVER', invoice_day: today, due_day: today,
        net_minor: '1', tax_minor: '0',
        lines: [{ receipt_line_id: receiptLine.id, quantity_milli: '1', net_minor: '1', tax_minor: '0' }],
      });
    expect(overbill.status).toBe(409);
    expect(await prisma.accountingSupplierBill.count({ where: { organization_id: ctx.organizationId, book_id: bookId } })).toBe(1);

    const lateItem = await request(app).post('/api/v1/accounting/stock-items').set(bearer(ctx.ownerToken))
      .send({ sku: 'GLOVE-LATE', name: 'Late invoice variance gloves', unit: 'box' }).expect(200);
    const lateReceipt = await request(app).post('/api/v1/accounting/receipts').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `late-receipt-${crypto.randomUUID()}`).send({ supplier_id: supplierId, branch_id: ctx.branchId,
        receipt_number: 'GRN-LATE', received_on: today,
        lines: [{ item_id: lateItem.body.data.id, quantity_milli: '10000', unit_cost_minor: '1000', lot_number: 'LOT-LATE' }] }).expect(200);
    await processAccountingBatch({ now: new Date(Date.now() + 480_000), batchSize: 50 });
    await request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `late-consume-${crypto.randomUUID()}`).send({ branch_id: ctx.branchId,
        movement_kind: 'consumption', effective_day: today, reason: 'Consume before supplier invoice arrives',
        lines: [{ item_id: lateItem.body.data.id, quantity_milli: '4000' }] }).expect(200);
    const lateReceiptLine = lateReceipt.body.data.lines[0] as { id: string };
    const lateBill = await request(app).post('/api/v1/accounting/supplier-bills').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `late-bill-${crypto.randomUUID()}`).send({ receipt_id: lateReceipt.body.data.id,
        supplier_number: 'INV-LATE', invoice_day: today, due_day: today, net_minor: '12000', tax_minor: '1000',
        lines: [{ receipt_line_id: lateReceiptLine.id, quantity_milli: '10000', net_minor: '12000', tax_minor: '1000' }] }).expect(200);
    const lateBillEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'supplier_bill', source_id: lateBill.body.data.id, event_kind: 'issued' } });
    await processAccountingBatch({ now: new Date(Date.now() + 510_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: lateBillEvent.id } })).status).toBe('posted');
    const lateBillJournal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      event_id: lateBillEvent.id } });
    const lateBillLines = await prisma.accountingJournalLine.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      journal_id: lateBillJournal.id } });
    expect(lateBillLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: goodsReceived.id, debit_minor: 10000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inventory.id, debit_minor: 1200n, credit_minor: 0n }),
      expect.objectContaining({ account_id: operatingExpense.id, debit_minor: 800n, credit_minor: 0n }),
      expect.objectContaining({ account_id: inputTax.id, debit_minor: 1000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: supplierPayable.id, debit_minor: 0n, credit_minor: 13000n }),
    ]));
    expect(lateBillLines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(13000n);
    expect(lateBillLines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(13000n);
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: lateItem.body.data.id, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 6000n, value_minor: 7200n });
    const concurrentIssue = (label: string) => request(app).post('/api/v1/accounting/stock-movements').set(bearer(ctx.ownerToken))
      .set('Idempotency-Key', `late-concurrent-${label}-${crypto.randomUUID()}`).send({ branch_id: ctx.branchId,
        movement_kind: 'consumption', effective_day: today, reason: `Concurrent FIFO issue ${label}`,
        lines: [{ item_id: lateItem.body.data.id, quantity_milli: '4000' }] });
    const issueResults = await Promise.all([concurrentIssue('a'), concurrentIssue('b')]);
    expect(issueResults.map((response) => response.status).sort()).toEqual([200, 409]);
    const successfulIssueId = issueResults.find((response) => response.status === 200)!.body.data.id as string;
    const successfulIssueEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: ctx.organizationId, book_id: bookId,
      source_kind: 'stock_movement', source_id: successfulIssueId, event_kind: 'movement' } });
    await processAccountingBatch({ now: new Date(Date.now() + 540_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: successfulIssueEvent.id } })).status).toBe('posted');
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: ctx.organizationId, book_id: bookId, item_id: lateItem.body.data.id, branch_id: ctx.branchId,
    } } })).toMatchObject({ quantity_milli: 2000n, value_minor: 2400n });
    const remainingLateLayers = await prisma.accountingStockLayer.findMany({ where: { organization_id: ctx.organizationId, book_id: bookId,
      item_id: lateItem.body.data.id, branch_id: ctx.branchId, remaining_quantity_milli: { gt: 0n } } });
    expect(remainingLateLayers.reduce((sum, layer) => sum + layer.remaining_quantity_milli, 0n)).toBe(2000n);
    expect(remainingLateLayers.reduce((sum, layer) => sum + layer.remaining_value_minor, 0n)).toBe(2400n);
  });

  it('posts moving-average issues at the exact weighted cost with a balanced inventory journal', async () => {
    const organization = await prisma.organization.create({ data: { country: 'SA', name: `Moving average ${crypto.randomUUID()}`, currency: 'SAR' } });
    const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MA' } });
    const actor = await prisma.user.create({ data: { organization_id: organization.id, branch_id: branch.id,
      email: `moving-average-${crypto.randomUUID()}@test.clinic`, password_hash: 'fixture', first_name: 'Accounting', last_name: 'Worker' } });
    const date = new Date();
    const effectiveDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())).toISOString().slice(0, 10);
    const book = await prisma.accountingBook.create({ data: { organization_id: organization.id, currency: 'SAR', minor_digits: 2,
      timezone: 'Asia/Riyadh', fiscal_start_month: 1, cutover_day: new Date('2026-01-01T00:00:00Z'), stock_method: 'moving_average',
      activated_at: new Date() } });
    await prisma.accountingPeriod.create({ data: { organization_id: organization.id, book_id: book.id,
      start_day: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)) } });
    const mappings = await Promise.all([
      prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id, code: 'MA-INV', name_en: 'Inventory',
        name_ar: 'المخزون', type: 'asset', source_mapping: 'inventory', statement_key: 'inventory' } }),
      prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id, code: 'MA-GRN', name_en: 'Goods received',
        name_ar: 'بضاعة مستلمة', type: 'liability', source_mapping: 'goods_received', statement_key: 'payables' } }),
      prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id, code: 'MA-COST', name_en: 'Clinical supplies',
        name_ar: 'مستلزمات سريرية', type: 'expense', source_mapping: 'operating_expense', statement_key: 'operating_expenses' } }),
    ]);
    const supplier = await prisma.accountingSupplier.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'MA-SUP', name: 'Moving Average Supplier' } });
    const item = await prisma.accountingStockItem.create({ data: { organization_id: organization.id, book_id: book.id,
      sku: 'MA-GLOVE', name: 'Moving average gloves', unit: 'box' } });
    const receive = (number: string, cost: string) => runAsOrganization(organization.id, () => appDb.$transaction((tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: actor.id, idempotencyKey: `ma-receipt-${number}-${crypto.randomUUID()}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: number, received_on: effectiveDay,
        lines: [{ item_id: item.id, quantity_milli: '10000', unit_cost_minor: cost }] },
    })));
    await receive('MA-1', '1000');
    await processAccountingBatch({ now: new Date(Date.now() + 600_000), batchSize: 50 });
    await receive('MA-2', '2000');
    await processAccountingBatch({ now: new Date(Date.now() + 630_000), batchSize: 50 });
    const movement = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => recordStockMovement(tx, {
      organizationId: organization.id, actorId: actor.id, idempotencyKey: `ma-issue-${crypto.randomUUID()}`,
      body: { branch_id: branch.id, movement_kind: 'consumption', effective_day: effectiveDay, reason: 'Weighted average issue',
        lines: [{ item_id: item.id, quantity_milli: '12000' }] },
    })));
    const event = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: organization.id, book_id: book.id,
      source_kind: 'stock_movement', source_id: movement.id, event_kind: 'movement' } });
    await processAccountingBatch({ now: new Date(Date.now() + 660_000), batchSize: 50 });
    expect((await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('posted');
    const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: organization.id, book_id: book.id, event_id: event.id } });
    const lines = await prisma.accountingJournalLine.findMany({ where: { organization_id: organization.id, book_id: book.id, journal_id: journal.id } });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: mappings[2].id, branch_id: branch.id, debit_minor: 18000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: mappings[0].id, branch_id: branch.id, debit_minor: 0n, credit_minor: 18000n }),
    ]));
    expect(lines.reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(18000n);
    expect(lines.reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(18000n);
    expect(await prisma.accountingStockBalance.findUniqueOrThrow({ where: { organization_id_book_id_item_id_branch_id: {
      organization_id: organization.id, book_id: book.id, item_id: item.id, branch_id: branch.id,
    } } })).toMatchObject({ quantity_milli: 8000n, value_minor: 12000n });
  });
});
