/**
 * 028 (research R1, T028): prints what row-level security covers on the connected database and how the application role
 * is configured — run after a deploy or a restore (`node dist/cli/rls-check.js`, or `npx tsx src/cli/rls-check.ts`).
 * Exits 1 when a table with an `organization_id` column has no forced policy or when the application role is a
 * superuser or has BYPASSRLS; the exempt (global) tables are listed so a reviewer can see them. C1-14: it also exits 1 when a
 * policy is not the reviewed one, a role the application uses owns a table, or the application role's privileges differ from db-roles.
 */
import dotenv from 'dotenv';

dotenv.config();

import { PrismaClient } from '@prisma/client';
import { BLIND_BYPASS_REPAIR, bypassReach } from '../shared/bypass-role';
import { NON_OWNER_ROLES, collectRlsProblems } from './rls-expectations';

/** 068: the snapshot importer checks clinic_app through its owner connection without Redis or a second URL. */
export const checkRls = async (db: PrismaClient, appRole?: string, output: (line: string) => void = console.log, bypassRole = 'clinic_bypass'): Promise<string[]> => {
  const [role] = await db.$queryRaw<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean; bypass_member: boolean }[]>`
    SELECT rolname, rolsuper, rolbypassrls,
           (EXISTS (SELECT 1 FROM pg_roles g WHERE g.rolname = 'clinic_rls_bypass') AND pg_has_role(COALESCE(${appRole ?? null}, current_user::text), 'clinic_rls_bypass', 'MEMBER')) AS bypass_member
    FROM pg_roles WHERE rolname::text = COALESCE(${appRole ?? null}, current_user::text)`;
  const tables = await db.$queryRaw<{ relname: string; rls: boolean; forced: boolean; policies: number; bypass_policies: number; has_org: boolean }[]>`
    SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
           (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies,
           (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass') AS bypass_policies,
           EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'organization_id') AS has_org
    FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace ORDER BY c.relname`;

  const covered = tables.filter((t) => t.rls && t.forced && t.policies > 0);
  const exempt = tables.filter((t) => !(t.rls || t.policies));
  // `installation_identities` is exempt on the same ground as `platform_audit_logs`: its `organization_id` is nullable and empty until the platform
  // records the clinic, so there is no tenant to scope the row by before the registration exists (T031-03, `tests/architecture/rls`).
  const broken = tables.filter((t) => (t.has_org || t.policies > 0 || t.rls) && !(t.rls && t.forced && t.policies > 0) && !['leads', 'platform_audit_logs', 'installation_identities'].includes(t.relname));

  // D3 P1: every table under row-level security carries the permissive `rls_bypass` policy beside its tenant policy - the audited client and the
  // migration owner reach every row through it (membership of clinic_rls_bypass), not through the BYPASSRLS attribute.
  const unbypassable = tables.filter((t) => t.rls && t.bypass_policies === 0);

  // C1-08: every foreign key between two clinic tables (single column, both sides with a NOT NULL organization_id) has its parent-tenant guard,
  // and no guard is left without its key - the same catalogue tests/rls/parent-tenant.test.ts checks, so a production database can be checked
  // without the test suite. A missing guard is repaired by `SELECT public.ensure_parent_tenant_guards();` (as the migration owner).
  const guards = await db.$queryRaw<{ child: string; child_column: string; parent: string; guard: string; present: boolean }[]>`
    SELECT cl.relname AS child, ch.attname AS child_column, pl.relname AS parent,
           'ptg_' || left(cl.relname || '_' || ch.attname, 40) || '_' || left(md5(cl.relname || '.' || c.conname), 8) AS guard,
           EXISTS (SELECT 1 FROM pg_trigger tg WHERE NOT tg.tgisinternal AND tg.tgrelid = c.conrelid
                    AND tg.tgname = 'ptg_' || left(cl.relname || '_' || ch.attname, 40) || '_' || left(md5(cl.relname || '.' || c.conname), 8)) AS present
      FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid AND cl.relnamespace = 'public'::regnamespace
      JOIN pg_class pl ON pl.oid = c.confrelid AND pl.relnamespace = 'public'::regnamespace
      JOIN pg_attribute ch ON ch.attrelid = c.conrelid AND ch.attnum = c.conkey[1]
     WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND ch.attname <> 'organization_id'
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'organization_id' AND x.attnotnull AND NOT x.attisdropped)
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'organization_id' AND x.attnotnull AND NOT x.attisdropped)`;
  const unguarded = guards.filter((g) => !g.present);
  const expectedGuards = new Set(guards.map((g) => g.guard));
  const presentGuards = await db.$queryRaw<{ tgname: string; child: string }[]>`
    SELECT tg.tgname, cl.relname AS child FROM pg_trigger tg JOIN pg_class cl ON cl.oid = tg.tgrelid
     WHERE NOT tg.tgisinternal AND cl.relnamespace = 'public'::regnamespace AND starts_with(tg.tgname, 'ptg_')`;
  const staleGuards = presentGuards.filter((g) => !expectedGuards.has(g.tgname));

  output(`Application role: ${role?.rolname} (superuser: ${role?.rolsuper}, bypassrls: ${role?.rolbypassrls}, member of clinic_rls_bypass: ${role?.bypass_member})`);
  output(`Covered by a forced policy (${covered.length}): ${covered.map((t) => t.relname).join(', ')}`);
  output(`Without row-level security (${exempt.length}): ${exempt.map((t) => t.relname).join(', ')}`);
  if (broken.length) output(`PROBLEM — tenant tables without a forced policy: ${broken.map((t) => t.relname).join(', ')}`);
  if (unbypassable.length) output(`PROBLEM — tables under row-level security without the rls_bypass policy (run npm run db:roles / node dist/cli/db-roles.js): ${unbypassable.map((t) => t.relname).join(', ')}`);
  output(`Parent-tenant guards: ${guards.length - unguarded.length} of ${guards.length} foreign keys guarded`);
  if (unguarded.length) output(`PROBLEM — foreign keys without a parent-tenant guard (run SELECT public.ensure_parent_tenant_guards(); as the migration owner): ${unguarded.map((g) => `${g.child}.${g.child_column} -> ${g.parent}`).join(', ')}`);
  if (staleGuards.length) output(`PROBLEM — parent-tenant guards whose foreign key no longer exists (run SELECT public.ensure_parent_tenant_guards(); as the migration owner): ${staleGuards.map((g) => `${g.child}: ${g.tgname}`).join(', ')}`);
  const roleUnsafe =!role || role.rolsuper || role.rolbypassrls || role.bypass_member;
  if (roleUnsafe) output('PROBLEM — the application role can bypass row-level security (superuser, BYPASSRLS or a member of clinic_rls_bypass; connect as clinic_app; npm run db:roles).');

  // #915: the other direction. Skipped when the role does not exist on this server, as its grants are below.
  const bypass = await bypassReach(db, bypassRole);
  const blind = bypass !== undefined && !bypass.reads;
  if (blind) output(`PROBLEM — ${bypassRole} reads no rows: it is not in clinic_rls_bypass, so nobody can sign in (${BLIND_BYPASS_REPAIR}).`);

  // C1-14: the policies are exactly the reviewed ones (not just text that mentions the organisation setting), the application and bypass roles own no
  // table, and the application role holds exactly the privileges db-roles gives it. Same rules as tests/cli/rls-check.test.ts (cli/rls-expectations.ts).
  const connectedAs = role?.rolname ?? 'clinic_app';
  const detail = await collectRlsProblems(db, connectedAs, role?.rolsuper ? NON_OWNER_ROLES : [...new Set([connectedAs, ...NON_OWNER_ROLES])]);
  output(`Policies, ownership and grants: ${detail.length ? `${detail.length} problem(s)` : 'as reviewed'}`);
  for (const problem of detail) output(`PROBLEM — ${problem}`);
  return [
    ...broken.map((t) => `${t.relname}: missing forced policy`),
    ...unbypassable.map((t) => `${t.relname}: missing bypass policy`),
    ...unguarded.map((g) => `${g.child}.${g.child_column}: missing parent guard`),
    ...staleGuards.map((g) => `${g.child}: stale parent guard`),
    ...(roleUnsafe ? ['Unsafe application role'] : []), ...(blind ? [`${bypassRole}: reads no rows`] : []), ...detail,
  ];
};

const main = async (): Promise<number> => {
  const db = new PrismaClient();
  try {
    return (await checkRls(db)).length ? 1 : 0;
  } finally {
    await db.$disconnect();
  }
};

if (require.main === module) main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
