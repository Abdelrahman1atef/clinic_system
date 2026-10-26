/**
 * 035 (MVP v1.31 §6 rule 28, research R8): the identity migration's check — run before the deploy (it reports what the
 * migration would do and anything that would stop it) and after (it proves one person per staff row and no drift).
 * `node dist/cli/identity-check.js [--json]` (or `npx tsx scripts/identity-check.ts`). Reads only; exits 1 on a problem.
 *
 * 043 (audit 2026-10-25 DOC-OPS-08): it reads through the bypass connection (`DATABASE_BYPASS_URL`, else the owner's
 * `DATABASE_MIGRATION_URL`). Through `DATABASE_URL` — the application role `clinic_app` in production — `users` is under
 * forced row-level security and `identities` is revoked: before 035 it counted no staff and said "No problem found" (a
 * false all-clear), after 035 it was refused.
 */
import dotenv from 'dotenv';

dotenv.config();

import { PrismaClient } from '@prisma/client';
import { expandEnvVars } from '../config/expand-env';

export interface IdentityReport {
  phase: 'before' | 'after';
  staff: number;
  identities: number | null;
  /** Staff e-mails that differ only by letter case — the migration refuses to merge them into one person. */
  case_clashes: string[];
  /** After: people with no staff row left that were not anonymised. */
  orphan_identities: number;
  /** After: staff rows whose e-mail copy differs from their person's sign-in e-mail. */
  email_drift: number;
  /** After: people with more than one clinic. */
  multi_clinic_people: number;
  problems: string[];
}

export const checkIdentities = async (db: PrismaClient): Promise<IdentityReport> => {
  const [{ exists }] = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('public.identities') IS NOT NULL AS "exists"`;
  const [{ staff }] = await db.$queryRaw<{ staff: number }[]>`SELECT count(*)::int AS staff FROM users`;
  const clashes = await db.$queryRaw<{ email: string }[]>`
    SELECT lower(email) AS email FROM users GROUP BY lower(email) HAVING count(*) > 1 ORDER BY 1`;
  const report: IdentityReport = {
    phase: exists ? 'after' : 'before',
    staff,
    identities: null,
    case_clashes: [],
    orphan_identities: 0,
    email_drift: 0,
    multi_clinic_people: 0,
    problems: [],
  };
  if (!exists) {
    // Before the migration the global unique on users.email holds, so only case variants can collide.
    report.case_clashes = clashes.map((c) => c.email);
    if (report.case_clashes.length) report.problems.push(`${report.case_clashes.length} staff e-mail(s) differ only by case — resolve them before the deploy`);
    return report;
  }
  const [counts] = await db.$queryRaw<{ identities: number; orphans: number; drift: number; multi: number }[]>`
    SELECT
      (SELECT count(*)::int FROM identities) AS identities,
      (SELECT count(*)::int FROM identities i WHERE i.anonymised_at IS NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.identity_id = i.id)) AS orphans,
      (SELECT count(*)::int FROM users u JOIN identities i ON i.id = u.identity_id WHERE lower(u.email) <> i.email AND i.anonymised_at IS NULL AND u.email NOT LIKE '%@deleted.invalid') AS drift,
      (SELECT count(*)::int FROM (SELECT identity_id FROM users GROUP BY identity_id HAVING count(*) > 1) m) AS multi`;
  report.identities = counts.identities;
  report.orphan_identities = counts.orphans;
  report.email_drift = counts.drift;
  report.multi_clinic_people = counts.multi;
  if (counts.orphans) report.problems.push(`${counts.orphans} person(s) without any staff row`);
  if (counts.drift) report.problems.push(`${counts.drift} staff e-mail copy(ies) differ from the person's sign-in e-mail`);
  return report;
};

/** The connection the check reads through: the bypass role, else the owner — never the application role. */
export const checkConnectionUrl = (source: NodeJS.ProcessEnv = process.env): string => {
  expandEnvVars(['DATABASE_BYPASS_URL', 'DATABASE_MIGRATION_URL'], source);
  const url = source.DATABASE_BYPASS_URL || source.DATABASE_MIGRATION_URL;
  if (!url) {
    throw new Error('DATABASE_BYPASS_URL (or DATABASE_MIGRATION_URL) is required — the application role cannot read the staff of every clinic or the identities');
  }
  return url;
};

const main = async (): Promise<number> => {
  const db = new PrismaClient({ datasourceUrl: checkConnectionUrl() });
  try {
    const report = await checkIdentities(db);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report));
    } else {
      console.log(`Phase: ${report.phase} the identity migration`);
      console.log(`Staff rows: ${report.staff}${report.identities === null ? '' : `, people (identities): ${report.identities}, people in several clinics: ${report.multi_clinic_people}`}`);
      for (const problem of report.problems) console.log(`PROBLEM — ${problem}`);
      if (!report.problems.length) console.log('No problem found.');
    }
    return report.problems.length ? 1 : 0;
  } finally {
    await db.$disconnect();
  }
};

export const runCli = (): void => {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
};

if (require.main === module) runCli();
