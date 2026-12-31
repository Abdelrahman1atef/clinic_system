import fs from 'fs';
import path from 'path';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { SEEDED } from './frozen-plans';
import { PLAN_MIGRATIONS, applyPlanCatalog, planWrites, readPlans } from './plans-from-migrations';

/**
 * 079 WP-07 T070-01 (COMM-05): the plan catalog the freeze was taken from, checked against the catalog a deployment actually has.
 *
 * The freeze copies what the four seeded plans sell. This case builds the catalog the way a deployment does - every allow-listed migration that writes
 * `plans` is applied, in order, then the rows are read back - and fails if a code, a limit or a module key has moved. The composition is the point: the
 * seeding `INSERT` alone leaves out the four later appends (`derm.chart` and `core.prescriptions` on every plan, `org.custom_domains`, `core.inventory`,
 * `core.procurement`, `core.equipment` on enterprise), and a freeze taken from it would under-entitle every plan and make a correct entitlement look like a
 * difference to explain away.
 */
const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const sql = (name: string): string => fs.readFileSync(path.join(MIGRATIONS, name, 'migration.sql'), 'utf8');

describe('the plan catalog a deployment has, frozen (T070-01)', () => {
  beforeAll(async () => {
    await resetDb();
    // `resetDb` truncates every table, `plans` included, so the seeded catalog is gone before a suite runs. This is where a deployment's catalog comes
    // from: the migrations that write it, applied in order.
    await applyPlanCatalog();
  });
  afterAll(disconnectDb);

  it('carries exactly the four seeded plans, in the store\'s order', async () => {
    const rows = await readPlans();
    expect(rows.map((row) => row.code)).toEqual(Object.keys(SEEDED));
  });

  it.each(Object.keys(SEEDED))('sells exactly the %s the freeze was taken from, after every migration that appends to it', async (code) => {
    const rows = await readPlans();
    const row = rows.find((candidate) => candidate.code === code);
    expect(row).toBeDefined();
    expect({ code, limits: row!.limits }).toEqual({ code, limits: SEEDED[code].limits });
    expect({ code, keys: [...row!.module_keys].sort() }).toEqual({ code, keys: [...SEEDED[code].module_keys].sort() });
  });

  it('lets no migration change the catalog without this file changing', () => {
    const touching = fs.readdirSync(MIGRATIONS)
      .filter((name) => fs.existsSync(path.join(MIGRATIONS, name, 'migration.sql')))
      // The detector is deliberately wider than `"plans"`: the catalog is also reached through the offer-revision tables, which is how
      // `20261226090000_charged_price_snapshots` changes it without naming `plans` once. A detector narrower than the list would let that migration pass
      // unread; a list narrower than the detector fails here, which is the direction that gets fixed by reading the diff.
      .filter((name) => /"plans"|"plan_offer_revisions"|"plan_offers"/.test(sql(name)));
    // A migration that writes `plans` and is not in the list is a catalog change nobody composed: the fixture would apply the listed ones and silently
    // freeze a catalog the deployment does not have. Failing here is the guard; adding the migration and re-freezing is the fix.
    expect(touching.sort()).toEqual([...PLAN_MIGRATIONS].sort());
  });

  it('applies every allow-listed write, and each one is a statement about `plans`', () => {
    for (const migration of PLAN_MIGRATIONS) {
      for (const statement of planWrites(migration)) expect(statement).toMatch(/^(INSERT INTO "plans"|UPDATE "plans")/);
    }
    // The seeding migration must contribute an INSERT, or the fixture has nothing to read back from.
    expect(planWrites('20261014100100_commerce_growth').some((statement) => statement.startsWith('INSERT INTO "plans"'))).toBe(true);
    // And the appends the freeze depends on must actually be in the list, or the composed catalog is the un-composed one again.
    const appended = PLAN_MIGRATIONS.flatMap((migration) => planWrites(migration)).join('\n');
    for (const key of ['derm.chart', 'core.prescriptions', 'org.custom_domains', 'core.inventory', 'core.procurement', 'core.equipment']) {
      expect(appended).toContain(`'${key}'`);
    }
  });
});
