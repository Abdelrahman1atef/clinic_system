import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, listStockBalances, receiveStock } from '../../src/modules/accounting/costs.service';
import { activateAccountingBook } from '../../src/modules/accounting/opening.service';
import { openLocalBook } from '../../src/modules/accounting/local-book.service';
import { prepareBookSetup } from '../../src/modules/accounting/book-setup.service';
import { STARTER_CHART } from '../../src/modules/accounting/starter-chart';

/**
 * 079 WP-15 T122-02 (#632): stock kept before the book was activated is part of the book's one opening.
 *
 * #624 made the state reachable on purpose - a clinic that bought inventory and not bookkeeping keeps stock against a book row with no
 * chart and no activation - and asserted that nothing posts retroactively. What that left was a clinic whose stock screen shows stock
 * its first balance sheet would not know about. The opening carries it: inventory debited, opening-balance equity credited, one item per
 * stock balance reconciling the two, per branch.
 *
 * What these cases are for, in the order they matter:
 *
 *  - **the stock is in the opening at all**, valued from the balances the stock screen reads, and the balances themselves do not move;
 *  - **each branch opens on its own lines**, because a balance is per branch and the ledger dimensions by branch;
 *  - **the clinic cannot count it twice** - an inventory line entered by hand beside stock on hand is refused, not posted;
 *  - **the opening is still one event that replays**, so a second activation returns the same journal instead of a second one;
 *  - **a clinic with no stock opens exactly as before**, with no inventory line invented for it.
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

/** A clinic that kept stock before it had bookkeeping: one item, one receipt, no chart and no activation. */
const clinicWithStock = async (name: string, quantity = '4000', unitCost = '1500') => {
  const { organization, branch, owner } = await makeClinic(name);
  const item = await asClinic(organization.id, (tx) =>
    createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE-M', name: 'Gloves, medium', unit: 'box' }));
  const supplier = await asClinic(organization.id, (tx) =>
    createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Dental supply' }));
  await asClinic(organization.id, (tx) => receiveStock(tx, {
    organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-${item.id}`,
    body: { supplier_id: supplier.id, branch_id: branch.id, receipt_number: 'R-1', received_on: day,
      lines: [{ item_id: item.id, quantity_milli: quantity, unit_cost_minor: unitCost }] },
  }));
  return { organization, branch, owner, item, supplier };
};

const accountsOf = async (organizationId: string, bookId: string) => {
  const accounts = await prisma.accountingAccount.findMany({
    where: { organization_id: organizationId, book_id: bookId }, select: { id: true, source_mapping: true },
  });
  return {
    inventory: accounts.find((account) => account.source_mapping === 'inventory')!.id,
    equity: accounts.find((account) => account.source_mapping === 'opening_equity')!.id,
  };
};

describe('the stock kept before the book (079 WP-15 T122-02)', () => {
  it('is carried into the opening, and the balances it came from do not move', async () => {
    const { organization, owner } = await clinicWithStock('Stock opening clinic');
    const before = await asClinic(organization.id, (tx) => listStockBalances(tx, organization.id));

    const opened = await asClinic(organization.id, (tx) => openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));
    expect(opened.activated).toBe(true);

    const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });
    const { inventory, equity } = await accountsOf(organization.id, book.id);
    // 4000 milli at 1500 minor each is 6000 minor: the value the stock screen shows is the value the ledger opens with.
    const lines = await prisma.accountingJournalLine.findMany({
      where: { organization_id: organization.id, book_id: book.id },
      select: { account_id: true, debit_minor: true, credit_minor: true },
    });
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: inventory, debit_minor: 6000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: equity, debit_minor: 0n, credit_minor: 6000n }),
    ]));
    expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id, book_id: book.id } })).toBe(1);

    // The opening states the position; it does not re-price or re-post the stock that produced it.
    expect(await asClinic(organization.id, (tx) => listStockBalances(tx, organization.id))).toEqual(before);
  });

  it('opens each branch on its own pair of lines', async () => {
    const { organization, owner, item, supplier, branch } = await clinicWithStock('Stock opening branches clinic');
    const second = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Second', code: 'SECOND' } });
    await asClinic(organization.id, (tx) => receiveStock(tx, {
      organizationId: organization.id, actorId: owner.id, idempotencyKey: `receipt-second-${item.id}`,
      body: { supplier_id: supplier.id, branch_id: second.id, receipt_number: 'R-2', received_on: day,
        lines: [{ item_id: item.id, quantity_milli: '2000', unit_cost_minor: '1500' }] },
    }));

    await asClinic(organization.id, (tx) => openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));
    const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });
    const { inventory, equity } = await accountsOf(organization.id, book.id);
    const lines = await prisma.accountingJournalLine.findMany({
      where: { organization_id: organization.id, book_id: book.id },
      select: { account_id: true, branch_id: true, debit_minor: true, credit_minor: true },
      orderBy: [{ branch_id: 'asc' }],
    });
    // 6000 in the first branch and 3000 in the second, each balanced on its own: no line spans two branches.
    expect(lines).toHaveLength(4);
    for (const branchId of [branch.id, second.id]) {
      const debit = lines.filter((line) => line.account_id === inventory && line.branch_id === branchId)
        .reduce((sum, line) => sum + line.debit_minor, 0n);
      const credit = lines.filter((line) => line.account_id === equity && line.branch_id === branchId)
        .reduce((sum, line) => sum + line.credit_minor, 0n);
      expect(debit).toBeGreaterThan(0n);
      expect(credit).toBe(debit);
    }
    expect(lines.filter((line) => line.account_id === inventory).reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(9000n);
  });

  it('refuses an inventory line the clinic also entered by hand', async () => {
    const { organization, owner } = await clinicWithStock('Stock opening double clinic');
    const book = await asClinic(organization.id, (tx) => prepareBookSetup(tx, organization.id, owner.id, {
      cutover_day: day, fiscal_start_month: 1, stock_method: 'moving_average', accounts: [...STARTER_CHART],
    }));
    const { inventory, equity } = await accountsOf(organization.id, book.id);
    const branch = await prisma.branch.findFirstOrThrow({ where: { organization_id: organization.id } });

    // Posting both would count the same gloves twice: the hand-entered line and the balances behind it.
    await expect(asClinic(organization.id, (tx) => activateAccountingBook(tx, {
      organizationId: organization.id, bookId: book.id, actorId: owner.id,
      lines: [
        { accountId: inventory, branchId: branch.id, debitMinor: 6000n, creditMinor: 0n },
        { accountId: equity, branchId: branch.id, debitMinor: 0n, creditMinor: 6000n },
      ],
      items: [],
    }))).rejects.toMatchObject({ status: 409, messageKey: 'accounting.stock_opening_already_entered' });
  });

  it('replays the same opening instead of posting a second journal', async () => {
    const { organization, owner } = await clinicWithStock('Stock opening replay clinic');
    const opened = await asClinic(organization.id, (tx) => openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));
    expect(opened.activated).toBe(true);
    const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });

    // The setup screen retrying after a successful opening: the stock has not moved, and neither has the opening.
    const replay = await asClinic(organization.id, (tx) => activateAccountingBook(tx, {
      organizationId: organization.id, bookId: book.id, actorId: owner.id, lines: [], items: [],
    }));
    const journals = await prisma.accountingJournal.findMany({ where: { organization_id: organization.id, book_id: book.id } });
    expect(replay.replayed).toBe(true);
    expect(journals).toHaveLength(1);
    expect(replay.journalId).toBe(journals[0].id);
  });

  it('opens a clinic with no stock exactly as before', async () => {
    const { organization, owner } = await makeClinic('Stock opening empty clinic');
    const opened = await asClinic(organization.id, (tx) => openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));
    expect(opened.activated).toBe(true);
    const book = await prisma.accountingBook.findUniqueOrThrow({ where: { organization_id: organization.id } });
    const { inventory } = await accountsOf(organization.id, book.id);
    expect(await prisma.accountingJournalLine.count({
      where: { organization_id: organization.id, book_id: book.id, account_id: inventory },
    })).toBe(0);
  });
});
