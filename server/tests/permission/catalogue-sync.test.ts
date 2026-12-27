/**
 * #936: the catalogue sync and the owner grants are one statement each, not one upsert per pair.
 *
 * Both run on the seed (`scripts/seed.ts`) and at boot (`provisionAllOrganizations`). The old shape was a loop of upserts
 * inside one interactive transaction: 130 sequential round trips inside a transaction Prisma closes after 5 s, so a client
 * more than ~38 ms from the database had every seed die with P2028 ("Transaction not found"). These cases pin the shape
 * rather than the rows - one write per table, no per-row loop, and the transaction kept only where two statements have to
 * agree - because a loop put back here would be green on a same-machine database and red on a hosted one, which is the
 * failure this file exists to catch.
 */
export {};

const permissionCreateMany = jest.fn();
const rolePermissionCreateMany = jest.fn();
const rolePermissionUpdateMany = jest.fn();
const roleFindUnique = jest.fn();
const permissionFindMany = jest.fn();
const $transaction = jest.fn();

jest.mock('../../src/shared/jobs', () => ({ organizationsForJob: jest.fn() }));

jest.mock('../../src/config/db-bypass', () => ({
  __esModule: true,
  bypassDb: { permission: { createMany: (...args: unknown[]) => permissionCreateMany(...args) } },
}));

jest.mock('../../src/config/db', () => ({
  __esModule: true,
  default: {
    permission: { findMany: (...args: unknown[]) => permissionFindMany(...args) },
    role: { findUnique: (...args: unknown[]) => roleFindUnique(...args) },
    $transaction: (...args: unknown[]) => $transaction(...args),
  },
}));

const load = async () => {
  jest.resetModules();
  return import('../../src/modules/permission/permission.repository');
};

const pair = (index: number) => ({ resource: `resource_${index}`, action: 'read' });

describe('the permission catalogue sync writes once, not once per pair (#936)', () => {
  it('sends the whole catalogue in one createMany and returns how many pairs were missing', async () => {
    const entries = Array.from({ length: 130 }, (_, index) => pair(index));
    permissionCreateMany.mockResolvedValue({ count: 130 });

    const { upsertCatalogue } = await load();

    await expect(upsertCatalogue(entries)).resolves.toBe(130);
    expect(permissionCreateMany).toHaveBeenCalledTimes(1);
    expect(permissionCreateMany).toHaveBeenCalledWith({ data: entries, skipDuplicates: true });
    // The loop this replaced opened a transaction to make its 130 upserts atomic; one statement is atomic already.
    expect($transaction).not.toHaveBeenCalled();
  });

  it('does not touch the database for an empty catalogue', async () => {
    const { upsertCatalogue } = await load();

    await expect(upsertCatalogue([])).resolves.toBe(0);
    expect(permissionCreateMany).not.toHaveBeenCalled();
  });
});

describe('the owner grants are one insert and one update, not one upsert per permission (#936)', () => {
  beforeEach(() => {
    roleFindUnique.mockResolvedValue({ id: 'role-owner' });
    permissionFindMany.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]);
    rolePermissionCreateMany.mockResolvedValue({ count: 3 });
    rolePermissionUpdateMany.mockResolvedValue({ count: 3 });
    $transaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) =>
      work({ rolePermission: { createMany: rolePermissionCreateMany, updateMany: rolePermissionUpdateMany } })
    );
  });

  it('inserts the missing grants and sets the scope on the rest, in one transaction', async () => {
    const { syncOwnerGrants } = await load();

    await syncOwnerGrants('org-1');

    expect(rolePermissionCreateMany).toHaveBeenCalledTimes(1);
    expect(rolePermissionCreateMany).toHaveBeenCalledWith({
      data: [
        { role_id: 'role-owner', permission_id: 'p1', scope: 'all' },
        { role_id: 'role-owner', permission_id: 'p2', scope: 'all' },
        { role_id: 'role-owner', permission_id: 'p3', scope: 'all' },
      ],
      skipDuplicates: true,
    });
    expect(rolePermissionUpdateMany).toHaveBeenCalledTimes(1);
    expect(rolePermissionUpdateMany).toHaveBeenCalledWith({
      where: { role_id: 'role-owner', permission_id: { in: ['p1', 'p2', 'p3'] } },
      data: { scope: 'all' },
    });
    // Two statements that have to agree still run as one unit of work.
    expect($transaction).toHaveBeenCalledTimes(1);
  });

  it('leaves the staff-chat pairs out of the owner role, as the grant rule requires', async () => {
    const { syncOwnerGrants } = await load();

    await syncOwnerGrants('org-1');

    // The exclusion is the query's, not the caller's: widening it would hand owners a pair they hold only by opt-in.
    expect(permissionFindMany).toHaveBeenCalledWith({
      where: { NOT: { resource: 'staff_chat', action: { in: ['read', 'send'] } } },
      select: { id: true },
    });
  });

  it('writes nothing when the organisation has no owner role yet', async () => {
    roleFindUnique.mockResolvedValue(null);

    const { syncOwnerGrants } = await load();

    await syncOwnerGrants('org-without-owner');

    expect(permissionFindMany).not.toHaveBeenCalled();
    expect(rolePermissionCreateMany).not.toHaveBeenCalled();
    expect($transaction).not.toHaveBeenCalled();
  });
});
