import request from 'supertest';
import type { Prisma } from '@prisma/client';
import app from '../../src/app';
import { addBarcode } from '../../src/modules/catalog/catalog.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { waitFor } from '../setup/wait';

/**
 * #746: two people scan the same delivery at the same moment, so two adds of one new barcode overlap. Both read "nobody has it", both insert, and the unique
 * key refuses the second - which used to reach the desk as a bare `errors.conflict` instead of the sentence that names the problem.
 *
 * The overlap is made, not hoped for: the first add is held open inside its transaction, and it is let go only once the database reports the second one waiting
 * on it. The second goes through the real route, so what is asserted is what the desk is told.
 */
/** What the desk reads: `inventory_catalog.barcode_taken` in English. The envelope carries the sentence, not the key. */
const TAKEN = 'Barcode already belongs to another item';

let ctx: SeededContext;
let token: string;
let gloves: string;
let masks: string;

const newItem = async (sku: string) => {
  const res = await request(app).post('/api/v1/catalog/items').set(bearer(token)).send({ sku, name: `Item ${sku}`, base_unit: 'box' });
  expect(res.status).toBe(201);
  return res.body.data.id as string;
};
const add = (itemId: string, barcode: string) =>
  request(app).post(`/api/v1/catalog/items/${itemId}/barcodes`).set(bearer(token)).set('Accept-Language', 'en').send({ barcode });
const scan = (code: string) => request(app).get('/api/v1/catalog/barcodes').query({ code }).set(bearer(token));
const rowsOf = (barcode: string) => prisma.catalogItemBarcode.findMany({ where: { organization_id: ctx.organizationId, barcode } });
const auditsOf = (id: string) => prisma.auditLog.count({ where: { entity_type: 'catalog_item_barcode', entity_id: id } });

/** Runs the second add through the route while the first is still uncommitted, then ends the first and answers with both. */
const overlap = async (barcode: string, firstItem: string, secondItem: string, end: 'commit' | 'rollback' = 'commit') => {
  let release = () => {};
  let holding = () => {};
  const mayEnd = new Promise<void>((resolve) => { release = resolve; });
  const held = new Promise<void>((resolve) => { holding = resolve; });
  const first = prisma.$transaction(async (tx) => {
    const row = await addBarcode(tx, { organizationId: ctx.organizationId, catalogItemId: firstItem, barcode, actorId: ctx.userId });
    holding();
    await mayEnd;
    if (end === 'rollback') throw new Error('the first add gave up');
    return row;
  }, { timeout: 15_000 }).catch((error: Error) => { if (end === 'commit') throw error; return null; });
  try {
    await Promise.race([held, first]);
    const second = add(secondItem, barcode).then((res) => res);
    await waitFor(async () => {
      const [row] = await prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      return row!.waiting > 0;
    }, { what: 'the second add to wait on the first', timeoutMs: 10_000, intervalMs: 20 });
    release();
    return { first: await first, second: await second };
  } finally {
    release();
  }
};

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  token = await loginAs(app);
  gloves = await newItem('GLOVES');
  masks = await newItem('MASKS');
});
afterAll(disconnectDb);

describe('two adds of one new barcode that overlap (#746)', () => {
  it('tells the second desk the barcode belongs to another item, not that there was a conflict', async () => {
    const { first, second } = await overlap('746-other', gloves, masks);

    expect(second.status).toBe(409);
    expect(second.body.message).toBe(TAKEN);
    expect(await rowsOf('746-other')).toEqual([expect.objectContaining({ id: first!.id, catalog_item_id: gloves })]);
  });

  it('answers the second add of the same item with the row that won, once in the table and once in the audit', async () => {
    const { first, second } = await overlap('746-same', gloves, gloves);

    expect(second.status).toBe(201);
    expect(second.body.data).toMatchObject({ id: first!.id, catalog_item_id: gloves, barcode: '746-same' });
    expect(await rowsOf('746-same')).toHaveLength(1);
    expect(await auditsOf(first!.id)).toBe(1);
  });

  it('gives the barcode to the second add when the first one never commits', async () => {
    const { second } = await overlap('746-rollback', gloves, masks, 'rollback');

    expect(second.status).toBe(201);
    expect(await rowsOf('746-rollback')).toEqual([expect.objectContaining({ id: second.body.data.id, catalog_item_id: masks })]);
    expect(await auditsOf(second.body.data.id)).toBe(1);
  });
});

describe('what the rule answers when the insert reports the barcode was taken (unit)', () => {
  /** A transaction whose first look finds nothing and whose insert is refused: the moment between the two reads, with no database in it. */
  const lostTo = (winner: { id: string; catalog_item_id: string; barcode: string }) => {
    const audit = jest.fn();
    const findBarcode = jest.fn().mockResolvedValueOnce(null).mockResolvedValue(winner);
    const tx = {
      catalogItem: { findFirst: jest.fn().mockResolvedValue({ id: 'mine' }) },
      catalogItemBarcode: { findFirst: findBarcode, createManyAndReturn: jest.fn().mockResolvedValue([]) },
      auditLog: { create: audit, createMany: audit },
    } as unknown as Prisma.TransactionClient;
    return { tx, audit };
  };
  const input = { organizationId: 'org', catalogItemId: 'mine', barcode: '1', actorId: 'user' };

  it('refuses by name when the winner is another item', async () => {
    const { tx, audit } = lostTo({ id: 'row', catalog_item_id: 'theirs', barcode: '1' });
    await expect(addBarcode(tx, input)).rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.barcode_taken' });
    expect(audit).not.toHaveBeenCalled();
  });

  it('answers the winning row, and records nothing, when the winner is the same item', async () => {
    const winner = { id: 'row', catalog_item_id: 'mine', barcode: '1' };
    const { tx, audit } = lostTo(winner);
    await expect(addBarcode(tx, input)).resolves.toEqual(winner);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe('the scanner path end to end, with nobody racing (smoke)', () => {
  it('adds a barcode, resolves the scan to its item, accepts the repeat and refuses the other item', async () => {
    const added = await add(gloves, '746-smoke');
    expect(added.status).toBe(201);
    expect(added.body.data).toMatchObject({ organization_id: ctx.organizationId, catalog_item_id: gloves, barcode: '746-smoke' });

    const scanned = await scan('746-smoke');
    expect(scanned.status).toBe(200);
    expect(scanned.body.data).toMatchObject({ id: gloves, sku: 'GLOVES' });

    const repeated = await add(gloves, '746-smoke');
    expect(repeated.status).toBe(201);
    expect(repeated.body.data.id).toBe(added.body.data.id);

    const other = await add(masks, '746-smoke');
    expect(other.status).toBe(409);
    expect(other.body.message).toBe(TAKEN);
  });
});
