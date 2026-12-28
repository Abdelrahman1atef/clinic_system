import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, receiveStock, recordStockMovement, reconcileStockAllocations } from '../../src/modules/accounting/costs.service';
import * as warehouse from '../../src/modules/warehouse/warehouse.service';

/**
 * 079 WP-16 T100-02 and T101-01 (G58, FR-061, INV-01): a location's stock is a view of the branch balance, never a second balance that can drift.
 *
 * T100-02 built the model and the measurement: the allocations under a balance must add up to that balance's quantity, and a difference is reported
 * with the rows named rather than written away. T101-01 makes the writes that keep it true - a receipt lands on the shelf it names, a consumption
 * leaves the shelf it names, and both happen in the transaction that moves the balance, so the sum is never wrong between two commits.
 *
 * The valuation is not part of the sum: an allocation carries quantity only, so it cannot disagree with the balance about money (master §14.2).
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const meta = { ip_address: '127.0.0.1', user_agent: 'test' };

const makeClinic = async (name: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', timezone: 'Africa/Cairo', name } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const owner = await prisma.user.create({ data: {
    organization_id: organization.id, branch_id: branch.id,
    email: `${name.replace(/\s+/g, '-').toLowerCase()}@test.clinic`,
    password_hash: 'not-a-real-hash', first_name: 'Owner', last_name: 'User',
  } });
  return { organization, branch, owner };
};

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

/** A clinic with a book, one item, a supplier and two shelves, ready for a receipt that says where the stock goes. */
const clinic = async (name: string) => {
  const { organization, branch, owner } = await makeClinic(name);
  const actor = { id: owner.id, organization_id: organization.id };
  const item = await asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));
  const supplier = await asClinic(organization.id, (tx) =>
    createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
  // Through the real service, inside the clinic's own request context: the warehouse module reads with the application client, so a call without the
  // organisation set is answered `branch_not_found` rather than by the branch it was given.
  const store = await asClinic(organization.id, () => warehouse.create({ branch_id: branch.id, code: 'MAIN', name: 'Main store' }, actor, meta));
  const shelf = await asClinic(organization.id, () => warehouse.createLocation({ warehouse_id: store.id, code: 'A1', name: 'Aisle 1' }, actor, meta));
  const second = await asClinic(organization.id, () => warehouse.createLocation({ warehouse_id: store.id, code: 'A2', name: 'Aisle 2' }, actor, meta));
  const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });

  const receive = (quantity_milli: string, storage_location_id?: string, key = 'R-1') => asClinic(organization.id, (tx) => receiveStock(tx, {
    organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
    body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: key, received_on: '2026-12-01',
      lines: [{ item_id: item.id, quantity_milli, unit_cost_minor: '1500', ...(storage_location_id ? { storage_location_id } : {}) }] },
  }));
  const move = (kind: 'consumption' | 'write_down' | 'transfer', quantity_milli: string, storage_location_id?: string, extra: { target_branch_id?: string; target_storage_location_id?: string } = {}) =>
    asClinic(organization.id, (tx) => recordStockMovement(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `movement-${kind}-${quantity_milli}`,
      body: { branch_id: branch.id, movement_kind: kind, effective_day: '2026-12-02', reason: 'test',
        ...extra,
        lines: [{ item_id: item.id, quantity_milli, ...(storage_location_id ? { storage_location_id } : {}) }] },
    }));
  const allocatedAt = async (storage_location_id: string) => (await prisma.accountingStockAllocation.findFirst({
    where: { organization_id: organization.id, item_id: item.id, storage_location_id }, select: { quantity_milli: true } }))?.quantity_milli ?? 0n;
  const reconcile = () => asClinic(organization.id, (tx) => reconcileStockAllocations(tx, organization.id));

  return { organization, branch, owner, item, supplier, store, shelf, second, book, receive, move, allocatedAt, reconcile };
};

