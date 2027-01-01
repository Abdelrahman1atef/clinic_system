import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, listStockBalances, listStockItems, receiveStock, setStockItemShelfLife } from '../../src/modules/accounting/costs.service';

/**
 * 079 WP-16 T103-02 (#1052, G59, FR-062, FR-064): the clinic's own minimum remaining shelf life for an item.
 *
 * The rule is the clinic's, not the system's: an item with none behaves exactly as it did before this column existed, and a clinic opts in by naming a number of
 * days. When it has one, a receipt line is measured from the day the clinic received it to the batch's expiry - not from "today", which would make the same
 * receipt acceptable or not depending on when it was typed - and a line that cannot clear the rule is refused before anything is written.
 *
 * Every case asserts the rule is set where it is set, so a refusal cannot be green because the rule never took.
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

const clinic = async (name: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', timezone: 'Africa/Cairo', name } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const owner = await prisma.user.create({ data: {
    organization_id: organization.id, branch_id: branch.id,
    email: `${name.replace(/\s+/g, '-').toLowerCase()}-${randomUUID().slice(0, 8)}@test.clinic`,
    password_hash: 'not-a-real-hash', first_name: 'Owner', last_name: 'User',
  } });
  const item = await asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));
  const supplier = await asClinic(organization.id, (tx) =>
    createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
  const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });

  const setRule = (days: number | null) => asClinic(organization.id, (tx) => setStockItemShelfLife(tx, {
    organizationId: organization.id, actorId: owner.id, itemId: item.id, minShelfLifeDays: days }));
  const ruleNow = async () => (await prisma.catalogItem.findUniqueOrThrow({ where: { organization_id_id: {
    organization_id: organization.id, id: (await prisma.accountingStockItem.findUniqueOrThrow({ where: { id: item.id },
      select: { catalog_item_id: true } })).catalog_item_id! } }, select: { min_shelf_life_days: true } })).min_shelf_life_days;
  const receive = (quantity_milli: string, key: string,
    line: { lot_number?: string; expires_on?: string; received_on?: string } = {}) =>
    asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: key, received_on: line.received_on ?? '2027-01-01',
        lines: [{ item_id: item.id, quantity_milli, unit_cost_minor: '1500',
          ...(line.lot_number ? { lot_number: line.lot_number } : {}), ...(line.expires_on ? { expires_on: line.expires_on } : {}) }] },
    }));
  const balanceOf = async () => (await asClinic(organization.id, (tx) => listStockBalances(tx, organization.id))).find((row) => row.item_id === item.id);
  const itemRow = async () => (await asClinic(organization.id, (tx) => listStockItems(tx, organization.id))).find((row) => row.id === item.id);
  const receipts = () => prisma.accountingStockReceipt.count({ where: { organization_id: organization.id } });
  const lots = () => prisma.accountingStockLot.count({ where: { organization_id: organization.id, item_id: item.id } });

  return { organization, branch, owner, item, supplier, book, setRule, ruleNow, receive, balanceOf, itemRow, receipts, lots };
};

describe('an item with no rule is untouched (079 WP-16 T103-02)', () => {
  it('accepts a short-dated batch when the item has no minimum, and says so in the stock list', async () => {
    const c = await clinic('Shelf life no rule clinic');
    // The premise: the item really has no rule before this receipt, so the acceptance below is the absence of a rule rather than a rule that was met.
    await expect(c.ruleNow()).resolves.toBeNull();

    await c.receive('1000', 'R-1', { lot_number: 'SUP-SHORT', expires_on: '2027-01-20' });

    await expect(c.receipts()).resolves.toBe(1);
    await expect(c.itemRow()).resolves.toMatchObject({ min_shelf_life_days: null });
  });
});

describe('a rule refuses the batch that cannot meet it (079 WP-16 T103-02, FR-062)', () => {
  it('refuses a batch with less remaining shelf life than the item rule allows, and writes nothing', async () => {
    const c = await clinic('Shelf life refused clinic');
    await expect(c.setRule(180)).resolves.toMatchObject({ min_shelf_life_days: 180 });
    // The premise where it is created: the rule is on the catalogue row the receipt will read, not only in the answer above.
    await expect(c.ruleNow()).resolves.toBe(180);

    // Received 1 January, expiring 31 January: thirty days, against a rule of a hundred and eighty.
    await expect(c.receive('1000', 'R-1', { lot_number: 'SUP-SHORT', expires_on: '2027-01-31' })).rejects.toMatchObject({ status: 400,
      messageKey: 'errors.validation_error', details: [{ field: 'lines.0.expires_on', key: 'accounting.lot_shelf_life_short',
        min_shelf_life_days: 180, remaining_days: 30 }] });

    await expect(c.receipts()).resolves.toBe(0);
    await expect(c.lots()).resolves.toBe(0);
  });

  it('accepts a batch exactly at the rule and refuses the one a day under it', async () => {
    const c = await clinic('Shelf life boundary clinic');
    await expect(c.setRule(180)).resolves.toMatchObject({ min_shelf_life_days: 180 });
    await expect(c.ruleNow()).resolves.toBe(180);

    // 1 January to 30 June is 180 days exactly: the boundary the rule names, accepted rather than refused.
    await expect(c.receive('1000', 'R-1', { lot_number: 'SUP-AT', expires_on: '2027-06-30' })).resolves.toMatchObject({ receipt_number: 'R-1' });
    await expect(c.receipts()).resolves.toBe(1);

    // One day under: 29 June is 179 days, and the rule is a minimum rather than a suggestion.
    await expect(c.receive('1000', 'R-2', { lot_number: 'SUP-UNDER', expires_on: '2027-06-29' })).rejects.toMatchObject({ status: 400,
      details: [{ field: 'lines.0.expires_on', key: 'accounting.lot_shelf_life_short', remaining_days: 179 }] });
    await expect(c.receipts()).resolves.toBe(1);
  });

  it('refuses a line with no expiry at all, because a rule that cannot be measured is not met', async () => {
    const c = await clinic('Shelf life undated clinic');
    await expect(c.setRule(90)).resolves.toMatchObject({ min_shelf_life_days: 90 });
    await expect(c.ruleNow()).resolves.toBe(90);

    // The item is not tracked by lot, so the batch fields are optional in general - but this item has a rule, and the rule needs a date to be measured against.
    await expect(c.receive('1000', 'R-1')).rejects.toMatchObject({ status: 400,
      details: [{ field: 'lines.0.expires_on', key: 'accounting.lot_expiry_required' }] });
    await expect(c.receipts()).resolves.toBe(0);
  });

  it('measures from the day the clinic received it, not from the day the row was written', async () => {
    const c = await clinic('Shelf life received day clinic');
    await expect(c.setRule(180)).resolves.toMatchObject({ min_shelf_life_days: 180 });

    // The same expiry clears the rule against a receipt dated 1 January and fails it against one dated 1 April. That is the difference between a rule about
    // the batch and a rule about the clock on the wall: the receipt date is what the clinic recorded as the day it took the stock in.
    await expect(c.receive('1000', 'R-1', { lot_number: 'SUP-EARLY', expires_on: '2027-06-30', received_on: '2027-01-01' }))
      .resolves.toMatchObject({ receipt_number: 'R-1' });
    await expect(c.receive('1000', 'R-2', { lot_number: 'SUP-LATE', expires_on: '2027-06-30', received_on: '2027-04-01' }))
      .rejects.toMatchObject({ status: 400, details: [{ key: 'accounting.lot_shelf_life_short', remaining_days: 90 }] });
  });
});

describe('setting the rule changes what the next receipt must meet, not the stock already on the shelf (079 WP-16 T103-02)', () => {
  it('leaves stock received before the rule exactly as it was, and still issuable', async () => {
    const c = await clinic('Shelf life grandfathered clinic');
    await c.receive('5000', 'R-1');
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '5000', available_milli: '5000' });

    await expect(c.setRule(180)).resolves.toMatchObject({ min_shelf_life_days: 180 });
    await expect(c.ruleNow()).resolves.toBe(180);

    // The stock is untouched: no balance moved, no lot manufactured, and the quantity stays issuable. The rule is about what comes next.
    await expect(c.balanceOf()).resolves.toMatchObject({ quantity_milli: '5000', available_milli: '5000', untracked_milli: '5000' });
    await expect(c.lots()).resolves.toBe(0);
    await expect(c.receive('1000', 'R-2')).rejects.toMatchObject({ status: 400, details: [{ key: 'accounting.lot_expiry_required' }] });
  });

  it('clears the rule and stops measuring, and refuses a rule of zero', async () => {
    const c = await clinic('Shelf life cleared clinic');
    await expect(c.setRule(180)).resolves.toMatchObject({ min_shelf_life_days: 180 });
    await expect(c.receive('1000', 'R-1', { lot_number: 'SUP-SHORT', expires_on: '2027-01-31' })).rejects.toMatchObject({ status: 400 });

    // Clearing is a decision, sent as null rather than omitted, and after it the same batch is accepted again.
    await expect(c.setRule(null)).resolves.toMatchObject({ min_shelf_life_days: null });
    await expect(c.ruleNow()).resolves.toBeNull();
    await expect(c.receive('1000', 'R-2', { lot_number: 'SUP-SHORT', expires_on: '2027-01-31' })).resolves.toMatchObject({ receipt_number: 'R-2' });

    // Zero is not a minimum: it would accept a batch that expires today, which is what no rule already says.
    await expect(c.setRule(0)).rejects.toMatchObject({ status: 400, messageKey: 'errors.validation_error' });
    await expect(c.ruleNow()).resolves.toBeNull();
  });
});
