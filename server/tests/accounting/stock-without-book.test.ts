import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import {
  createStockItem, createSupplier, listStockBalances, listStockItems, listStockMovements, listSupplierBills, receiveStock, recordStockMovement,
} from '../../src/modules/accounting/costs.service';
import { openLocalBook } from '../../src/modules/accounting/local-book.service';
import { prepareBookSetup } from '../../src/modules/accounting/book-setup.service';
import { STARTER_CHART } from '../../src/modules/accounting/starter-chart';

/**
 * 079 WP-15 T098-02 (COMM-04, INV-12), OD-20 decided 2026-12-24: stock belongs to the clinic's one book, and a clinic that bought
 * inventory and not bookkeeping is the normal customer for it.
 *
 * **The first version of this file proved the wrong thing** (#624 review): it activated the book by writing `activated_at` into the
 * database, so it never ran either real path - and both were broken. `openLocalBook` saw a row, concluded the setup had been done, and
 * activated a book with no chart of accounts; `prepareBookSetup` saw a row, compared an empty chart against the requested one, and
 * refused. A test that does the setup by hand passes while the product cannot do it. This file now drives the real paths:
 *
 *  - stock creates the row the clinic needs, un-activated and **with no chart of accounts**, which is the marker that it is not an
 *    initialised book;
 *  - **the install path** (`openLocalBook`) completes that book - chart, then activation - and leaves the stock figures untouched;
 *  - **the accounting setup path** (`prepareBookSetup`) completes it rather than refusing;
 *  - **a read with no book returns empty and writes nothing**: a GET must never create a record;
 *  - **two writes racing on a fresh clinic** leave one row, not a duplicate-key failure in a clinic's face.
 *
 * Needs the database; the sandbox this was written in has none, so the shards are its proof.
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
  it('creates the book row stock needs, un-activated and with no chart of accounts', async () => {
    const { organization, owner } = await makeClinic('Stock only clinic');
    expect(await prisma.accountingBook.count({ where: { organization_id: organization.id } })).toBe(0);

    await asClinic(organization.id, (tx) =>
      createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));

    const book = await prisma.accountingBook.findUnique({ where: { organization_id: organization.id } });
    expect(book?.activated_at).toBeNull();
    expect(book?.currency).toBe('EGP');
    // The marker that this is not an initialised book: the chart is what the setup creates, and it is not here.
    expect(await prisma.accountingAccount.count({ where: { organization_id: organization.id } })).toBe(0);
  });

  it('is completed by the install path rather than activated as it stands', async () => {
    const { organization, branch, owner } = await makeClinic('Stock then install clinic');
    const item = await asClinic(organization.id, (tx) =>
      createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'BIB-1', name: 'Bib', unit: 'pack' }));
    const supplier = await asClinic(organization.id, (tx) =>
      createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
    await asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${item.id}`,
      body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: 'R-1', received_on: day,
        lines: [{ item_id: item.id, quantity_milli: '4000', unit_cost_minor: '1500' }] },
    }));
    const before = await asClinic(organization.id, (tx) => listStockBalances(tx, organization.id));

    // The real install path, not a hand-written `activated_at`.
    const opened = await asClinic(organization.id, (tx) =>
      openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));

    expect(opened.activated).toBe(true);
    const book = await prisma.accountingBook.findUnique({ where: { organization_id: organization.id } });
    expect(book?.activated_at).not.toBeNull();
    // Activated WITH a chart: the defect this case exists for is a book that looks initialised and posts nowhere.
    expect(await prisma.accountingAccount.count({ where: { organization_id: organization.id, book_id: book!.id } }))
      .toBe(STARTER_CHART.length);
    // And the stock written before the clinic bought bookkeeping is unchanged, with nothing posted retroactively.
    const after = await asClinic(organization.id, (tx) => listStockBalances(tx, organization.id));
    expect(after).toEqual(before);
    // Activation writes the book's own opening event (`source_kind: 'book'`, `event_kind: 'opening'`, zero lines here), and that is the
    // only source event there is: the stock received while the book was not activated captured nothing and is not posted retroactively.
    // Asserting a bare count of 0 was wrong - it counted the opening too (#624, first run of this suite).
    const events = await prisma.accountingSourceEvent.findMany({
      where: { organization_id: organization.id }, select: { source_kind: true, event_kind: true },
    });
    expect(events).toEqual([{ source_kind: 'book', event_kind: 'opening' }]);
  });

  it('is completed by the accounting setup path instead of being refused', async () => {
    const { organization, owner } = await makeClinic('Stock then setup clinic');
    await asClinic(organization.id, (tx) =>
      createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'MASK-1', name: 'Mask', unit: 'box' }));

    // The setup screen's own call. Before the fix this threw a conflict, because an empty chart never matches the requested one.
    await asClinic(organization.id, (tx) => prepareBookSetup(tx, organization.id, owner.id, {
      cutover_day: day, fiscal_start_month: 1, stock_method: 'moving_average', accounts: [...STARTER_CHART],
    }));

    const book = await prisma.accountingBook.findUnique({ where: { organization_id: organization.id } });
    expect(await prisma.accountingAccount.count({ where: { organization_id: organization.id, book_id: book!.id } }))
      .toBe(STARTER_CHART.length);
    // Setup prepares the book; activation is the opening step, so the book is still un-activated here.
    expect(book?.activated_at).toBeNull();
  });

  it('returns empty from a read without creating a book, because a GET must never write', async () => {
    const { organization } = await makeClinic('Stock read only clinic');
    const items = await asClinic(organization.id, (tx) => listStockItems(tx, organization.id));
    expect(items).toEqual([]);
    expect(await prisma.accountingBook.count({ where: { organization_id: organization.id } })).toBe(0);
  });

  // The client reads `items` (`client/src/api/accounting.ts:163`), so the two states must answer with the same envelope: a
  // no-book clinic whose movements come back under a different key is a broken list on the one screen this work exists for.
  it('answers the movements list with the same envelope whether or not a book exists', async () => {
    const { organization, owner } = await makeClinic('Stock envelope clinic');
    const empty = await asClinic(organization.id, (tx) => listStockMovements(tx, { organizationId: organization.id, skip: 0, take: 25 }));
    expect(Object.keys(empty).sort()).toEqual(['items', 'skip', 'take', 'total']);
    expect(empty.items).toEqual([]);

    await asClinic(organization.id, (tx) =>
      createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'ENV-1', name: 'Envelope', unit: 'box' }));
    const withBook = await asClinic(organization.id, (tx) => listStockMovements(tx, { organizationId: organization.id, skip: 0, take: 25 }));
    expect(Object.keys(withBook).sort()).toEqual(['items', 'skip', 'take', 'total']);
  });

  it('leaves one book when two stock writes race on a fresh clinic', async () => {
    const { organization, owner } = await makeClinic('Stock race clinic');
    const results = await Promise.allSettled([
      asClinic(organization.id, (tx) => createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'A-1', name: 'A', unit: 'box' })),
      asClinic(organization.id, (tx) => createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'B-1', name: 'B', unit: 'box' })),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await prisma.accountingBook.count({ where: { organization_id: organization.id } })).toBe(1);
    // Both writes landed, and both hang from the one book: the loser read the winner's row instead of failing or making its own.
    const items = await asClinic(organization.id, (tx) => listStockItems(tx, organization.id));
    expect(items.map((item) => item.sku).sort()).toEqual(['A-1', 'B-1']);
    const book = await prisma.accountingBook.findUnique({ where: { organization_id: organization.id } });
    const itemBooks = await prisma.accountingStockItem.findMany({ where: { organization_id: organization.id }, select: { book_id: true } });
    expect(itemBooks.map((item) => item.book_id)).toEqual([book!.id, book!.id]);
  });

  it('still refuses the accounting paths that need an activated book', async () => {
    const { organization } = await makeClinic('Stock only accounting refusal clinic');
    await expect(asClinic(organization.id, (tx) => listSupplierBills(tx, { organizationId: organization.id })))
      .rejects.toMatchObject({ status: 409, messageKey: 'accounting.book_not_activated' });
  });
});
