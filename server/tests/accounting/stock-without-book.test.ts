import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import {
  createStockItem, createSupplier, listStockBalances, listSupplierBills, receiveStock, recordStockMovement,
} from '../../src/modules/accounting/costs.service';

/**
 * 079 WP-15 T098-02 (COMM-04, INV-12), OD-20 decided 2026-12-24: stock belongs to the clinic's one book, and a clinic that bought
 * inventory and not bookkeeping is the normal customer for it, not the edge case.
 *
 * Before this case existed the capability was on paper only: the stock routes required the accounting permission and every function in
 * `costs.service.ts` opened with `activeBook()`, so an inventory-only clinic was refused twice over (#623). What this file pins:
 *
 *  - the operational path creates the one book row it needs, un-activated, with the clinic's own currency and timezone;
 *  - a receipt and a movement are recorded with **no ledger entry at all** while the book is not activated;
 *  - the accounting paths still refuse without an activated book, which is the half that must not be lost;
 *  - **activating the book later changes no stock figure and posts nothing retroactively** - the direction that is easy to get wrong
 *    and worse than the bug it would replace.
 *
 * Needs the database; the sandbox this was written in has none, so CI is its proof.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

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

const day = '2026-12-01';

describe('stock in a clinic that bought inventory and not bookkeeping (079 WP-15 T098-02)', () => {
  it('creates the one book row it needs, un-activated, with the clinic’s own currency and timezone', async () => {
    const { organization, owner } = await makeClinic('Stock only clinic');
    expect(await prisma.accountingBook.count({ where: { organization_id: organization.id } })).toBe(0);

    const item = await asClinic(organization.id, (tx) =>
      createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));

    expect(item.sku).toBe('GLOVE-M');
    const book = await prisma.accountingBook.findUnique({ where: { organization_id: organization.id } });
    expect(book).not.toBeNull();
    expect(book?.activated_at).toBeNull();
    expect(book?.currency).toBe('EGP');
    expect(book?.timezone).toBe('Africa/Cairo');
    // No chart of accounts: nothing about this row is a ledger until the clinic sets one up.
    expect(await prisma.accountingAccount.count({ where: { organization_id: organization.id } })).toBe(0);
  });

  it('records a receipt and a movement with no ledger entry, and the stock is there', async () => {
    const { organization, branch, owner } = await makeClinic('Stock only receipt clinic');
    const item = await asClinic(organization.id, (tx) =>
      createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'MASK-1', name: 'Mask', unit: 'box' }));
    const supplier = await asClinic(organization.id, (tx) =>
      createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));

    await asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${item.id}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: 'R-1', received_on: day,
        lines: [{ item_id: item.id, quantity_milli: '10000', unit_cost_minor: '2500' }] },
    }));

    await asClinic(organization.id, (tx) => recordStockMovement(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `movement-${item.id}`,
      body: { branch_id: branch.id, movement_kind: 'consumption', effective_day: day, reason: 'used in clinic',
        lines: [{ item_id: item.id, quantity_milli: '2000' }] },
    }));

    const balances = await asClinic(organization.id, (tx) => listStockBalances(tx, organization.id));
    expect(balances).toHaveLength(1);
    expect(balances[0].quantity_milli).toBe('8000');

    // The half that matters: nothing was captured for the ledger, because there is no activated book to post against.
    expect(await prisma.accountingSourceEvent.count({ where: { organization_id: organization.id } })).toBe(0);
  });

  it('still refuses the accounting paths that need an activated book', async () => {
    const { organization } = await makeClinic('Stock only accounting refusal clinic');
    await expect(asClinic(organization.id, (tx) => listSupplierBills(tx, { organizationId: organization.id })))
      .rejects.toMatchObject({ status: 409, messageKey: 'accounting.book_not_activated' });
  });

  it('changes no stock figure and posts nothing retroactively when the book is activated later', async () => {
    const { organization, branch, owner } = await makeClinic('Stock then accounting clinic');
    const item = await asClinic(organization.id, (tx) =>
      createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'BIB-1', name: 'Bib', unit: 'pack' }));
    const supplier = await asClinic(organization.id, (tx) =>
      createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-2', name: 'Second supplier' }));
    await asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${item.id}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: 'R-2', received_on: day,
        lines: [{ item_id: item.id, quantity_milli: '4000', unit_cost_minor: '1500' }] },
    }));
    const before = await asClinic(organization.id, (tx) => listStockBalances(tx, organization.id));

    // The clinic buys accounting afterwards. The row is the same row - organization_id is unique - so this is the ordinary activation.
    await prisma.accountingBook.update({ where: { organization_id: organization.id }, data: { activated_at: new Date() } });

    const after = await asClinic(organization.id, (tx) => listStockBalances(tx, organization.id));
    expect(after).toEqual(before);
    // Activation does not replay the stock that was written before it: no source event appears, and no journal is written.
    expect(await prisma.accountingSourceEvent.count({ where: { organization_id: organization.id } })).toBe(0);
  });
});