describe('the allocation detail against the branch balance (079 WP-16 T100-02)', () => {
  it('reports a difference with the rows named, and writes no adjusting row', async () => {
    const c = await clinic('Allocation short clinic');
    await c.receive('5000', c.shelf.id);
    // A row nobody's write path produced: the measurement has to see it and report it, not explain it away.
    await prisma.accountingStockAllocation.updateMany({ where: { organization_id: c.organization.id, storage_location_id: c.shelf.id },
      data: { quantity_milli: 4000n } });
    const before = await prisma.accountingStockAllocation.count({ where: { organization_id: c.organization.id } });

    const report = await c.reconcile();

    expect(report.checked).toBe(1);
    expect(report.balanced).toBe(0);
    // 079 T102-01: the row also carries what is held and which finding it is - nothing is held here, so the finding is the allocation alone.
    expect(report.differences).toEqual([{
      item_id: c.item.id, branch_id: c.branch.id, balance_milli: '5000', allocated_milli: '4000', held_milli: '0',
      difference_milli: '1000', excess_held_milli: '0', finding: 'allocation',
    }]);
    // The finding is the report. A row written to make the sum come out would be the cover-up this query exists to catch.
    expect(await prisma.accountingStockAllocation.count({ where: { organization_id: c.organization.id } })).toBe(before);
  });

  it('is scoped to the caller\'s clinic: another clinic\'s allocations are not in its report', async () => {
    const mine = await clinic('Allocation scoped clinic');
    const other = await clinic('Allocation other clinic');
    await mine.receive('1000', mine.shelf.id);
    await other.receive('9000', other.shelf.id);

    const report = await mine.reconcile();

    expect(report.checked).toBe(1);
    expect(report.differences).toEqual([]);
    expect(await mine.allocatedAt(mine.shelf.id)).toBe(1000n);
  });
});

describe('the writes that keep it true (079 WP-16 T101-01)', () => {
  it('a receipt lands on the shelf it names, and the detail agrees with the balance in the same transaction', async () => {
    const c = await clinic('Receipt to a shelf');
    await c.receive('5000', c.shelf.id);

    expect(await c.allocatedAt(c.shelf.id)).toBe(5000n);
    expect(await c.allocatedAt(c.second.id)).toBe(0n);
    expect(await c.reconcile()).toEqual({ checked: 1, balanced: 1, differences: [] });
  });

  it('a receipt that names no shelf lands on the branch\'s default, so the sum holds for a caller that never heard of locations', async () => {
    const c = await clinic('Receipt with no shelf');
    await c.receive('2500');

    const rows = await prisma.accountingStockAllocation.findMany({ where: { organization_id: c.organization.id }, select: { quantity_milli: true } });
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity_milli).toBe(2500n);
    expect(await c.reconcile()).toEqual({ checked: 1, balanced: 1, differences: [] });
  });

  it('a consumption takes from the shelf it names, and both the balance and the detail move', async () => {
    const c = await clinic('Consumption from a shelf');
    await c.receive('5000', c.shelf.id);

    await c.move('consumption', '2000', c.shelf.id);

    expect(await c.allocatedAt(c.shelf.id)).toBe(3000n);
    expect(await c.reconcile()).toEqual({ checked: 1, balanced: 1, differences: [] });
  });

  it('a transfer leaves one shelf and arrives on the other, and the two branches\' balances still agree with their detail', async () => {
    const c = await clinic('Transfer between shelves');
    const target = await prisma.branch.create({ data: { organization_id: c.organization.id, name: 'Second', code: 'B2' } });
    const targetStore = await asClinic(c.organization.id, () => warehouse.create({ branch_id: target.id, code: 'MAIN', name: 'Main store' },
      { id: c.owner.id, organization_id: c.organization.id }, meta));
    const targetShelf = await asClinic(c.organization.id, () => warehouse.createLocation({ warehouse_id: targetStore.id, code: 'B1', name: 'Aisle 1' },
      { id: c.owner.id, organization_id: c.organization.id }, meta));
    await c.receive('4000', c.shelf.id);

    await c.move('transfer', '1500', c.shelf.id, { target_branch_id: target.id, target_storage_location_id: targetShelf.id });

    expect(await c.allocatedAt(c.shelf.id)).toBe(2500n);
    expect(await c.allocatedAt(targetShelf.id)).toBe(1500n);
    const report = await c.reconcile();
    expect(report.checked).toBe(2);
    expect(report.balanced).toBe(2);
    expect(report.differences).toEqual([]);
  });

  it('refuses a shelf of another branch as a field failure, rather than putting stock on it', async () => {
    const c = await clinic('Wrong branch shelf');
    const other = await prisma.branch.create({ data: { organization_id: c.organization.id, name: 'Other', code: 'B3' } });
    const otherStore = await asClinic(c.organization.id, () => warehouse.create({ branch_id: other.id, code: 'MAIN', name: 'Other store' },
      { id: c.owner.id, organization_id: c.organization.id }, meta));
    const otherShelf = await asClinic(c.organization.id, () => warehouse.createLocation({ warehouse_id: otherStore.id, code: 'C1', name: 'Elsewhere' },
      { id: c.owner.id, organization_id: c.organization.id }, meta));

    await expect(c.receive('1000', otherShelf.id)).rejects.toMatchObject({ status: 400,
      details: [{ field: 'storage_location_id', key: 'accounting.storage_location_wrong_branch' }] });
    // Nothing was written: the refusal is in the transaction that would have written the receipt.
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: c.organization.id } })).toBe(0);
  });

  it('refuses to take more than the shelf holds, which is what keeps the sum from going negative', async () => {
    const c = await clinic('Over-consumption');
    // The branch holds enough and this shelf does not: 2000 in total, 1000 of it on A1. The balance check passes and the shelf check is what stops
    // it, which is the case that would otherwise write the detail negative while the balance looked healthy.
    await c.receive('1000', c.shelf.id, 'R-1');
    await c.receive('1000', c.second.id, 'R-2');

    await expect(c.move('consumption', '1500', c.shelf.id))
      .rejects.toMatchObject({ status: 409, messageKey: 'accounting.storage_location_insufficient' });
    expect(await c.allocatedAt(c.shelf.id)).toBe(1000n);
    expect(await c.reconcile()).toEqual({ checked: 1, balanced: 1, differences: [] });
  });

  it('leaves the detail alone for a write-down, which changes value and not quantity', async () => {
    const c = await clinic('Write-down');
    await c.receive('3000', c.shelf.id);

    await c.move('write_down', '3000', c.shelf.id);

    expect(await c.allocatedAt(c.shelf.id)).toBe(3000n);
    expect(await c.reconcile()).toEqual({ checked: 1, balanced: 1, differences: [] });
  });
});

