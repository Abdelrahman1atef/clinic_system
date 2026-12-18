/**
 * Audit C1-14: what `rls-check` (and tests/cli/rls-check.test.ts) hold the database to beyond "every tenant table has a forced policy" -
 * the policies are exactly the reviewed ones (not merely a text containing the organisation setting), the application and bypass roles own no
 * table, and the application role holds exactly the privileges `db-roles` gives it. The rules are pure functions over catalogue rows, so the
 * negative cases are tested without a broken database; `collectRlsProblems` reads the rows (it needs only what `clinic_app` itself may read).
 */
import type { PrismaClient } from '@prisma/client';
import { APPEND_ONLY_TABLES, BYPASS_APPEND_ONLY_RECORDS, BYPASS_APPEND_ONLY_TABLES, BYPASS_READ_ONLY_TABLES, NO_DELETE_TABLES, PLATFORM_ONLY_TABLES } from './db-roles';

export const TENANT_POLICY = 'tenant_isolation';
export const BYPASS_POLICY = 'rls_bypass';
export const BYPASS_GROUP_ROLE = 'clinic_rls_bypass';

/** The roles that must own no table: the migration owner alone owns the schema (spec P58). */
export const NON_OWNER_ROLES = ['clinic_app', 'clinic_bypass', BYPASS_GROUP_ROLE];

/** Tables the application role holds nothing on (db-roles: REVOKE ALL) - the platform-only tables and the people (identities). */
export const APP_ROLE_CLOSED_TABLES: readonly string[] = ['identities', ...PLATFORM_ONLY_TABLES];
/** Tables the application role may read but never write (db-roles: REVOKE INSERT, UPDATE, DELETE, TRUNCATE). */
export const APP_ROLE_READ_ONLY_TABLES: readonly string[] = [
  '_prisma_migrations',
  'permissions',
  // 079 T039-01 / T071-02 / T038-02: written by the installation, not by the running application - `db-roles.ts` revokes the writes from both
  // application roles. Listed here so `rls-check` notices the day a revoke is dropped instead of the day something writes the row.
  'installation_states',
  'backup_runs',
  'backup_key_custody_records',
];
/** Tables the application role may read and append to but never change or delete from (db-roles: REVOKE UPDATE, DELETE - spec §17 rule 1). */
export const APP_ROLE_APPEND_ONLY_TABLES: readonly string[] = [...APPEND_ONLY_TABLES];
/**
 * Tables the bypass role may read but never write (#226). The installation-written tables are the ones that matter: the recovery freeze and the
 * key custody record are written by CLIs on the owner connection, and `clinic_bypass` is the connection `backup.sh` runs on and the application's
 * audited client. A revoke dropped from one role left the other connection able to write the row, which is why both are audited now.
 */
export const BYPASS_ROLE_READ_ONLY_TABLES: readonly string[] = [...BYPASS_READ_ONLY_TABLES];
/** Tables the application role reads, inserts into and updates (their bookkeeping columns change) but never deletes from - a signed e-invoice document is a tax record (db-roles: REVOKE DELETE). */
export const APP_ROLE_NO_DELETE_TABLES: readonly string[] = [...NO_DELETE_TABLES];
/** Privileges the application role has on no table at all (default privileges grant select, insert, update and delete only). */
export const NEVER_GRANTED = ['TRUNCATE', 'REFERENCES', 'TRIGGER'] as const;

const SETTING = `(NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid`;

/** Every tenant table is keyed by `organization_id`, except the organisation itself. */
export const canonicalTenantExpression = (table: string): string => `(${table === 'organizations' ? 'id' : 'organization_id'} = ${SETTING})`;

/** Case, spacing and parentheses are how a server version prints an expression; the token sequence is what the rule compares. */
export const normaliseExpression = (expression: string | null): string => (expression ?? '').toLowerCase().replace(/[\s()]/g, '');

export interface PolicyRow {
  tablename: string;
  policyname: string;
  cmd: string;
  permissive: string;
  roles: string;
  qual: string | null;
  with_check: string | null;
}

export interface OwnerRow {
  tablename: string;
  tableowner: string;
}

export interface PrivilegeRow {
  relname: string;
  select: boolean;
  insert: boolean;
  update: boolean;
  delete: boolean;
  truncate: boolean;
  references: boolean;
  trigger: boolean;
}

