import fs from 'fs';
import path from 'path';
import { SEEDED } from './frozen-plans';

/**
 * 079 WP-07 T070-01 (COMM-05): the plan catalog the freeze was taken from, checked against the migration that seeds it.
 *
 * `frozen-plans.ts` copies what the four seeded plans sell. This case reads the catalog as it actually ships - the `INSERT INTO "plans"` in migration
 * `20261014100100_commerce_growth` - and fails if a code, a limit or a module key has moved, so the freeze cannot drift from the product quietly.
 *
 * It reads the migration rather than the `plans` table on purpose: the test harness truncates every table before each suite, `plans` included, so the rows a
 * migration inserted are gone by the time a suite runs. The migration is the durable statement of what a deployment gets; the table is a copy of it.
 */
const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const SEEDING_MIGRATION = '20261014100100_commerce_growth';
/** The only migrations allowed to speak about `plans`: the one that creates and seeds them, and the one that revises the offer. */
const PLAN_MIGRATIONS = [SEEDING_MIGRATION, '20261020100000_subscription_billing', '20261021100000_tenant_lifecycle', '20261023120000_dermatology_module', '20261029150000_prescriptions', '20261222220000_inventory_capability_grants', '20261226060000_plan_offer_revisions', '20261226090000_charged_price_snapshots'];

const sql = (name: string): string => fs.readFileSync(path.join(MIGRATIONS, name, 'migration.sql'), 'utf8');

/** The seeded rows, read out of the one `INSERT INTO "plans"` statement: its code, its limits JSON and its module keys. */
const seededRows = (): Array<{ code: string; limits: Record<string, number | null>; keys: string[] }> => {
  const block = /INSERT INTO "plans"[\s\S]*?;/.exec(sql(SEEDING_MIGRATION))?.[0] ?? '';
  const rows: Array<{ code: string; limits: Record<string, number | null>; keys: string[] }> = [];
  // Each row is `(gen_random_uuid() | '<uuid>'), '<code>', '<name>', '<name_ar>', <price>, <price>, '<limits json>', ARRAY[...]`
  for (const match of block.matchAll(/\('?[^,]+?'?,\s*'(\w+)',[^,]*,[^,]*,[^,]*,[^,]*,\s*'(\{[^}]*\})',\s*ARRAY\[([^\]]*)\]/g)) {
    const [, code, limitsJson, keysRaw] = match;
    rows.push({
      code,
      limits: JSON.parse(limitsJson) as Record<string, number | null>,
      keys: keysRaw.split(',').map((key) => key.trim().replace(/^'|'$/g, '')).filter(Boolean),
    });
  }
  return rows;
};

describe('the seeded plan catalog, frozen (T070-01)', () => {
  it('reads the seeded rows it expects out of the seeding migration', () => {
    const rows = seededRows();
    expect(rows.map((row) => row.code).sort()).toEqual(Object.keys(SEEDED).sort());
  });

  it.each(Object.keys(SEEDED))('sells exactly the %s the freeze was taken from', (code) => {
    const row = seededRows().find((candidate) => candidate.code === code);
    expect(row).toBeDefined();
    expect({ code, limits: row!.limits }).toEqual({ code, limits: SEEDED[code].limits });
    expect({ code, keys: [...row!.keys].sort() }).toEqual({ code, keys: [...SEEDED[code].module_keys].sort() });
  });

  it('lets no migration change the catalog without this file changing', () => {
    const touching = fs.readdirSync(MIGRATIONS)
      .filter((name) => fs.existsSync(path.join(MIGRATIONS, name, 'migration.sql')))
      .filter((name) => /"plans"|"plan_offer_revisions"|"plan_offers"/.test(sql(name)));
    // A new migration that speaks about the catalog is a catalog change: it has to arrive with `frozen-plans.ts` edited and a person reading the diff,
    // not as a row that quietly changes what every clinic is entitled to.
    expect(touching.sort()).toEqual([...PLAN_MIGRATIONS].sort());
  });
});
