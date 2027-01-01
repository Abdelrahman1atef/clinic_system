import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, receiveStock, setStockItemLotTracking } from '../../src/modules/accounting/costs.service';

/**
 * 079 WP-16 T137-01 (#1232, G59): the clinic's own answer about lot tracking, and the default rule that must never overrule it.
 *
 * Two facts the flag has to keep apart: an item nobody has decided about, which follows the default (a receipt carrying both a batch number and an expiry turns
 * tracking on), and an item a clinic explicitly turned off, which a receipt must leave alone. `tracks_lots` alone cannot tell those apart, which is why the
 * choice is stored beside it.
 *
 * Every case asserts the state it is about before it acts on it - the choice, the flag, the lot count - so a refusal cannot be green because the item was in
 * some other state than the case assumed.
 *
 * Needs the database.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const LATER = '2099-06-30';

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
  const catalogItemId = (await prisma.accountingStockItem.findUniqueOrThrow({ where: { id: item.id },
    select: { catalog_item_id: true } })).catalog_item_id!;

  const receive = (quantity_milli: string, key: string, line: { lot_number?: string; expires_on?: string } = {}) =>
    asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${key}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: key, received_on: '2027-01-05',
        lines: [{ item_id: item.id, quantity_milli, unit_cost_minor: '1500',
          ...(line.lot_number ? { lot_number: line.lot_number } : {}), ...(line.expires_on ? { expires_on: line.expires_on } : {}) }] },
    }));
  /** The clinic's answer: true, false, or null for "no choice, follow the default". */
  const choose = (tracksLots: boolean | null) => asClinic(organization.id, (tx) => setStockItemLotTracking(tx, {
    organizationId: organization.id, actorId: owner.id, itemId: item.id, tracksLots }));
  /** The stored state, read straight from the catalogue row rather than from an answer. */
  const stateNow = async () => prisma.catalogItem.findUniqueOrThrow({ where: { organization_id_id: {
    organization_id: organization.id, id: catalogItemId } }, select: { tracks_lots: true, lot_tracking_choice: true } });
  const lots = () => prisma.accountingStockLot.count({ where: { organization_id: organization.id, item_id: item.id } });
  const receipts = () => prisma.accountingStockReceipt.count({ where: { organization_id: organization.id } });
  const catalogAudits = async () => (await prisma.auditLog.findMany({ where: { organization_id: organization.id, entity_type: 'catalog_item' },
    select: { action: true, description: true, changes: true } })).map((entry) => ({ ...entry,
    changes: entry.changes as Record<string, unknown> | null }));

  return { organization, branch, owner, item, supplier, book, receive, choose, stateNow, lots, receipts, catalogAudits };
};

describe('a batch and its date arrive together or not at all (079 WP-16 T137-01)', () => {
  it('refuses a line that names a lot number and no expiry, and writes nothing', async () => {
    const c = await clinic('Choice pair number only clinic');
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: null });

    await expect(c.receive('1000', 'R-1', { lot_number: 'SUP-HALF' })).rejects.toMatchObject({ status: 400,
      messageKey: 'errors.validation_error', details: [{ field: 'lines.0.expires_on', key: 'accounting.lot_pair_required' }] });

    // Nothing was written: no receipt, no lot, and the item is still undecided rather than having been dragged into tracking by a half-line.
    await expect(c.receipts()).resolves.toBe(0);
    await expect(c.lots()).resolves.toBe(0);
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: null });
  });

  it('refuses a line that names an expiry and no lot number, with the other field named', async () => {
    const c = await clinic('Choice pair expiry only clinic');

    await expect(c.receive('1000', 'R-1', { expires_on: LATER })).rejects.toMatchObject({ status: 400,
      details: [{ field: 'lines.0.lot_number', key: 'accounting.lot_pair_required' }] });
    await expect(c.receipts()).resolves.toBe(0);
  });
});

