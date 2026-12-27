import { PrismaClient } from '@prisma/client';
import { BLIND_BYPASS_REPAIR, bypassReach } from '../shared/bypass-role';
import { env } from './env';

/**
 * 028 (research R1, constitution 1.4.0): the audited cross-organisation client. It connects as `clinic_bypass` — a role
 * that bypasses row-level security — through `DATABASE_BYPASS_URL`. Only an allow-listed set of callers may import
 * this module (`tests/architecture/bypass-usage.test.ts`): the platform console, usage and job fan-out, provisioning,
 * sign-in look-ups by e-mail / id, webhook routing, the leads and registry modules, and scripts / CLIs. Everything else
 * uses `config/db.ts`, whose queries carry the organisation. Development without a bypass URL falls back to
 * `DATABASE_URL` (a superuser there bypasses anyway); production refuses to start without it (`config/env.ts`).
 */
export const bypassDb = new PrismaClient({
  datasources: { db: { url: env.DATABASE_BYPASS_URL ?? env.DATABASE_URL } },
});

/**
 * #915: the counterpart of `assertApplicationRoleIsSafe`. When this connection cannot get past the policies nobody can sign in, and a setup
 * run over the installation finds no clinic and creates a second one. Production refuses to start; development only warns.
 */
export const assertBypassRoleReads = async (
  report: { production: boolean; warn: (message: string) => void },
  db: Pick<PrismaClient, '$queryRaw'> = bypassDb
): Promise<void> => {
  const reach = await bypassReach(db);
  if (reach?.reads) return;
  const message = `The bypass database role "${reach?.role ?? 'unknown'}" reads no rows: it is not in clinic_rls_bypass, so nobody can sign in - ${BLIND_BYPASS_REPAIR}`;
  if (report.production) throw new Error(message);
  report.warn(message);
};

// No default export, deliberately (#902): `import prisma from ".../db-bypass"` reads as the ordinary client on queries the row-level policies
// do not filter. A default import is a compile error instead, so the name at the top of a file always says which client it is.
