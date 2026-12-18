import { execFileSync } from 'child_process';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEST_APP_DATABASE_URL, TEST_DATABASE_URL } from '../setup/env';
import {
  APP_ROLE_CLOSED_TABLES,
  bypassGrantProblems,
  canonicalTenantExpression,
  collectRlsProblems,
  grantProblems,
  ownerProblems,
  policyProblems,
  type PolicyRow,
  type PrivilegeRow,
} from '../../src/cli/rls-expectations';

/**
 * Audit C1-14: `rls-check` verifies more than "every tenant table has a forced policy" - the policies are exactly the reviewed ones (a policy
 * `USING (true OR ...)` mentions the organisation setting and used to pass), the application and bypass roles own no table, and the application
 * role holds exactly the privileges db-roles gives it. The rules are pure functions (cli/rls-expectations.ts): the negative cases below prove each
 * one fails on the thing it guards against, and the migrated test database - read as `clinic_app`, the role the CLI runs as - passes them all.
 */
const tenantRow = (table: string, patch: Partial<PolicyRow> = {}): PolicyRow => ({
  tablename: table,
  policyname: 'tenant_isolation',
  cmd: 'ALL',
  permissive: 'PERMISSIVE',
  roles: '{public}',
  qual: canonicalTenantExpression(table),
  with_check: canonicalTenantExpression(table),
  ...patch,
});
const bypassRow = (table: string, patch: Partial<PolicyRow> = {}): PolicyRow => ({
  tablename: table,
  policyname: 'rls_bypass',
  cmd: 'ALL',
  permissive: 'PERMISSIVE',
  roles: '{clinic_rls_bypass}',
  qual: 'true',
  with_check: 'true',
  ...patch,
});
const good = (table: string): PolicyRow[] => [tenantRow(table), bypassRow(table)];

describe('policyProblems (C1-14)', () => {
  it('accepts the reviewed policies, in a server version\'s spacing and parentheses', () => {
    expect(policyProblems([...good('patients'), ...good('organizations')])).toEqual([]);
    const reprinted = `organization_id = (NULLIF(current_setting('app.organization_id'::text,true), ''::text))::uuid`;
    expect(policyProblems([tenantRow('patients', { qual: reprinted, with_check: reprinted }), bypassRow('patients')])).toEqual([]);
  });

  it('refuses a loosened expression in USING or in WITH CHECK (the case the substring test let through)', () => {
    const loose = `(true OR (organization_id = ${canonicalTenantExpression('patients').split(' = ')[1]}`;
    expect(policyProblems([tenantRow('patients', { qual: loose }), bypassRow('patients')]).join('|')).toMatch(/USING is not the canonical/);
    expect(policyProblems([tenantRow('patients', { with_check: 'true' }), bypassRow('patients')]).join('|')).toMatch(/WITH CHECK is not the canonical/);
    expect(policyProblems([tenantRow('patients', { qual: `${canonicalTenantExpression('patients')} OR current_setting('app.organization_id', true) IS NULL` }), bypassRow('patients')]).length).toBe(1);
  });

  it('refuses a policy for one command, a restrictive one, a role list, and the organisation key on the wrong column', () => {
    for (const patch of [{ cmd: 'SELECT' }, { permissive: 'RESTRICTIVE' }, { roles: '{clinic_app}' }]) {
      expect(policyProblems([tenantRow('patients', patch), bypassRow('patients')]).length).toBe(1);
    }
    expect(policyProblems([tenantRow('patients', { qual: canonicalTenantExpression('organizations'), with_check: canonicalTenantExpression('organizations') }), bypassRow('patients')]).length).toBe(2);
  });

  it('refuses an extra policy, a missing tenant policy, a missing bypass policy and a bypass policy that is not plain true for the group', () => {
    expect(policyProblems([...good('patients'), { ...tenantRow('patients'), policyname: 'staff_can_read' }])[0]).toMatch(/unreviewed policy "staff_can_read"/);
    expect(policyProblems([bypassRow('patients')])[0]).toMatch(/expected one "tenant_isolation"/);
    expect(policyProblems([tenantRow('patients')])[0]).toMatch(/expected one "rls_bypass"/);
    expect(policyProblems([tenantRow('patients'), bypassRow('patients', { roles: '{public}' })])[0]).toMatch(/not to clinic_rls_bypass alone/);
    expect(policyProblems([tenantRow('patients'), bypassRow('patients', { qual: 'false' })])[0]).toMatch(/not plain true/);
  });
});

describe('ownerProblems (C1-14)', () => {
  it('names a table the application, bypass or group role owns, and passes the migration owner', () => {
    const rows = [
      { tablename: 'patients', tableowner: 'postgres' },
      { tablename: 'rooms', tableowner: 'clinic_app' },
      { tablename: 'leads', tableowner: 'clinic_bypass' },
      { tablename: 'plans', tableowner: 'clinic_rls_bypass' },
    ];
    expect(ownerProblems(rows)).toEqual(['leads: owned by clinic_bypass', 'plans: owned by clinic_rls_bypass', 'rooms: owned by clinic_app']);
    expect(ownerProblems([rows[0]])).toEqual([]);
  });
});