describe('an item nobody has decided about follows the default (079 WP-16 T137-01)', () => {
  it('turns tracking on when a receipt carries both fields, and records that the rule did it', async () => {
    const c = await clinic('Choice default on clinic');
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: null });

    await expect(c.receive('1000', 'R-1', { lot_number: 'SUP-BOTH', expires_on: LATER })).resolves.toMatchObject({ receipt_number: 'R-1' });

    // The rule turned the item on and left the choice unset: the state says "tracked, nobody decided", which is what lets a later explicit answer take over.
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: true, lot_tracking_choice: null });
    await expect(c.lots()).resolves.toBe(1);
    // And the audit trail says a rule did it, not a person - the marker the migration's backfill skips.
    const automatic = (await c.catalogAudits()).filter((entry) => entry.changes?.automatic === true);
    expect(automatic).toHaveLength(1);
    expect(automatic[0].description).toContain('automatically');
  });

  it('leaves the item untracked when the receipt carries neither field', async () => {
    const c = await clinic('Choice default off clinic');
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: null });

    await expect(c.receive('1000', 'R-1')).resolves.toMatchObject({ receipt_number: 'R-1' });

    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: null });
    await expect(c.lots()).resolves.toBe(0);
  });
});

describe('an explicit answer is never overwritten by the default (079 WP-16 T137-01)', () => {
  it('keeps a clinic that said off untracked when the supplier then delivers a batch', async () => {
    const c = await clinic('Choice explicit off clinic');
    // The premise: the clinic really has said off. The item is already untracked by default, so this is exactly the case a boolean could not record - the
    // choice is what makes it a decision rather than an absence.
    await expect(c.choose(false)).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: 'explicit_off' });
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: 'explicit_off' });

    await expect(c.receive('1000', 'R-1', { lot_number: 'SUP-BOTH', expires_on: LATER })).resolves.toMatchObject({ receipt_number: 'R-1' });

    // The receipt is accepted - both fields are there, so the pair rule is satisfied - and the clinic's answer stands: no lot, still untracked, still explicit.
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: 'explicit_off' });
    await expect(c.lots()).resolves.toBe(0);
    await expect(c.receipts()).resolves.toBe(1);
  });

  it('records an explicit off even when the value was already off', async () => {
    const c = await clinic('Choice explicit off no change clinic');
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: null });

    // The value does not move, and the decision is still stored - the case that used to write nothing at all.
    await expect(c.choose(false)).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: 'explicit_off' });
    const recorded = (await c.catalogAudits()).filter((entry) => Boolean(entry.changes?.lot_tracking_choice));
    expect(recorded).toHaveLength(1);
  });

  it('keeps a clinic that said on demanding its batch, and refuses a line without one', async () => {
    const c = await clinic('Choice explicit on clinic');
    await expect(c.choose(true)).resolves.toMatchObject({ tracks_lots: true, lot_tracking_choice: 'explicit_on' });
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: true, lot_tracking_choice: 'explicit_on' });

    await expect(c.receive('1000', 'R-1')).rejects.toMatchObject({ status: 400, details: [
      { field: 'lines.0.lot_number', key: 'accounting.lot_number_required' },
      { field: 'lines.0.expires_on', key: 'accounting.lot_expiry_required' }] });
    // The refusal changed nothing about the decision.
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: true, lot_tracking_choice: 'explicit_on' });
  });

  it('releases the pin when the choice is cleared, and the default can act again', async () => {
    const c = await clinic('Choice cleared clinic');
    await expect(c.choose(false)).resolves.toMatchObject({ lot_tracking_choice: 'explicit_off' });

    // Clearing is sent as null and leaves the value where it is: the item goes on being untracked until the rule next acts on it, which is what "no choice"
    // means rather than a quiet reset to some other state.
    await expect(c.choose(null)).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: null });
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: false, lot_tracking_choice: null });

    await expect(c.receive('1000', 'R-1', { lot_number: 'SUP-BOTH', expires_on: LATER })).resolves.toMatchObject({ receipt_number: 'R-1' });
    await expect(c.stateNow()).resolves.toMatchObject({ tracks_lots: true, lot_tracking_choice: null });
    await expect(c.lots()).resolves.toBe(1);
  });
});
