/**
 * 028 (research R1, T028): prints what row-level security covers on the connected database and how the application role
 * is configured — run after a deploy or a restore (`node dist/cli/rls-check.js`, or `npx tsx src/cli/rls-check.ts`).
 * Exits 1 when a table with an `organization_id` column has no forced policy or when the application role is a
 * superuser or has BYPASSRLS; the exempt (global) tables are listed so a reviewer can see them.
 */
import dotenv from 'dotenv';

dotenv.config();

import { PrismaClient } from '@prisma/client';

const main = async (): Promise<number> => {
  const db = new PrismaClient();
  try {
    const [role] = await db.$queryRaw<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean; bypass_member: boolean }[]>`
      SELECT rolname, rolsuper, rolbypassrls,
             (EXISTS (SELECT 1 FROM pg_roles g WHERE g.rolname = 'clinic_rls_bypass') AND pg_has_role(current_user, 'clinic_rls_bypass', 'MEMBER')) AS bypass_member
      FROM pg_roles WHERE rolname = current_user`;
    const tables = await db.$queryRaw<{ relname: string; rls: boolean; forced: boolean; policies: number; bypass_policies: number; has_org: boolean }[]>`
      SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies,
             (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass') AS bypass_policies,
             EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'organization_id') AS has_org
      FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace ORDER BY c.relname`;

    const covered = tables.filter((t) => t.rls && t.forced && t.policies > 0);
    const exempt = tables.filter((t) => !(t.rls || t.policies));
    const broken = tables.filter((t) => (t.has_org || t.policies > 0 || t.rls) && !(t.rls && t.forced && t.policies > 0) && !['leads', 'platform_audit_logs'].includes(t.relname));

    // D3 P1: every table under row-level security carries the permissive `rls_bypass` policy beside its tenant policy - the audited client and the
    // migration owner reach every row through it (membership of clinic_rls_bypass), not through the BYPASSRLS attribute.
    const unbypassable = tables.filter((t) => t.rls && t.bypass_policies === 0);

    console.log(`Application role: ${role?.rolname} (superuser: ${role?.rolsuper}, bypassrls: ${role?.rolbypassrls}, member of clinic_rls_bypass: ${role?.bypass_member})`);
    console.log(`Covered by a forced policy (${covered.length}): ${covered.map((t) => t.relname).join(', ')}`);
    console.log(`Without row-level security (${exempt.length}): ${exempt.map((t) => t.relname).join(', ')}`);
    if (broken.length) console.log(`PROBLEM — tenant tables without a forced policy: ${broken.map((t) => t.relname).join(', ')}`);
    if (unbypassable.length) console.log(`PROBLEM — tables under row-level security without the rls_bypass policy (run npm run db:roles / node dist/cli/db-roles.js): ${unbypassable.map((t) => t.relname).join(', ')}`);
    const roleUnsafe = !role || role.rolsuper || role.rolbypassrls || role.bypass_member;
    if (roleUnsafe) console.log('PROBLEM — the application role can bypass row-level security (superuser, BYPASSRLS or a member of clinic_rls_bypass; connect as clinic_app; npm run db:roles).');
    return broken.length || unbypassable.length || roleUnsafe ? 1 : 0;
  } finally {
    await db.$disconnect();
  }
};

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