/** Every table under a policy has the reviewed tenant policy and the bypass group's policy, and nothing else. */
export const policyProblems = (rows: PolicyRow[]): string[] => {
  const problems: string[] = [];
  const tables = [...new Set(rows.map((r) => r.tablename))].sort();
  for (const table of tables) {
    const own = rows.filter((r) => r.tablename === table);
    for (const stray of own.filter((r) => ![TENANT_POLICY, BYPASS_POLICY].includes(r.policyname))) problems.push(`${table}: unreviewed policy "${stray.policyname}"`);
    const tenant = own.filter((r) => r.policyname === TENANT_POLICY);
    const bypass = own.filter((r) => r.policyname === BYPASS_POLICY);
    if (tenant.length !== 1) problems.push(`${table}: expected one "${TENANT_POLICY}" policy, found ${tenant.length}`);
    if (bypass.length !== 1) problems.push(`${table}: expected one "${BYPASS_POLICY}" policy, found ${bypass.length}`);
    const wanted = normaliseExpression(canonicalTenantExpression(table));
    for (const p of tenant) {
      if (p.cmd !== 'ALL') problems.push(`${table}: tenant policy applies to ${p.cmd}, not ALL commands`);
      if (p.permissive !== 'PERMISSIVE') problems.push(`${table}: tenant policy is ${p.permissive}`);
      if (p.roles !== '{public}') problems.push(`${table}: tenant policy is limited to roles ${p.roles}`);
      if (normaliseExpression(p.qual) !== wanted) problems.push(`${table}: tenant policy USING is not the canonical expression (${p.qual})`);
      if (normaliseExpression(p.with_check) !== wanted) problems.push(`${table}: tenant policy WITH CHECK is not the canonical expression (${p.with_check})`);
    }
    for (const p of bypass) {
      if (p.cmd !== 'ALL' || p.permissive !== 'PERMISSIVE') problems.push(`${table}: bypass policy is ${p.permissive} for ${p.cmd}, not PERMISSIVE for ALL`);
      if (p.roles !== `{${BYPASS_GROUP_ROLE}}`) problems.push(`${table}: bypass policy applies to ${p.roles}, not to ${BYPASS_GROUP_ROLE} alone`);
      if (normaliseExpression(p.qual) !== 'true' || normaliseExpression(p.with_check) !== 'true') problems.push(`${table}: bypass policy is not plain true (${p.qual} / ${p.with_check})`);
    }
  }
  return problems;
};

/** The application and bypass roles own no table (an owner is exempt from row-level security unless forced, and may change grants). */
export const ownerProblems = (rows: OwnerRow[], roles: readonly string[] = NON_OWNER_ROLES): string[] =>
  rows.filter((r) => roles.includes(r.tableowner)).map((r) => `${r.tablename}: owned by ${r.tableowner}`).sort();

/** Spec §17: `role` reads and appends to the audit trails and holds neither UPDATE nor DELETE on them (the message names the role). */
export const appendOnlyProblems = (rows: PrivilegeRow[], tables: readonly string[], role: string): string[] => {
  const problems: string[] = [];
  const byTable = new Map(rows.map((r) => [r.relname, r]));
  for (const table of tables) {
    const row = byTable.get(table);
    if (!row) continue; // a table of a feature not migrated yet
    if (!row.select || !row.insert) problems.push(`${table}: ${role} cannot ${row.select ? 'append to' : 'read'} it`);
    const held = (['update', 'delete'] as const).filter((p) => row[p]);
    if (held.length) problems.push(`${table}: ${role} holds ${held.join(', ').toUpperCase()} (it may only read and append)`);
  }
  return problems;
};

/** `role` reads, inserts into and updates the tables (their bookkeeping columns change) and never deletes from them (the message names the role). */
export const noDeleteProblems = (rows: PrivilegeRow[], tables: readonly string[], role: string): string[] => {
  const problems: string[] = [];
  const byTable = new Map(rows.map((r) => [r.relname, r]));
  for (const table of tables) {
    const row = byTable.get(table);
    if (!row) continue; // a table of a feature not migrated yet
    const missing = (['select', 'insert', 'update'] as const).filter((p) => !row[p]);
    if (missing.length) problems.push(`${table}: ${role} lacks ${missing.join(', ').toUpperCase()} (it must read, insert and update)`);
    if (row.delete) problems.push(`${table}: ${role} holds DELETE (it may read, insert and update, never delete)`);
  }
  return problems;
};

/** `role` reads the tables and holds no INSERT, UPDATE, DELETE or TRUNCATE on them (the message names the role). */
export const readOnlyProblems = (rows: PrivilegeRow[], tables: readonly string[], role: string): string[] => {
  const problems: string[] = [];
  const byTable = new Map(rows.map((r) => [r.relname, r]));
  for (const table of tables) {
    const row = byTable.get(table);
    if (!row) continue; // a table of a feature not migrated yet
    if (!row.select) problems.push(`${table}: ${role} cannot read it`);
    const held = (['insert', 'update', 'delete', 'truncate'] as const).filter((p) => row[p]);
    if (held.length) problems.push(`${table}: ${role} holds ${held.join(', ').toUpperCase()} (it may only read)`);
  }
  return problems;
};

/**
 * The bypass role's privileges: append-only on the audit trails and the backup-run record, read-only on the installation-written tables (the rows
 * come from `collectRlsProblems`; empty when the role does not exist on this server).
 */
