import { prisma, resetDb, disconnectDb } from '../setup/db';
import appPrisma from '../../src/config/db';
import { withOrganization } from '../../src/shared/tenant-tx';

/** 027 T014 (FR-044): the organisation travels as a transaction-local setting and never outlives the transaction. */
beforeEach(resetDb);
afterAll(disconnectDb);

const currentSetting = (client: { $queryRaw: typeof appPrisma.$queryRaw }) =>
  client.$queryRaw<{ value: string | null }[]>`SELECT current_setting('app.organization_id', true) AS value`;

describe('withOrganization', () => {
  it('exposes the organisation inside the transaction and returns the callback result', async () => {
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Scoped' } });
    const result = await withOrganization(org.id, async (tx) => {
      const [row] = await currentSetting(tx);
      return row.value;
    });
    expect(result).toBe(org.id);
  });

  it('leaves nothing behind on a pooled connection after commit', async () => {
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Scoped' } });
    await withOrganization(org.id, async () => undefined);
    // Many sequential reads on the pool: none may see the previous transaction's setting.
    for (let i = 0; i < 10; i++) {
      const [row] = await currentSetting(appPrisma);
      expect(row.value === null || row.value === '').toBe(true);
    }
  });

  it('rolls the work back when the callback throws, and still leaves no setting', async () => {
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Scoped' } });
    await expect(
      withOrganization(org.id, async (tx) => {
        await tx.organization.update({ where: { id: org.id }, data: { name: 'Renamed' } });
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).name).toBe('Scoped');
    const [row] = await currentSetting(appPrisma);
    expect(row.value === null || row.value === '').toBe(true);
  });

  it('keeps two concurrent organisations apart', async () => {
    const a = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'A' } });
    const b = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'B' } });
    const read = (id: string) =>
      withOrganization(id, async (tx) => {
        await new Promise((r) => setTimeout(r, 20));
        return (await currentSetting(tx))[0].value;
      });
    expect(await Promise.all([read(a.id), read(b.id)])).toEqual([a.id, b.id]);
  });
});
