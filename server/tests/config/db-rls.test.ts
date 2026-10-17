import { PrismaClient } from '@prisma/client';
import prisma, { basePrisma, assertApplicationRoleIsSafe } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withOrganization } from '../../src/shared/tenant-tx';
import { resetDb, disconnectDb, prisma as fixtures } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * 028 US1 (research R1, T022/T023): the application client sets the transaction-local organisation from the request
 * context, the callback form of `$transaction` carries it, the array form is refused, and the start-up check refuses a
 * role that bypasses the policies.
 */
const setting = async (client: Pick<PrismaClient, '$queryRaw'>): Promise<string | null> => {
  const rows = await client.$queryRaw<{ value: string | null }[]>`SELECT NULLIF(current_setting('app.organization_id', true), '') AS value`;
  return rows[0].value;
};

let a: SeededContext;

beforeAll(async () => {
  await resetDb();
  a = await seedOrgBranchAdmin();
});
afterAll(disconnectDb);

describe('config/db — the organisation of a query', () => {
  it('is set while an organisation is in the context', async () => {
    const seen = await runAsOrganization(a.organizationId, () => prisma.$queryRaw<{ value: string | null }[]>`SELECT NULLIF(current_setting('app.organization_id', true), '') AS value`);
    expect(seen[0].value).toBe(a.organizationId);
  });

  it('is absent outside any context, and the protected tables answer nothing', async () => {
    expect((await prisma.$queryRaw<{ value: string | null }[]>`SELECT NULLIF(current_setting('app.organization_id', true), '') AS value`)[0].value).toBeNull();
    expect(await prisma.branch.count()).toBe(0);
    expect(await fixtures.branch.count()).toBe(1);
  });

  it('a call through the module-level client inside a context stays scoped', async () => {
    expect(await runAsOrganization(a.organizationId, () => prisma.branch.count())).toBe(1);
  });

  it('does not leak the setting to the next query on a pooled connection', async () => {
    await runAsOrganization(a.organizationId, () => prisma.branch.count());
    expect(await setting(basePrisma)).toBeNull();
  });

  it('the callback form of $transaction carries the organisation for the whole transaction', async () => {
    const counts = await runAsOrganization(a.organizationId, () =>
      prisma.$transaction(async (tx) => [await tx.branch.count(), await tx.user.count(), await setting(tx as unknown as PrismaClient)])
    );
    expect(counts).toEqual([1, 1, a.organizationId]);
  });

  it('refuses the array form of $transaction', () => {
    expect(() => (prisma.$transaction as unknown as (input: unknown) => unknown)([prisma.branch.count()])).toThrow(/not supported/);
  });

  it('withOrganization sets the given organisation whatever the context holds', async () => {
    const seen = await runAsOrganization('00000000-0000-4000-8000-000000000000', () => withOrganization(a.organizationId, (tx) => setting(tx as unknown as PrismaClient)));
    expect(seen).toBe(a.organizationId);
  });
});

describe('assertApplicationRoleIsSafe', () => {
  it('accepts the application role of the suite (clinic_app)', async () => {
    const warn = jest.fn();
    await expect(assertApplicationRoleIsSafe({ production: true, warn })).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});
