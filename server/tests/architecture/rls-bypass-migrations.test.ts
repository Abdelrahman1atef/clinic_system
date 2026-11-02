import fs from 'fs';
import path from 'path';

/**
 * D3 P1: policies are schema, and schema comes from migrations only. The migration 20261102400000_rls_bypass_policies gives every table
 * that had row-level security then its `rls_bypass` policy; every table whose `tenant_isolation` policy is created AFTER it must get its own
 * `rls_bypass` in a migration too - nothing at deploy time adds it, so a forgotten one fails here (and in `rls-check`), not in production.
 */
const migrations = path.resolve(__dirname, '../../prisma/migrations');
const GATE = '20261102400000_rls_bypass_policies';

const folders = fs.readdirSync(migrations).filter((f) => fs.statSync(path.join(migrations, f)).isDirectory()).sort();
const sql = (folder: string) => fs.readFileSync(path.join(migrations, folder, 'migration.sql'), 'utf8');

const tablesOf = (text: string, policy: string): string[] =>
  [...text.matchAll(new RegExp(`CREATE POLICY\\s+"${policy}"\\s+ON\\s+"?([a-z_0-9]+)"?`, 'gi'))].map((m) => m[1]);

describe('every tenant table has its rls_bypass policy in a migration (D3 P1)', () => {
  const after = folders.filter((f) => f > GATE);
  const bypassTables = new Set(folders.filter((f) => f >= GATE).flatMap((f) => tablesOf(sql(f), 'rls_bypass')));

  it('the gate migration exists and creates the policies for the tables that already had row-level security', () => {
    expect(folders).toContain(GATE);
    const text = sql(GATE);
    expect(text).toContain("CREATE POLICY \"rls_bypass\" ON %I AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true)");
    expect(text).toContain('c.relrowsecurity');
  });

  it('a tenant_isolation policy created after it is accompanied by a permissive rls_bypass policy for the group role', () => {
    const missing: string[] = [];
    for (const folder of after) {
      for (const table of tablesOf(sql(folder), 'tenant_isolation')) {
        if (!bypassTables.has(table)) missing.push(`${folder}: ${table}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('every rls_bypass policy written by hand has the exact shape', () => {
    for (const folder of after) {
      for (const m of sql(folder).matchAll(/CREATE POLICY\s+"rls_bypass"[\s\S]*?;/gi)) {
        expect(m[0].replace(/\s+/g, ' ')).toMatch(/AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING \(true\) WITH CHECK \(true\);$/);
      }
    }
  });

  it('the scan works: it sees the earlier tenant policies', () => {
    const earlier = folders.filter((f) => f < GATE).flatMap((f) => tablesOf(sql(f), 'tenant_isolation'));
    expect(earlier.length).toBeGreaterThan(40);
  });
});
