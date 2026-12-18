import fs from 'fs';
import path from 'path';
import { prisma, disconnectDb, resetDb } from '../setup/db';

/**
 * #250: the migration that removes the currency default derives each row's currency from its country and **stops** on a country it cannot map.
 *
 * Proved by running the migration's own SQL against a real database, in a transaction that is rolled back: a row in an unmappable country aborts it, and no row is
 * left converted. That is the property a reader of the file has to be able to trust, because the failure mode it prevents is a table where half the clinics were
 * given a currency nobody chose.
 *
 * The property holds because Prisma wraps each migration in a transaction - not because of the order of the statements - so a reader running the file with
 * `psql -f` gets no such protection. The rollback here is the test doing by hand what Prisma does for the deploy.
 */
const SQL = fs.readFileSync(
  path.resolve(__dirname, '../../prisma/migrations/20261218103000_organization_currency_required/migration.sql'),
  'utf8',
);

/** Prisma's raw API runs one statement at a time, so the file is split the way `psql` would - except that `$$` bodies stay whole. */
const statements = (sql: string): string[] => {
  const out: string[] = [];
  let current = '';
  let inBody = false;
  for (const line of sql.split('\n')) {
    if (line.includes('$$')) inBody = !inBody;
    current += `${line}\n`;
    if (!inBody && line.trim().endsWith(';')) {
      out.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) out.push(current.trim());
  return out.filter((statement) => !statement.split('\n').every((line) => line.trim().startsWith('--') || !line.trim()));
};

const runMigration = async (run: (sql: string) => Promise<unknown>) => {
  for (const statement of statements(SQL)) await run(statement);
};

beforeAll(async () => {
  // A fresh database has no reference rows (the Enterprise plan, the Dentistry specialty), and creating an organisation needs them - without this the case dies in
  // its own fixture with `organizations_plan_id_fkey` before the migration runs, which is how it passed locally and failed on a clean database.
  await resetDb();
}, 60_000);

afterAll(disconnectDb);

it('derives the currency from the country when the country is known', async () => {
  const organization = await prisma.organization.create({
    data: { name: `Derive ${Date.now()}`, currency: 'SAR', country: 'EG' },
  });
  try {
    await prisma.$transaction(async (tx) => {
      await runMigration((sql) => tx.$executeRawUnsafe(sql));
      const after = await tx.organization.findUniqueOrThrow({ where: { id: organization.id }, select: { currency: true } });
      expect(after.currency).toBe('EGP');
      throw new Error('rollback');
    });
  } catch (error) {
    expect((error as Error).message).toBe('rollback');
  }
});

it('stops, and converts nothing, when a clinic is in a country it cannot map', async () => {
  const known = await prisma.organization.create({ data: { name: `Known ${Date.now()}`, currency: 'SAR', country: 'EG' } });
  const unknown = await prisma.organization.create({ data: { name: `Unknown ${Date.now()}`, currency: 'SAR', country: 'ZZ' } });
  try {
    const failures: Error[] = [];
    await prisma
      .$transaction(async (tx) => {
        try {
          await runMigration((sql) => tx.$executeRawUnsafe(sql));
        } catch (error) {
          failures.push(error as Error);
          throw error;
        }
      })
      .catch((error) => error);
    expect(failures).toHaveLength(1);
    expect(failures[0].message).toMatch(/cannot map to a currency/);
    // And nothing was converted: the known clinic still carries what it had, because the whole migration rolled back.
    const rows = await prisma.organization.findMany({ where: { id: { in: [known.id, unknown.id] } }, select: { currency: true } });
    expect(rows.map((row) => row.currency)).toEqual(['SAR', 'SAR']);
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [known.id, unknown.id] } } });
  }
});