describe('grantProblems (C1-14)', () => {
  const row = (relname: string, patch: Partial<PrivilegeRow> = {}): PrivilegeRow => ({
    relname,
    select: true,
    insert: true,
    update: true,
    delete: true,
    truncate: false,
    references: false,
    trigger: false,
    ...patch,
  });
  const closed = (table: string) => row(table, { select: false, insert: false, update: false, delete: false });
  const intended = (): PrivilegeRow[] => [
    row('patients'),
    ...APP_ROLE_CLOSED_TABLES.map(closed),
    row('permissions', { insert: false, update: false, delete: false }),
    row('_prisma_migrations', { insert: false, update: false, delete: false }),
    row('audit_logs', { update: false, delete: false }),
    row('einvoice_documents', { delete: false }),
  ];

  it('accepts the privileges db-roles gives the application role', () => {
    expect(grantProblems(intended())).toEqual([]);
  });

  // Hardening (063 review item h): a signed e-invoice document is a tax record - read, insert and update its bookkeeping, never delete it.
  it('refuses a DELETE grant on einvoice_documents that came back, and requires SELECT, INSERT and UPDATE there', () => {
    const withDelete = intended().map((r) => (r.relname === 'einvoice_documents' ? { ...r, delete: true } : r));
    expect(grantProblems(withDelete)).toEqual(['einvoice_documents: clinic_app holds DELETE (it may read, insert and update, never delete)']);
    for (const lost of ['select', 'insert', 'update'] as const) {
      const rows = intended().map((r) => (r.relname === 'einvoice_documents' ? { ...r, [lost]: false } : r));
      expect(grantProblems(rows)).toEqual([`einvoice_documents: clinic_app lacks ${lost.toUpperCase()} (it must read, insert and update)`]);
    }
    expect(grantProblems(intended().map((r) => (r.relname === 'einvoice_documents' ? { ...r, delete: true } : r)), 'app_user')).toEqual([
      'einvoice_documents: app_user holds DELETE (it may read, insert and update, never delete)',
    ]);
    expect(grantProblems(intended().filter((r) => r.relname !== 'einvoice_documents'))).toEqual([]); // a database without the table (not migrated that far)
  });

  it('refuses any privilege on a closed (platform-only or identities) table', () => {
    for (const table of ['identities', 'platform_admins', 'leads', 'gateway_events']) {
      const rows = intended().map((r) => (r.relname === table ? { ...r, select: true } : r));
      expect(grantProblems(rows)).toEqual([`${table}: the application role holds SELECT (it must hold nothing)`]);
    }
  });

  it('refuses writing the migration ledger or the permission catalogue, and not being able to read them', () => {
    const rows = intended().map((r) => (r.relname === 'permissions' ? { ...r, insert: true, delete: true } : r.relname === '_prisma_migrations' ? { ...r, select: false } : r));
    expect(grantProblems(rows).sort()).toEqual([
      '_prisma_migrations: the application role cannot read it',
      'permissions: the application role holds INSERT, DELETE (it may only read)',
    ]);
  });

  it('refuses UPDATE or DELETE on the audit trail (spec §17 rule 1) and not being able to read or append to it', () => {
    for (const patch of [{ update: true }, { delete: true }, { update: true, delete: true }]) {
      const rows = intended().map((r) => (r.relname === 'audit_logs' ? { ...r, ...patch } : r));
      const held = Object.keys(patch).map((p) => p.toUpperCase()).join(', ');
      expect(grantProblems(rows)).toEqual([`audit_logs: clinic_app holds ${held} (it may only read and append)`]);
    }
    const unreadable = intended().map((r) => (r.relname === 'audit_logs' ? { ...r, select: false } : r));
    expect(grantProblems(unreadable)).toEqual(['audit_logs: clinic_app cannot read it']);
    const unwritable = intended().map((r) => (r.relname === 'audit_logs' ? { ...r, insert: false } : r));
    expect(grantProblems(unwritable)).toEqual(['audit_logs: clinic_app cannot append to it']);
    // the message names the role the check was made for
    expect(grantProblems(intended().map((r) => (r.relname === 'audit_logs' ? { ...r, delete: true } : r)), 'app_user')).toEqual(['audit_logs: app_user holds DELETE (it may only read and append)']);
  });

  it('holds clinic_bypass to the same rule on both audit trails, naming the role in the message', () => {
    const trail = (relname: string, patch: Partial<PrivilegeRow> = {}): PrivilegeRow => row(relname, { update: false, delete: false, ...patch });
    expect(bypassGrantProblems([trail('audit_logs'), trail('platform_audit_logs')])).toEqual([]);
    expect(bypassGrantProblems([trail('audit_logs', { update: true }), trail('platform_audit_logs', { delete: true })])).toEqual([
      'audit_logs: clinic_bypass holds UPDATE (it may only read and append)',
      'platform_audit_logs: clinic_bypass holds DELETE (it may only read and append)',
    ]);
    expect(bypassGrantProblems([trail('platform_audit_logs', { insert: false })])).toEqual(['platform_audit_logs: clinic_bypass cannot append to it']);
    expect(bypassGrantProblems([])).toEqual([]); // the role does not exist on this server: nothing to check
  });

  it('refuses TRUNCATE, REFERENCES or TRIGGER on any table (TRUNCATE would skip the audit log\'s immutability trigger)', () => {
    const rows = intended().map((r) => (r.relname === 'patients' ? { ...r, truncate: true, trigger: true } : r));
    expect(grantProblems(rows)).toEqual(['patients: the application role holds TRUNCATE, TRIGGER']);
  });
});

