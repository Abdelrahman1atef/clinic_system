import type { PrismaClient } from '@prisma/client';

/**
 * #915: whether a role gets past row-level security, asked of the database: by attribute, or by using `clinic_rls_bypass`, the group every
 * `rls_bypass` policy names. `USAGE`, not `MEMBER`: a membership that is not inherited does not open the policies. Undefined when there is no
 * such role. Without a role, it asks about the one that is connected.
 *
 * It matters because the failure is silent. A role outside the group gets no error, only empty answers, and its inserts still succeed.
 */
export const bypassReach = async (
  db: Pick<PrismaClient, '$queryRaw'>,
  role: string | null = null
): Promise<{ role: string; reads: boolean } | undefined> => {
  const [row] = await db.$queryRaw<{ role: string; reads: boolean }[]>`
    SELECT r.rolname::text AS role,
           (r.rolsuper OR r.rolbypassrls OR EXISTS (
             SELECT 1 FROM pg_roles g WHERE g.rolname = 'clinic_rls_bypass' AND pg_has_role(r.oid, g.oid, 'USAGE'))) AS reads
      FROM pg_roles r WHERE r.rolname::text = COALESCE(${role}, current_user::text)`;
  return row;
};

export const BLIND_BYPASS_REPAIR = 'run npm run db:roles, or node dist/cli/db-roles.js on an installation';