export const bypassGrantProblems = (rows: PrivilegeRow[]): string[] => {
  const byTable = new Map(rows.map((r) => [r.relname, r]));
  return [
    ...readOnlyProblems(rows, BYPASS_ROLE_READ_ONLY_TABLES, 'clinic_bypass'),
    ...appendOnlyProblems(rows, [...BYPASS_APPEND_ONLY_TABLES, ...BYPASS_APPEND_ONLY_RECORDS], 'clinic_bypass'),
    // The record of backup runs loses TRUNCATE as well (db-roles), and the query reads that privilege instead of asserting it away: a revoke the
    // audit cannot see is a revoke that can be dropped without anything going red. The two audit trails keep TRUNCATE - see #232.
    ...BYPASS_APPEND_ONLY_RECORDS.filter((table) => byTable.get(table)?.truncate).map(
      (table) => `${table}: clinic_bypass holds TRUNCATE (it may only read and append)`,
    ),
  ];
};

/** The application role's privileges are exactly the intended ones (see the constants above). */
export const grantProblems = (rows: PrivilegeRow[], appRole = 'clinic_app'): string[] => {
  const problems: string[] = [];
  const byTable = new Map(rows.map((r) => [r.relname, r]));
  for (const table of APP_ROLE_CLOSED_TABLES) {
    const row = byTable.get(table);
    if (!row) continue; // a table of a feature not migrated yet
    const held = (['select', 'insert', 'update', 'delete'] as const).filter((p) => row[p]);
    if (held.length) problems.push(`${table}: the application role holds ${held.join(', ').toUpperCase()} (it must hold nothing)`);
  }
  for (const table of APP_ROLE_READ_ONLY_TABLES) {
    const row = byTable.get(table);
    if (!row) continue;
    if (!row.select) problems.push(`${table}: the application role cannot read it`);
    const held = (['insert', 'update', 'delete'] as const).filter((p) => row[p]);
    if (held.length) problems.push(`${table}: the application role holds ${held.join(', ').toUpperCase()} (it may only read)`);
  }
  problems.push(...appendOnlyProblems(rows, APP_ROLE_APPEND_ONLY_TABLES, appRole));
  problems.push(...noDeleteProblems(rows, APP_ROLE_NO_DELETE_TABLES, appRole));
  for (const row of rows) {
    const held = NEVER_GRANTED.filter((p) => row[p.toLowerCase() as 'truncate' | 'references' | 'trigger']);
    if (held.length) problems.push(`${row.relname}: the application role holds ${held.join(', ')}`);
  }
  return problems;
};

/** Reads the catalogue rows and applies the three rules; `appRole` is the role whose privileges are checked, `ownerRoles` the roles that must own nothing. */
export const collectRlsProblems = async (db: Pick<PrismaClient, '$queryRaw'>, appRole: string, ownerRoles: readonly string[] = NON_OWNER_ROLES): Promise<string[]> => {
  const policies = await db.$queryRaw<PolicyRow[]>`
    SELECT tablename::text, policyname::text, cmd::text, permissive::text, roles::text, qual, with_check
      FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname`;
  const owners = await db.$queryRaw<OwnerRow[]>`SELECT tablename::text, tableowner::text FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`;
  const privileges = await db.$queryRaw<PrivilegeRow[]>`
    SELECT c.relname::text,
           has_table_privilege(${appRole}, c.oid, 'SELECT') AS "select", has_table_privilege(${appRole}, c.oid, 'INSERT') AS "insert",
           has_table_privilege(${appRole}, c.oid, 'UPDATE') AS "update", has_table_privilege(${appRole}, c.oid, 'DELETE') AS "delete",
           has_table_privilege(${appRole}, c.oid, 'TRUNCATE') AS "truncate", has_table_privilege(${appRole}, c.oid, 'REFERENCES') AS "references",
           has_table_privilege(${appRole}, c.oid, 'TRIGGER') AS "trigger"
      FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace ORDER BY c.relname`;
  // The audited cross-organisation role, over every table: its two audit trails and the backup-run record are append-only, and the tables the
  // installation writes are read-only for it (#226). Skipped when the role does not exist on this server (a bare development database).
  const bypassPrivileges = await db.$queryRaw<PrivilegeRow[]>`
    SELECT c.relname::text,
           has_table_privilege('clinic_bypass', c.oid, 'SELECT') AS "select", has_table_privilege('clinic_bypass', c.oid, 'INSERT') AS "insert",
           has_table_privilege('clinic_bypass', c.oid, 'UPDATE') AS "update", has_table_privilege('clinic_bypass', c.oid, 'DELETE') AS "delete",
           has_table_privilege('clinic_bypass', c.oid, 'TRUNCATE') AS "truncate",
           has_table_privilege('clinic_bypass', c.oid, 'REFERENCES') AS "references",
           has_table_privilege('clinic_bypass', c.oid, 'TRIGGER') AS "trigger"
      FROM pg_class c
     WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
       AND EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = 'clinic_bypass')
     ORDER BY c.relname`;
  return [
    ...policyProblems(policies).map((p) => `policy - ${p}`),
    ...ownerProblems(owners, ownerRoles).map((p) => `owner - ${p}`),
    ...grantProblems(privileges, appRole).map((p) => `grant - ${p}`),
    ...bypassGrantProblems(bypassPrivileges).map((p) => `grant - ${p}`),
  ];
};
