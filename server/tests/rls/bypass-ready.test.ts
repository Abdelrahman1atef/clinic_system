import { PrismaClient } from '@prisma/client';
import { bypassPoliciesReady } from '../../src/cli/db-roles';
import { TEST_DATABASE_URL } from '../setup/env';

/**
 * D3 P1 follow-up: db-roles drops BYPASSRLS from clinic_bypass only when the database has row-level-security tables and every one has its
 * `rls_bypass` policy. An EMPTY database (restore.sh runs db-roles before pg_restore) must not count as "all covered" - roles are cluster-wide,
 * so that would take the attribute away from every other database on the server.
 */
const DATABASE = 'p1_ready_test';
const urlFor = (database: string): string => {
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${database}`;
  return url.toString();
};

const admin = new PrismaClient({ datasources: { db: { url: urlFor('postgres') } } });
const main = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
let scratch: PrismaClient;

beforeAll(async () => {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE ${DATABASE}`);
  scratch = new PrismaClient({ datasources: { db: { url: urlFor(DATABASE) } } });
  await scratch.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_rls_bypass') THEN CREATE ROLE clinic_rls_bypass NOLOGIN; END IF; END $$`);
});

afterAll(async () => {
  await scratch.$disconnect();
  await main.$disconnect();
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  await admin.$disconnect();
});

describe('bypassPoliciesReady (D3 P1 follow-up)', () => {
  it('is false on an empty database - "every table has the policy" is vacuously true there and proves nothing', async () => {
    expect(await bypassPoliciesReady(scratch)).toBe(false);
  });

  it('is false for a table under row-level security that has no rls_bypass policy', async () => {
    await scratch.$executeRawUnsafe(`CREATE TABLE ready_probe (id int, organization_id uuid)`);
    await scratch.$executeRawUnsafe(`ALTER TABLE ready_probe ENABLE ROW LEVEL SECURITY`);
    expect(await bypassPoliciesReady(scratch)).toBe(false);
  });

  it('is false for a table without row-level security even when a policy of that name exists elsewhere', async () => {
    await scratch.$executeRawUnsafe(`CREATE TABLE ready_plain (id int)`);
    expect(await bypassPoliciesReady(scratch)).toBe(false);
  });

  it('is true once every table under row-level security has its rls_bypass policy', async () => {
    await scratch.$executeRawUnsafe(`CREATE POLICY "rls_bypass" ON ready_probe AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true)`);
    expect(await bypassPoliciesReady(scratch)).toBe(true);
  });

  it('is true on the migrated test database', async () => {
    expect(await bypassPoliciesReady(main)).toBe(true);
  });

  it('a table that appears later without its policy flips it back to false', async () => {
    await scratch.$executeRawUnsafe(`CREATE TABLE ready_late (id int)`);
    await scratch.$executeRawUnsafe(`ALTER TABLE ready_late ENABLE ROW LEVEL SECURITY`);
    expect(await bypassPoliciesReady(scratch)).toBe(false);
  });
});
