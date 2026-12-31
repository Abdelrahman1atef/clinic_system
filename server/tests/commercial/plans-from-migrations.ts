import fs from 'fs';
import path from 'path';
import { prisma } from '../setup/db';

/**
 * 079 WP-07 T070-01: the plan catalog as a deployment actually has it, built by running the migrations that shape it.
 *
 * The catalog is not one statement. `20261014100100_commerce_growth` inserts the four plans, and four later migrations append to them - `derm.chart` and
 * `core.prescriptions` on every plan, and `org.custom_domains`, `core.inventory`, `core.procurement`, `core.equipment` on enterprise. A fixture that reads
 * only the seeding `INSERT` therefore freezes a catalog that no deployment has, and every one of those appends is a capability a customer is entitled to:
 * the baseline would under-entitle the plans and the first real comparison would report a correct entitlement as a difference.
 *
 * So the fixture composes the same way the database does: every statement in the allow-list that writes `plans` is applied, in migration order, and the rows
 * are read back. The appends are guarded (`WHERE NOT ('x' = ANY("module_keys"))`), so applying them to a table that already has them changes nothing.
 */
const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');

/**
 * The migrations allowed to speak about `plans`. A migration that touches the table and is not listed here fails `catalog-freeze.test.ts`, so this list is
 * the place a catalog change is seen by a person - not a chore that can fall behind.
 */
export const PLAN_MIGRATIONS = [
  '20261014100100_commerce_growth',
  '20261020100000_subscription_billing',
  '20261021100000_tenant_lifecycle',
  '20261023120000_dermatology_module',
  '20261029150000_prescriptions',
  '20261222220000_inventory_capability_grants',
  '20261226060000_plan_offer_revisions',
  '20261226090000_charged_price_snapshots',
];

/** The statements in one migration that write `plans`: the seeding INSERT and every `UPDATE "plans"`. */
export const planWrites = (migration: string): string[] => {
  const sql = fs.readFileSync(path.join(MIGRATIONS, migration, 'migration.sql'), 'utf8');
  const writes: string[] = [];
  for (const match of sql.matchAll(/INSERT INTO "plans"[\s\S]*?;/g)) writes.push(match[0]);
  for (const match of sql.matchAll(/UPDATE "plans"[\s\S]*?;/g)) writes.push(match[0]);
  return writes.map((statement) => statement.trim());
};

/**
 * Apply the catalog the way a deployment gets it, in migration order. Safe to run on a table that already carries some of it.
 *
 * The table is emptied first, and that is deliberate rather than tidy: `resetDb` truncates `plans` and then `seedReferenceRows` puts the enterprise
 * placeholder back with a fixed id (`tests/setup/db.ts`, `00000000-0000-4000-8000-0000000000e1`), which is the same id the seeding migration inserts - so
 * applying the catalog on top of it fails on the primary key before a single case runs. Clearing the table makes the fixture the one source of the catalog
 * it is about to assert on; nothing else in this suite has rows pointing at a plan yet, because `resetDb` has just emptied every table.
 */
export const applyPlanCatalog = async (): Promise<void> => {
  await prisma.$executeRawUnsafe('DELETE FROM "plans"');
  for (const migration of PLAN_MIGRATIONS) {
    for (const statement of planWrites(migration)) await prisma.$executeRawUnsafe(statement);
  }
};

/** The catalog as it stands in the database, in the order the store shows it. */
export const readPlans = () => prisma.plan.findMany({ orderBy: { sort_order: 'asc' } });