/** The transaction with every read and write of a shelf or its store written down, so a case can say how many a write made. */
const countingShelves = (tx: Prisma.TransactionClient) => {
  const calls: string[] = [];
  const watched = (model: string, delegate: object) => new Proxy(delegate, {
    get: (target, operation) => {
      const call = Reflect.get(target, operation) as unknown;
      if (typeof call !== 'function') return call;
      return (...args: unknown[]) => { calls.push(`${model}.${String(operation)}`); return Reflect.apply(call, target, args); };
    },
  });
  const counted = new Proxy(tx, {
    get: (target, name) => {
      const value = Reflect.get(target, name) as unknown;
      if (name === 'storageLocation' || name === 'warehouse') return watched(name, value as object);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { tx: counted, calls };
};

describe('a receipt asks where its lines land once, not once per line (#863)', () => {
  type Clinic = Awaited<ReturnType<typeof clinic>>;
  const receiveLines = (c: Clinic, key: string, shelves: Array<string | undefined>) => asClinic(c.organization.id, async (tx) => {
    const counted = countingShelves(tx);
    const receipt = await receiveStock(counted.tx, {
      organizationId: c.organization.id, actorId: c.owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: c.supplier.id, branch_id: c.branch.id, receipt_number: key, received_on: '2026-12-01',
        lines: shelves.map((storage_location_id) => ({ item_id: c.item.id, quantity_milli: '1000', unit_cost_minor: '1500', ...(storage_location_id ? { storage_location_id } : {}) })) },
    });
    return { receipt, calls: counted.calls };
  });

  it('reads the shelves as often for 200 lines as for one, whether the lines name a shelf or leave it to the branch', async () => {
    const c = await clinic('Long receipt');
    const one = await receiveLines(c, 'ONE', [undefined]);
    const many = await receiveLines(c, 'MANY', Array<undefined>(200).fill(undefined));
    // The control: a count of nothing would agree with itself whatever the code did.
    expect(one.calls.length).toBeGreaterThan(0);
    expect(many.calls).toEqual(one.calls);

    const named = await receiveLines(c, 'NAMED', Array.from({ length: 200 }, (_, index) => (index % 2 ? c.shelf.id : c.second.id)));
    expect(named.calls).toEqual(['storageLocation.findMany']);
    expect(await c.allocatedAt(c.second.id)).toBe(100_000n);
    expect(await c.reconcile()).toEqual({ checked: 1, balanced: 1, differences: [] });
  });

  it('puts each line where it says, when some name a shelf, one spells it in capitals and some name none', async () => {
    const c = await clinic('Mixed receipt');
    await receiveLines(c, 'MIXED', [c.shelf.id, c.shelf.id.toUpperCase(), c.second.id, undefined]);

    const rows = await prisma.accountingStockAllocation.findMany({ where: { organization_id: c.organization.id }, select: { quantity_milli: true } });
    expect(rows.reduce((sum, row) => sum + row.quantity_milli, 0n)).toBe(4000n);
    expect(await c.allocatedAt(c.shelf.id)).toBeGreaterThanOrEqual(2000n);
    expect(await c.allocatedAt(c.second.id)).toBeGreaterThanOrEqual(1000n);
    expect(await c.reconcile()).toEqual({ checked: 1, balanced: 1, differences: [] });
  });

  it('refuses the whole receipt when only its last line names a shelf that is not there, and stores none of it', async () => {
    const c = await clinic('One bad line');
    await expect(receiveLines(c, 'BAD', [c.shelf.id, undefined, '00000000-0000-4000-8000-000000000000'])).rejects.toMatchObject({
      details: [{ field: 'storage_location_id', key: 'accounting.storage_location_not_found' }] });
    expect(await prisma.accountingStockReceipt.count({ where: { organization_id: c.organization.id } })).toBe(0);
    expect(await c.allocatedAt(c.shelf.id)).toBe(0n);
  });
});

describe('a retry is the same request only when it names the same shelf', () => {
  const conflict = { status: 409, messageKey: 'accounting.idempotency_conflict' };

  it('replays a receipt to the same shelf and refuses the same key for another one, which used to be answered as done', async () => {
    const c = await clinic('Receipt retried');
    await c.receive('1000', c.shelf.id, 'RETRY');

    expect(await c.receive('1000', c.shelf.id, 'RETRY')).toMatchObject({ replayed: true });
    await expect(c.receive('1000', c.second.id, 'RETRY')).rejects.toMatchObject(conflict);
    await expect(c.receive('1000', undefined, 'RETRY')).rejects.toMatchObject(conflict);
    expect(await c.allocatedAt(c.shelf.id)).toBe(1000n);
    expect(await c.allocatedAt(c.second.id)).toBe(0n);
  });

  it('holds a movement to the shelf it leaves and a transfer to the shelf it arrives on', async () => {
    const c = await clinic('Movement retried');
    await c.receive('5000', c.shelf.id);
    await c.move('consumption', '1000', c.shelf.id);
    expect(await c.move('consumption', '1000', c.shelf.id)).toMatchObject({ replayed: true });
    await expect(c.move('consumption', '1000', c.second.id)).rejects.toMatchObject(conflict);

    const target = await prisma.branch.create({ data: { organization_id: c.organization.id, name: 'Second', code: 'B2' } });
    const actor = { id: c.owner.id, organization_id: c.organization.id };
    const store = await asClinic(c.organization.id, () => warehouse.create({ branch_id: target.id, code: 'MAIN', name: 'Main store' }, actor, meta));
    const near = await asClinic(c.organization.id, () => warehouse.createLocation({ warehouse_id: store.id, code: 'B1', name: 'Near' }, actor, meta));
    const far = await asClinic(c.organization.id, () => warehouse.createLocation({ warehouse_id: store.id, code: 'B2', name: 'Far' }, actor, meta));
    const to = (shelf: string) => ({ target_branch_id: target.id, target_storage_location_id: shelf });
    await c.move('transfer', '2000', c.shelf.id, to(near.id));
    expect(await c.move('transfer', '2000', c.shelf.id, to(near.id))).toMatchObject({ replayed: true });
    await expect(c.move('transfer', '2000', c.shelf.id, to(far.id))).rejects.toMatchObject(conflict);
    expect(await c.allocatedAt(near.id)).toBe(2000n);
  });

  it('keeps the fingerprint of a receipt that names no shelf, so a retry that crosses an update is still a retry', async () => {
    const c = await clinic('Fingerprint');
    await c.receive('1000', undefined, 'OLD');
    const before = { supplier_id: c.supplier.id, branch_id: c.branch.id, receipt_number: 'OLD', received_on: '2026-12-01',
      lines: [{ item_id: c.item.id, quantity_milli: '1000', unit_cost_minor: '1500', lot_number: null, expires_on: null }] };
    const stored = await prisma.accountingStockReceipt.findFirstOrThrow({ where: { organization_id: c.organization.id }, select: { request_hash: true } });
    expect(stored.request_hash).toBe(createHash('sha256').update(JSON.stringify(before)).digest('hex'));
  });
});
