import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { openLocalBook } from '../../src/modules/accounting/local-book.service';
import { STARTER_CHART } from '../../src/modules/accounting/starter-chart';

/**
 * 079 WP-02 (#553): a local installation opens its books at install, and opening them twice writes nothing the second time.
 *
 * The second call is the case that matters: every clinic we ship to will reinstall or update, and the update runs the same command. A second book,
 * a second chart or a second set of source mappings would be a defect a clinic could not undo, because the uniqueness of `source_mapping` is what
 * the posting code relies on to find an account.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

/** The three rows an installation has before it has anything else: the organisation, its main branch, and the Owner who ran the command. */
const makeClinic = async (name: string, timezone = 'Africa/Cairo') => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', timezone, name } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const owner = await prisma.user.create({
    data: {
      organization_id: organization.id,
      branch_id: branch.id,
      email: `${name.replace(/\s+/g, '-').toLowerCase()}@test.clinic`,
      password_hash: 'not-a-real-hash',
      first_name: 'Owner',
      last_name: 'User',
    },
  });
  return { organization, branch, owner };
};

/** The same two calls `runBootstrap` makes: enter the organisation's context, then take a transaction that can only be that organisation's. */
const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

describe('a local installation opens its accounting book (079 #553)', () => {
  it('creates the book and its chart, activated, with no opening balances', async () => {
    const { organization, owner } = await makeClinic('Local book clinic');

    const result = await asClinic(organization.id, (tx) =>
      openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));

    expect(result.created).toBe(true);
    expect(result.activated).toBe(true);
    const book = await prisma.accountingBook.findUnique({ where: { organization_id: organization.id } });
    expect(book).not.toBeNull();
    expect(book!.activated_at).not.toBeNull();
    expect(book!.stock_method).toBe('moving_average');
    expect(book!.fiscal_start_month).toBe(1);
    const accounts = await prisma.accountingAccount.count({ where: { organization_id: organization.id } });
    expect(accounts).toBe(STARTER_CHART.length);
    // Zero opening balances: no journal is written, and the clinic posts its own.
    expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id } })).toBe(0);
  });

  it('writes nothing the second time: no second book, no second chart, no second activation', async () => {
    const { organization, owner } = await makeClinic('Local book reinstall clinic');

    const first = await asClinic(organization.id, (tx) =>
      openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));
    const second = await asClinic(organization.id, (tx) =>
      openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.activated).toBe(false);
    expect(second.bookId).toBe(first.bookId);
    expect(await prisma.accountingBook.count({ where: { organization_id: organization.id } })).toBe(1);
    expect(await prisma.accountingAccount.count({ where: { organization_id: organization.id } })).toBe(STARTER_CHART.length);
  });

  it('activates a book a clinic prepared and left in draft, without touching its chart', async () => {
    const { organization, owner } = await makeClinic('Local book draft clinic');
    const book = await prisma.accountingBook.create({
      data: {
        organization_id: organization.id, currency: organization.currency, minor_digits: 2, timezone: organization.timezone,
        fiscal_start_month: 7, cutover_day: new Date('2026-11-01'), stock_method: 'fifo',
      },
    });
    await prisma.accountingAccount.create({
      data: {
        organization_id: organization.id, book_id: book.id, code: 'CLINIC_OWN', name_en: 'Clinic own cash', name_ar: 'نقدية العيادة',
        type: 'asset', statement_key: 'cash', source_mapping: 'cash_drawer', is_control: true,
      },
    });

    const result = await asClinic(organization.id, (tx) =>
      openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));

    expect(result.created).toBe(false);
    expect(result.activated).toBe(true);
    expect(result.bookId).toBe(book.id);
    // The clinic's own chart is kept, not replaced, and so are the fiscal month and stock method it chose.
    const accounts = await prisma.accountingAccount.findMany({ where: { organization_id: organization.id } });
    expect(accounts.map((account) => account.code)).toEqual(['CLINIC_OWN']);
    const after = await prisma.accountingBook.findUnique({ where: { organization_id: organization.id } });
    expect(after!.fiscal_start_month).toBe(7);
    expect(after!.stock_method).toBe('fifo');
    expect(after!.activated_at).not.toBeNull();
  });

  it('cannot be pointed at another clinic: the tenant transaction refuses an organisation the context does not hold', async () => {
    const mine = await makeClinic('Local book context clinic');
    const other = await makeClinic('Local book other clinic');

    await expect(runAsOrganization(mine.organization.id, () =>
      withRequestOrganization(other.organization.id, (tx) => openLocalBook(tx, { organizationId: other.organization.id, actorId: other.owner.id })),
    )).rejects.toThrow(/does not match the authenticated tenant context/);
    // And nothing was written for the clinic that was not in context.
    expect(await prisma.accountingBook.count({ where: { organization_id: other.organization.id } })).toBe(0);
  });
});
