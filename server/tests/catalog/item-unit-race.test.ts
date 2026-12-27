import request from 'supertest';
import type { Prisma } from '@prisma/client';
import app from '../../src/app';
import { createStockItem } from '../../src/modules/accounting/costs.service';
import { addUnit, createCatalogItem } from '../../src/modules/catalog/catalog.service';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { overlap } from '../setup/overlap';

/**
 * #930: the race #746 closed for barcodes, on the catalogue's two other names. Two adds of one new SKU, or of one new unit on one item, that overlap both read
 * "nobody has it" and both insert; the unique key refuses the second, and the person used to be told "conflict" instead of which name to change.
 *
 * The second write always goes through the real route, so what is asserted is what the person reads. A stock item is named in the catalogue first, so the same
 * collision reaches the stock book's own route, where the refusal must also leave no half of the item behind.
 */
/** What the person reads. The envelope carries the sentence, not the key. */
const SKU_TAKEN = 'SKU already belongs to another item';
const UNIT_TAKEN = 'This unit name already exists on the item';

let ctx: SeededContext;
let token: string;
let tablets: string;

const post = (path: string, body: object) => request(app).post(path).set(bearer(token)).set('Accept-Language', 'en').send(body);
const newItem = (sku: string) => post('/api/v1/catalog/items', { sku, name: `Item ${sku}`, base_unit: 'tablet' });
const newStockItem = (sku: string) => post('/api/v1/accounting/stock-items', { sku, name: `Item ${sku}`, unit: 'box' });
const newUnit = (name: string, numerator: string) => post(`/api/v1/catalog/items/${tablets}/units`, { name, is_purchase: true, numerator });

const catalogRows = (sku: string) => prisma.catalogItem.findMany({ where: { organization_id: ctx.organizationId, sku } });
const stockRows = (sku: string) => prisma.accountingStockItem.findMany({ where: { organization_id: ctx.organizationId, sku } });
const unitRows = (name: string) => prisma.catalogItemUnit.findMany({ where: { organization_id: ctx.organizationId, catalog_item_id: tablets, name } });
const auditsOf = (id: string) => prisma.auditLog.count({ where: { entity_id: id } });

const firstItem = (sku: string) => (tx: Prisma.TransactionClient) =>
  createCatalogItem(tx, { organizationId: ctx.organizationId, actorId: ctx.userId, sku, name: `First ${sku}`, baseUnit: 'tablet' });
const firstStockItem = (sku: string) => (tx: Prisma.TransactionClient) =>
  createStockItem(tx, { organizationId: ctx.organizationId, actorId: ctx.userId, sku, name: `First ${sku}`, unit: 'box' });
const firstUnit = (name: string) => (tx: Prisma.TransactionClient) =>
  addUnit(tx, { organizationId: ctx.organizationId, actorId: ctx.userId, catalogItemId: tablets, name, isPurchase: true, numerator: 10n, denominator: 1n });

/** A fresh clinic, signed in, allowed to keep stock and with no stock book yet. */
const freshClinic = async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
    reason: 'Catalogue race test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
  await bust(ctx.organizationId);
  token = await loginAs(app);
};

beforeAll(async () => {
  await freshClinic();
  tablets = (await newItem('TABLETS').expect(201)).body.data.id;
  // Opens the clinic's stock book. Without it two first stock items meet on the book's own key, which is the last block's collision.
  await newStockItem('OPENS-THE-BOOK').expect(200);
});
afterAll(disconnectDb);

describe('two adds of one new SKU that overlap (#930)', () => {
  it('tells the second person the SKU belongs to another item, not that there was a conflict', async () => {
    const { first, second } = await overlap(firstItem('SKU-RACE'), () => newItem('SKU-RACE'));

    expect(second.status).toBe(409);
    expect(second.body.message).toBe(SKU_TAKEN);
    expect(await catalogRows('SKU-RACE')).toEqual([expect.objectContaining({ id: first!.id, name: 'First SKU-RACE' })]);
  });

  it('gives the SKU to the second add when the first one never commits', async () => {
    const { second } = await overlap(firstItem('SKU-ROLLBACK'), () => newItem('SKU-ROLLBACK'), 'rollback');

    expect(second.status).toBe(201);
    expect(await catalogRows('SKU-ROLLBACK')).toEqual([expect.objectContaining({ id: second.body.data.id, name: 'Item SKU-ROLLBACK' })]);
    expect(await auditsOf(second.body.data.id)).toBe(1);
  });

  it('says the same through the stock book, and leaves one item there under the id the catalogue gave it', async () => {
    const { first, second } = await overlap(firstStockItem('STOCK-RACE'), () => newStockItem('STOCK-RACE'));

    expect(second.status).toBe(409);
    expect(second.body.message).toBe(SKU_TAKEN);
    expect((await catalogRows('STOCK-RACE')).map((row) => row.id)).toEqual([first!.id]);
    expect((await stockRows('STOCK-RACE')).map((row) => row.catalog_item_id)).toEqual([first!.id]);
  });

  it('refuses the stock item when the SKU was claimed in the catalogue alone, and the stock book stays without it', async () => {
    const { first, second } = await overlap(firstItem('MIXED-RACE'), () => newStockItem('MIXED-RACE'));

    expect(second.status).toBe(409);
    expect(second.body.message).toBe(SKU_TAKEN);
    expect((await catalogRows('MIXED-RACE')).map((row) => row.id)).toEqual([first!.id]);
    expect(await stockRows('MIXED-RACE')).toEqual([]);
  });
});

