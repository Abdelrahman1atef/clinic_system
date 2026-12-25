import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
import { runBootstrap, type BootstrapArgs } from '../../src/cli/bootstrap';

/**
 * #553: `openLocalBook` is proved on its own in `tests/accounting/local-book.test.ts`, which calls it directly. This is the call: the command every
 * installer runs is the only thing that opens the books on a clinic's own machine, so a bootstrap that stopped calling it would leave the accounting
 * empty for the life of the installation with every case there still green.
 */
const ARGS: BootstrapArgs = {
  orgName: 'Bootstrap Book Clinic',
  specialty: 'dentistry',
  country: 'EG',
  timezone: 'Africa/Cairo',
  currency: 'EGP',
  branchName: 'Main',
  ownerEmail: 'owner@bootstrap-book.clinic',
  ownerFirstName: 'Owner',
  ownerLastName: 'Account',
};
const PASSWORD = 'Tr0ub4dor-Strong!';

describe('bootstrap opens the accounting book on a clinic\'s own installation (#553, #646)', () => {
  beforeEach(async () => {
    await resetDb();
    await startAudit();
  });
  afterAll(disconnectDb);

  it('leaves the new clinic with an activated book and its chart', async () => {
    const { organization } = await runBootstrap(ARGS, PASSWORD, { singleTenant: true });

    const book = await prisma.accountingBook.findUnique({ where: { organization_id: organization.id } });
    expect(book?.activated_at).toBeInstanceOf(Date);
    expect(await prisma.accountingAccount.count({ where: { organization_id: organization.id } })).toBeGreaterThan(0);
  });

  it('opens none on a hosted deployment, where the clinic chooses its own cutover day', async () => {
    const { organization } = await runBootstrap(ARGS, PASSWORD, { singleTenant: false });

    expect(await prisma.accountingBook.count({ where: { organization_id: organization.id } })).toBe(0);
  });
});
