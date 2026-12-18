import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import { APPEND_ONLY_TABLES, BYPASS_APPEND_ONLY_RECORDS, BYPASS_APPEND_ONLY_TABLES, BYPASS_GROUP, BYPASS_READ_ONLY_TABLES, NO_DELETE_TABLES, PLATFORM_ONLY_TABLES, roleAttributes, roleStatements } from '../../src/cli/db-roles';
import { TEST_APP_DATABASE_URL, TEST_BYPASS_DATABASE_URL, TEST_DATABASE_URL } from '../setup/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

afterAll(disconnectDb); // the fixtures client of the audit-trail describe (one file-level hook, after every describe)

/**
 * 028 US1 (T004/T023): the role script builds idempotent statements, and the production start-up check refuses a
 * connection whose role is a superuser or bypasses row-level security.
 */
describe('db-roles statements', () => {
  it('repairs inherited access on PostgreSQL16 even when the owner is already a member', () => {
    const sql = roleStatements({}).join(';\n');
    expect(sql).toContain('server_version_num');
    expect(sql).toContain('WITH INHERIT TRUE');
    expect(sql).not.toContain("IF NOT pg_has_role(current_user, 'clinic_rls_bypass', 'MEMBER')");
    const mirrored = fs.readFileSync(path.resolve(__dirname, '../../prisma/roles.sql'), 'utf8');
    expect(mirrored).toContain('WITH INHERIT TRUE');
  });
  it('creates both roles idempotently and grants tables and sequences, with default privileges for later tables', () => {
    const sql = roleStatements({ app: "pa'ss", bypass: 'pb' }).join(';\n');
    expect(sql).toContain('NOSUPERUSER NOBYPASSRLS');
    expect(sql).toMatch(/clinic_bypass LOGIN NOSUPERUSER BYPASSRLS/);
    expect(sql).toContain("PASSWORD 'pa''ss'");
    expect(sql).toContain('ALTER DEFAULT PRIVILEGES');
    expect(sql).toContain('ON ALL SEQUENCES');
  });

  it('leaves passwords alone when none is given', () => {
    expect(roleStatements({}).join(';')).not.toContain('PASSWORD');
  });

  it('narrows the same tables in both routes: table for table, role for role, privilege for privilege', () => {
    // #215 and #226. `prisma/roles.sql` is the psql route and `db-roles.ts` is the CLI one, and for a while the freeze and the backup-run record
    // were narrowed in the CLI only - so an installation that applied the SQL by hand kept the hole the narrowing was written to close. Every test
    // that proved the freeze held was proving it about the route CI and Docker use.
    //
    // The comparison is an equality of the two parsed sets, not one side's list of tables checked against the other: a revoke added by hand to the
    // SQL route and not to the CLI is the same drift in the other direction, and a list check passes it.
    const revokes = (text: string): string[] =>
      [...text.matchAll(/REVOKE\s+([A-Za-z, ]+?)\s+ON\s+TABLE\s+public\.(\w+)\s+FROM\s+([A-Za-z_, ]+?)(?:;|'|$)/g)]
        .map(([, privileges, table, roles]) => {
          const list = (value: string) => value.split(',').map((item) => item.trim()).filter(Boolean).sort().join(', ');
          return `${table} | ${list(roles)} | ${list(privileges)}`;
        })
        .sort();
    const statements = revokes(roleStatements({}).join('\n'));
    const sql = revokes(fs.readFileSync(path.resolve(__dirname, '../../prisma/roles.sql'), 'utf8'));
    expect(statements.length).toBeGreaterThan(5); // the walk found the revokes rather than nothing to compare
    expect(sql).toEqual(statements);
  });
});

// D3 P1: managed PostgreSQL gives no superuser and no BYPASSRLS - the cross-organisation roles bypass the tenant policies by membership of a group role.
describe('db-roles without the BYPASSRLS attribute (D3 P1)', () => {
  const superuser = { superuser: true, bypassPolicies: false };

  it('a non-superuser owner never names SUPERUSER or BYPASSRLS (PostgreSQL refuses it) and still creates the group role, the memberships and the policies', () => {
    const managed = { superuser: false, bypassPolicies: true };
    const sql = roleStatements({ app: 'a', bypass: 'b' }, managed).join(';\n');
    expect(sql).not.toMatch(/\bNOSUPERUSER\b|\bSUPERUSER\b|\bBYPASSRLS\b|\bNOBYPASSRLS\b/);
    expect(sql).toContain(`CREATE ROLE ${BYPASS_GROUP} NOLOGIN NOCREATEDB NOCREATEROLE`);
    expect(sql).toContain(`GRANT ${BYPASS_GROUP} TO clinic_bypass`);
    expect(sql).toContain(`REVOKE ${BYPASS_GROUP} FROM clinic_app`);
    expect(sql).toContain(`format('GRANT ${BYPASS_GROUP} TO %I WITH INHERIT TRUE', current_user)`);
    expect(sql).not.toContain('CREATE POLICY');
  });

  it('a superuser keeps BYPASSRLS on clinic_bypass until every table has its policy, then drops it; the application role never has it', () => {
    expect(roleAttributes(superuser).clinic_bypass).toContain(' BYPASSRLS ');
    expect(roleAttributes({ superuser: true, bypassPolicies: true }).clinic_bypass).toContain('NOBYPASSRLS');
    for (const context of [superuser, { superuser: true, bypassPolicies: true }]) {
      expect(roleAttributes(context).clinic_app).toBe('LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE');
      expect(roleAttributes(context)[BYPASS_GROUP]).toContain('NOLOGIN');
    }
  });

  it('creates the group role before any statement that names it', () => {
    const statements = roleStatements({}, superuser);
    const group = statements.findIndex((s) => s.includes(`CREATE ROLE ${BYPASS_GROUP}`));
    const named = statements.findIndex((s, i) => i !== group && s.includes(BYPASS_GROUP));
    expect(group).toBe(0);
    expect(named).toBeGreaterThan(group);
  });

  it('creates no policy itself: policies are schema, and schema comes from migrations only', () => {
    const sql = roleStatements({ app: 'a', bypass: 'b' }, superuser).join('\n');
    expect(sql).not.toContain('CREATE POLICY');
    expect(fs.readFileSync(path.resolve(__dirname, '../../src/cli/db-roles.ts'), 'utf8')).not.toContain('CREATE POLICY "rls_bypass"');
  });

  it('prisma/roles.sql (the psql route) keeps the same rules', () => {
    const sql = fs.readFileSync(path.resolve(__dirname, '../../prisma/roles.sql'), 'utf8');
    expect(sql).toContain('CREATE ROLE clinic_rls_bypass NOLOGIN');
    expect(sql).toContain('GRANT clinic_rls_bypass TO clinic_bypass');
    expect(sql).toContain('REVOKE clinic_rls_bypass FROM clinic_app');
    expect(sql).not.toContain('CREATE POLICY');
    expect(sql).toContain('REVOKE DELETE ON TABLE public.einvoice_documents FROM clinic_app');
    expect(sql).toMatch(/\\if :su\nALTER ROLE clinic_app NOSUPERUSER NOBYPASSRLS;/);
  });
});

// Finish plan B4 (audit SEC-07): the application role holds nothing on the platform-only tables, and cannot write the migration ledger.
describe('platform-only tables are closed to the application role', () => {
  const owner = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
  afterAll(() => owner.$disconnect());

  const has = async (table: string, privilege: string, role = 'clinic_app'): Promise<boolean> =>
    (await owner.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT has_table_privilege('${role}', 'public.${table}', '${privilege}') AS ok`))[0].ok;

  it.each([...PLATFORM_ONLY_TABLES])('clinic_app has no privilege on %s, while clinic_bypass keeps them all (an append-only audit trail: all but UPDATE and DELETE)', async (table) => {
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      expect(await has(table, privilege)).toBe(false);
      // The operator audit trail is append-only for every role (the append-only describe below holds the details).
      const appendOnly = (BYPASS_APPEND_ONLY_TABLES as readonly string[]).includes(table) && (privilege === 'UPDATE' || privilege === 'DELETE');
      expect(await has(table, privilege, 'clinic_bypass')).toBe(!appendOnly);
    }
  });

  // 063 hardening: a signed e-invoice document is a tax record - read, insert and update stay, delete goes.
  it.each([...NO_DELETE_TABLES])('clinic_app may read, insert and update %s but never delete from it; clinic_bypass keeps delete for the clinic\'s own deletion', async (table) => {
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE']) expect(await has(table, privilege)).toBe(true);
    expect(await has(table, 'DELETE')).toBe(false);
    expect(await has(table, 'DELETE', 'clinic_bypass')).toBe(true);
  });

  it('holds no TRUNCATE on either audit trail, for either application role - which is why the trigger is the guarantee, not the grant', async () => {
    // #232: the claim this test replaces was wrong. TRUNCATE is never granted - the blanket grant names SELECT, INSERT, UPDATE and DELETE, and so do
    // the default privileges - so the statement-level BEFORE TRUNCATE guards are what actually keep either trail from being emptied.
    for (const table of ['audit_logs', 'platform_audit_logs']) {
      for (const role of ['clinic_app', 'clinic_bypass']) expect([table, role, await has(table, 'TRUNCATE', role)]).toEqual([table, role, false]);
    }
  });

  it('reads the migration ledger but never writes it; the clinic tables stay open', async () => {
    expect(await has('_prisma_migrations', 'SELECT')).toBe(true);
    for (const privilege of ['INSERT', 'UPDATE', 'DELETE']) expect(await has('_prisma_migrations', privilege)).toBe(false);
    expect(await has('patients', 'SELECT')).toBe(true);
    expect(await has('patients', 'INSERT')).toBe(true);
  });

  it('keeps a table the clinic side really uses: the permission catalogue is readable, the sign-up and site-event tables writable', async () => {
    expect(await has('permissions', 'SELECT')).toBe(true);
    for (const privilege of ['INSERT', 'UPDATE', 'DELETE']) expect(await has('permissions', privilege)).toBe(false); // read-only for the application role
    expect(await has('permissions', 'INSERT', 'clinic_bypass')).toBe(true);
    expect(await has('role_permissions', 'INSERT')).toBe(true); // the role editor is clinic data under row-level security
    expect(await has('pending_signups', 'INSERT')).toBe(true);
    expect(await has('site_events', 'INSERT')).toBe(true);
  });
});

// Spec §17 rule 1 (audit C1-14 follow-up): the audit trail is append-only for the application role - by privilege, not only by the trigger.
describe('the audit trails are append-only for the application and bypass roles', () => {
  const owner = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
  const app = new PrismaClient({ datasourceUrl: TEST_APP_DATABASE_URL });
  afterAll(async () => {
    await owner.$disconnect();
    await app.$disconnect();
  });

  const has = async (table: string, privilege: string, role: string): Promise<boolean> =>
    (await owner.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT has_table_privilege('${role}', 'public.${table}', '${privilege}') AS ok`))[0].ok;

  it.each([...APPEND_ONLY_TABLES])('clinic_app reads and appends to %s but holds neither UPDATE nor DELETE', async (table) => {
    expect(await has(table, 'SELECT', 'clinic_app')).toBe(true);
    expect(await has(table, 'INSERT', 'clinic_app')).toBe(true);
    for (const privilege of ['UPDATE', 'DELETE', 'TRUNCATE']) expect(await has(table, privilege, 'clinic_app')).toBe(false);
  });

  it.each([...BYPASS_APPEND_ONLY_TABLES])('clinic_bypass reads and appends to %s but holds neither UPDATE nor DELETE (both audit trails have immutability triggers)', async (table) => {
    expect(await has(table, 'SELECT', 'clinic_bypass')).toBe(true);
    expect(await has(table, 'INSERT', 'clinic_bypass')).toBe(true);
    for (const privilege of ['UPDATE', 'DELETE']) expect(await has(table, privilege, 'clinic_bypass')).toBe(false);
  });

  it('platform_audit_logs stays closed to the application role altogether', async () => {
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) expect(await has('platform_audit_logs', privilege, 'clinic_app')).toBe(false);
  });

  it('both ways of running the role script (the statements and prisma/roles.sql) take UPDATE and DELETE back after the blanket grant, for both roles', () => {
    const statements = roleStatements({ app: 'a', bypass: 'b' });
    const blanket = statements.findIndex((s) => s.startsWith('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES'));
    const sql = fs.readFileSync(path.resolve(__dirname, '../../prisma/roles.sql'), 'utf8');
    const revokes = [
      'REVOKE UPDATE, DELETE ON TABLE public.audit_logs FROM clinic_app',
      'REVOKE UPDATE, DELETE ON TABLE public.audit_logs FROM clinic_bypass',
      'REVOKE UPDATE, DELETE ON TABLE public.platform_audit_logs FROM clinic_bypass',
    ];
    expect(blanket).toBeGreaterThan(-1);
    for (const revoke of revokes) {
      expect(statements.findIndex((s) => s.includes(revoke))).toBeGreaterThan(blanket);
      expect(sql.indexOf(revoke)).toBeGreaterThan(sql.indexOf('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES'));
    }
  });

  it('the audited role is refused by the privilege on both audit trails, and the operator trail still takes inserts', async () => {
    const bypass = new PrismaClient({ datasourceUrl: TEST_BYPASS_DATABASE_URL });
    try {
      for (const sql of [
        'UPDATE audit_logs SET description = description WHERE false',
        'DELETE FROM audit_logs WHERE false',
        'UPDATE platform_audit_logs SET action = action WHERE false',
        'DELETE FROM platform_audit_logs WHERE false',
      ]) {
        await expect(bypass.$executeRawUnsafe(sql)).rejects.toThrow(/permission denied for table (platform_)?audit_logs/);
      }
      const written = await bypass.$executeRawUnsafe(`INSERT INTO platform_audit_logs (id, action, outcome) VALUES (gen_random_uuid(), 'test.grants', 'success')`);
      expect(written).toBe(1);
    } finally {
      await bypass.$disconnect();
    }
  });

  it('the application role is refused by the privilege (not the trigger) and a foreign key\'s SET NULL does not depend on the grant', async () => {
    await resetDb();
    const ctx = await seedOrgBranchAdmin();
    const second = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SEC' } });
    await prisma.auditLog.create({
      data: { organization_id: ctx.organizationId, branch_id: second.id, user_id: ctx.userId, action: 'create', entity_type: 'test', entity_id: ctx.userId, description: 'x' },
    });
    // `WHERE false` touches no row, so the trigger never runs: only a missing privilege can refuse these.
    for (const sql of ['UPDATE audit_logs SET description = description WHERE false', 'DELETE FROM audit_logs WHERE false']) {
      await expect(app.$executeRawUnsafe(sql)).rejects.toThrow(/permission denied for table audit_logs/);
    }
    // Deleting a branch an audit row points at fires the foreign key's SET NULL on audit_logs. That action runs as the table owner: the application
    // role needs no grant for it, and the immutability trigger still refuses it - the same answer as before the grants were taken back.
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.organization_id', ${ctx.organizationId}, true)`;
        await tx.$executeRawUnsafe(`DELETE FROM branches WHERE id = '${second.id}'`);
      })
    ).rejects.toThrow(/audit logs are immutable/);
    expect(await prisma.auditLog.count({ where: { branch_id: second.id } })).toBe(1);
  });
});

describe('start-up role check', () => {
  const probe = async (url: string, production: boolean) => {
    jest.resetModules();
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url;
    try {
      const db = await import('../../src/config/db');
      const warn = jest.fn();
      const result = await db.assertApplicationRoleIsSafe({ production, warn }).then(() => 'ok', (err: Error) => err.message);
      await db.basePrisma.$disconnect();
      return { result, warn };
    } finally {
      process.env.DATABASE_URL = previous;
    }
  };

  it('refuses a superuser connection in production and only warns in development', async () => {
    const superUser = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    await superUser.$disconnect();
    const production = await probe(TEST_DATABASE_URL, true);
    expect(production.result).toMatch(/bypasses row-level security/);
    const development = await probe(TEST_DATABASE_URL, false);
    expect(development.result).toBe('ok');
    expect(development.warn).toHaveBeenCalledTimes(1);
  });
});