describe('two adds of one new unit on one item that overlap (#930)', () => {
  it('tells the second person the unit is already there, spelled in another case or not, and keeps the first ratio', async () => {
    const { first, second } = await overlap(firstUnit('strip'), () => newUnit('Strip', '12'));

    expect(second.status).toBe(409);
    expect(second.body.message).toBe(UNIT_TAKEN);
    expect(await unitRows('strip')).toEqual([expect.objectContaining({ id: first!.id, numerator: 10n })]);
  });

  it('gives the unit to the second add when the first one never commits', async () => {
    const { second } = await overlap(firstUnit('carton'), () => newUnit('carton', '12'), 'rollback');

    expect(second.status).toBe(201);
    expect(second.body.data).toMatchObject({ name: 'carton', numerator: '12', denominator: '1' });
    expect(await unitRows('carton')).toEqual([expect.objectContaining({ id: second.body.data.id, numerator: 12n })]);
    expect(await auditsOf(second.body.data.id)).toBe(1);
  });
});

describe('what the rule answers when the insert reports the name was taken (unit)', () => {
  /** A transaction whose look finds the name free and whose insert is refused: the moment between the two, with no database in it. */
  const refusing = () => {
    const audit = jest.fn();
    const insert = jest.fn().mockResolvedValue([]);
    const tx = {
      catalogItem: { findFirst: jest.fn(async ({ where }: { where: { id?: string } }) => (where.id ? { id: 'item', sku: 'S', base_unit: 'tablet' } : null)), createManyAndReturn: insert },
      catalogItemUnit: { findFirst: jest.fn().mockResolvedValue(null), createManyAndReturn: insert },
      auditLog: { create: audit, createMany: audit },
    } as unknown as Prisma.TransactionClient;
    return { tx, audit };
  };

  it('refuses the SKU by name and records nothing', async () => {
    const { tx, audit } = refusing();
    await expect(createCatalogItem(tx, { organizationId: 'org', actorId: 'user', sku: 'S', name: 'S', baseUnit: 'box' }))
      .rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.sku_taken' });
    expect(audit).not.toHaveBeenCalled();
  });

  it('refuses the unit by name and records nothing', async () => {
    const { tx, audit } = refusing();
    await expect(addUnit(tx, { organizationId: 'org', actorId: 'user', catalogItemId: 'item', name: 'strip', isPurchase: true, numerator: 10n, denominator: 1n }))
      .rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.unit_taken' });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe('the catalogue by hand, with nobody racing (smoke)', () => {
  it('creates an item, adds a unit, converts through it, and refuses each name the second time', async () => {
    const created = await newItem('SMOKE');
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ organization_id: ctx.organizationId, sku: 'SMOKE', base_unit: 'tablet', active: true });

    const unit = await newUnit('smoke-box', '30');
    expect(unit.status).toBe(201);
    const converted = await request(app).get('/api/v1/catalog/units/convert').set(bearer(token))
      .query({ item_id: tablets, from: 'smoke-box', to: 'tablet', quantity_milli: '2000' });
    expect(converted.status).toBe(200);
    expect(JSON.stringify(converted.body.data)).toContain('60000');

    const sameSku = await newItem('SMOKE');
    expect([sameSku.status, sameSku.body.message]).toEqual([409, SKU_TAKEN]);
    const sameUnit = await newUnit('smoke-box', '30');
    expect([sameUnit.status, sameUnit.body.message]).toEqual([409, UNIT_TAKEN]);
  });
});

describe('the first two stock items of a clinic with no stock book, added at once (#951)', () => {
  const books = () => prisma.accountingBook.count({ where: { organization_id: ctx.organizationId } });
  beforeEach(async () => {
    await freshClinic();
    expect(await books()).toBe(0);
  });

  it('refuses the second by its SKU, and leaves one book, one catalogue row and one stock row', async () => {
    const { first, second } = await overlap(firstStockItem('FIRST-EVER'), () => newStockItem('FIRST-EVER'));

    expect(second.status).toBe(409);
    expect(second.body.message).toBe(SKU_TAKEN);
    expect(await books()).toBe(1);
    expect((await catalogRows('FIRST-EVER')).map((row) => row.id)).toEqual([first!.id]);
    expect((await stockRows('FIRST-EVER')).map((row) => row.id)).toEqual([first!.id]);
  });

  it('takes both when their SKUs differ, on the one book', async () => {
    const { first, second } = await overlap(firstStockItem('FIRST-A'), () => newStockItem('FIRST-B'));

    expect(second.status).toBe(200);
    expect(second.body.data.book_id).toBe(first!.book_id);
    expect(await books()).toBe(1);
  });

  it('opens the book itself when the first one never commits', async () => {
    const { second } = await overlap(firstStockItem('FIRST-LOST'), () => newStockItem('FIRST-LOST'), 'rollback');

    expect(second.status).toBe(200);
    expect(await books()).toBe(1);
    expect((await stockRows('FIRST-LOST')).map((row) => row.id)).toEqual([second.body.data.id]);
  });
});