describe('bypassGrantProblems (#226)', () => {
  const row = (relname: string, patch: Partial<PrivilegeRow> = {}): PrivilegeRow => ({
    relname,
    select: true,
    insert: true,
    update: true,
    delete: true,
    truncate: false,
    references: false,
    trigger: false,
    ...patch,
  });
  const readOnly = (table: string) => row(table, { insert: false, update: false, delete: false });

  it('holds clinic_bypass to reading the installation state and the custody record, and names it when a write comes back', () => {
    expect(bypassGrantProblems([readOnly('installation_states'), readOnly('backup_key_custody_records')])).toEqual([]);
    expect(bypassGrantProblems([row('installation_states', { insert: false, update: true, delete: false })])).toEqual([
      'installation_states: clinic_bypass holds UPDATE (it may only read)',
    ]);
    expect(bypassGrantProblems([row('backup_key_custody_records', { insert: true, update: false, delete: true })])).toEqual([
      'backup_key_custody_records: clinic_bypass holds INSERT, DELETE (it may only read)',
    ]);
    expect(bypassGrantProblems([{ ...readOnly('installation_states'), select: false }])).toEqual(['installation_states: clinic_bypass cannot read it']);
  });

  it('holds clinic_bypass to appending backup runs, never rewriting or truncating them', () => {
    const run = row('backup_runs', { update: false, delete: false });
    expect(bypassGrantProblems([run])).toEqual([]);
    expect(bypassGrantProblems([{ ...run, update: true }])).toEqual(['backup_runs: clinic_bypass holds UPDATE (it may only read and append)']);
    expect(bypassGrantProblems([{ ...run, delete: true }])).toEqual(['backup_runs: clinic_bypass holds DELETE (it may only read and append)']);
    expect(bypassGrantProblems([{ ...run, insert: false }])).toEqual(['backup_runs: clinic_bypass cannot append to it']);
  });

  it('sees the TRUNCATE the grant takes away rather than assuming it away', () => {
    // The privilege query returned a hard-coded `false` for TRUNCATE, so the revoke this PR relies on was invisible to the audit that is supposed to
    // notice it being dropped. These three cases are the ones that were not observable before.
    expect(bypassGrantProblems([row('backup_runs', { update: false, delete: false, truncate: true })])).toEqual([
      'backup_runs: clinic_bypass holds TRUNCATE (it may only read and append)',
    ]);
    expect(bypassGrantProblems([row('installation_states', { insert: false, update: false, delete: false, truncate: true })])).toEqual([
      'installation_states: clinic_bypass holds TRUNCATE (it may only read)',
    ]);
    // The two audit trails keep TRUNCATE, which is a different question and a filed one (#232): this rule must not invent a failure for it.
    expect(bypassGrantProblems([row('audit_logs', { update: false, delete: false, truncate: true })])).toEqual([]);
  });
});

describe('the migrated database and the CLI (C1-14)', () => {
  it('has no problem, read as clinic_app (the role rls-check runs as)', async () => {
    const db = new PrismaClient({ datasources: { db: { url: TEST_APP_DATABASE_URL } } });
    try {
      expect(await collectRlsProblems(db, 'clinic_app')).toEqual([]);
    } finally {
      await db.$disconnect();
    }
  });

  it('rls-check exits 0 as clinic_app, prints the new line, and exits 1 on a connection that can bypass row-level security', () => {
    const run = (url: string): { code: number; out: string } => {
      try {
        const out = execFileSync(process.execPath, [require.resolve('tsx/cli'), 'src/cli/rls-check.ts'], {
          cwd: path.resolve(__dirname, '../..'),
          env: { ...process.env, DATABASE_URL: url },
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { code: 0, out };
      } catch (error) {
        const failure = error as { status?: number; stdout?: string };
        return { code: failure.status ?? 1, out: failure.stdout ?? '' };
      }
    };
    const asApp = run(TEST_APP_DATABASE_URL);
    expect(asApp.out).toContain('Policies, ownership and grants: as reviewed');
    expect(asApp.code).toBe(0);
    const asOwner = run(TEST_DATABASE_URL);
    expect(asOwner.code).toBe(1);
    expect(asOwner.out).toContain('PROBLEM — the application role can bypass row-level security');
  }, 120_000);
});
