import { prisma, disconnectDb } from '../setup/db';

/**
 * 028 US1 (research R1, constitution 1.4.0, SC-001): every public table is either on the short, reviewed list of
 * global tables or is covered by a FORCEd row-level policy — a table added without one fails here. Reads the catalogue
 * (`pg_class`, `pg_policies`, `information_schema`) of the migrated test database.
 */

/** Tables with no tenant: platform-owned, shared reference data, or the migration ledger. */
const EXEMPT = new Set([
  '_prisma_migrations', 'permissions', 'plans', 'feature_flags', 'platform_settings', 'body_regions', 'specialties',
  'specialty_status_changes', 'leads', 'lead_events', 'specialty_requests', 'demo_requests', 'platform_admins',
  'platform_audit_logs', 'platform_passkeys', 'announcements',
  // 031: a sign-up before its clinic exists, and the public site's anonymous statistics.
  'pending_signups', 'site_events',
  // 032: platform-level billing state — gateway callbacks (no clinic), yearly counters and the ZATCA chain.
  'gateway_events', 'platform_counters', 'einvoice_chains',
  // 034 (§25 L19): recorded restore drills are a platform record.
  'restore_drills',
  // 079 (#286): the idempotency record of the sandbox payment path. **The payload is safe today because of who writes it, not because the table has nothing to
  // scope**: its only caller records a gateway result (`ChargeResult`/`RefundResult` - no patient, no organisation, no copy of the input), and `clinic_app` and
  // `clinic_bypass` can read every row. The guard that keeps that true is `tests/architecture/idempotency-callers.test.ts`, which reds on a second caller; if
  // one arrives with tenant data in its answers, this entry is wrong and the table needs RLS and an organisation column.
  'idempotency_records',
  // 035 (§6 rule 28, research R3/R13): a person's sign-in spans clinics — no organisation; the application role has no
  // access to it at all (tests/identity/identity.test.ts proves the REVOKE).
  'identities',
  // 079 WP-07 T130-01 (#872): a price revision of a platform plan, not a clinic's row - it carries no `organization_id` and no clinic can read it, for the
  // same reason `plans` is exempt above: the commercial catalogue is the platform's, and the offer a clinic is quoted is a row about that catalogue rather
  // than about the clinic. If a revision ever gains a tenant column, this entry is wrong and the table needs RLS instead.
  'plan_offer_revisions',
  // 079 T031-02: one row about the installation itself - its identifier and the public half of its key - with no organisation column, so there
  // is nothing for a row-level policy to scope, for the same reason as the recovery state beside it.
  'installation_identities',
  // 079 T039-01: one row about the installation itself - its recovery mode and the session epoch - with no organisation column, so there is
  // nothing for a row-level policy to scope. This list is about tenancy only; which roles may write the row is a grant question, and today the
  // application role still can (#215).
  'installation_states',
  // T132 (079 WP-04): facts about the installation rather than about an organisation, like the freeze row beside them, so there is nothing to scope.
  'installation_transfers',
  'installation_certificates',
  // 079 T071-02: one row per backup run. A backup covers the whole installation, so there is no organisation column and nothing for a policy to
  // scope; the application role reads it and cannot write it (db-roles.ts revokes the writes), and the backup container appends to it.
  'backup_runs',
  // 079 T038-02: custody of the backup key. A key belongs to the installation, not to a tenant, so there is no organisation column for a policy
  // to scope; the application role reads it and cannot write it (db-roles.ts), and the owner's authorized action writes it through the service.
  'backup_key_custody_records',
  // 079: the session and rate-limit stores are infrastructure, keyed globally, and a session is read by key before any clinic is known - so a policy would either
  // have to be bypassed to sign anyone in or would break sign-in. Their scope is enforced by the role grant instead (`app_session_store`, these two tables and
  // nothing else) and by key uniqueness, not by row ownership. Which roles may write them is a grant question too, answered in `cli/db-roles.ts`.
  'auth_sessions',
  'rate_limit_windows',
  // #360: the sign-in challenges - the five-minute, single-use token between a password and the second factor. Keyed by the SHA-256 of the token and by nothing
  // else, because a challenge is read before any clinic is known: the sign-in that creates it has not authenticated anyone yet. A policy would have to be bypassed
  // to sign a person in. Its scope is the grant (`app_session_store`, this table and nothing else) and single use, not row ownership.
  'challenges',
  // 079 (#270): the claims and cross-process locks. A lock is infrastructure keyed globally - `campaign:org:<id>` names a clinic, `einvoice:tick:lock` names
  // none at all - and it is taken before any organisation is in scope (a platform billing tick holds it for every clinic at once). A policy would have to be
  // bypassed to take it. Its scope is the primary key plus the grant (`app_session_store`, this table and nothing else), not row ownership.
  'runtime_locks',
]);

/** Exempt tables that may nevertheless carry an `organization_id` column (a conversion link, a nullable platform key). */
// 079 (T031-03): the installation identity carries the clinic it is registered to as a nullable column - a registration, not a tenancy. There is
// no organisation to scope the row by before it exists, which is why the table stays exempt; the column is what lets the platform answer "which
// installation hosts this clinic" without a second table.
const EXEMPT_WITH_ORGANIZATION = new Set(['leads', 'platform_audit_logs', 'installation_identities']);

afterAll(disconnectDb);

describe('row-level security coverage', () => {
  it('every table is exempt or has RLS enabled, forced and a policy', async () => {
    const tables = await prisma.$queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; policies: number }[]>`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
             (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
      FROM pg_class c
      WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
      ORDER BY c.relname`;
    const uncovered = tables.filter((t) => !EXEMPT.has(t.relname) && !(t.relrowsecurity && t.relforcerowsecurity && t.policies > 0)).map((t) => t.relname);
    expect(uncovered).toEqual([]);
  });

  it('every table with an organization_id column is covered (only the reviewed exceptions are not)', async () => {
    const withColumn = await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT c.table_name FROM information_schema.columns c
      JOIN pg_class t ON t.relname = c.table_name AND t.relnamespace = 'public'::regnamespace
      WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND t.relkind = 'r'`;
    const covered = await prisma.$queryRaw<{ tablename: string }[]>`SELECT DISTINCT tablename FROM pg_policies WHERE schemaname = 'public'`;
    const policyTables = new Set(covered.map((r) => r.tablename));
    const missing = withColumn.map((r) => r.table_name).filter((name) => !policyTables.has(name) && !EXEMPT_WITH_ORGANIZATION.has(name));
    expect(missing).toEqual([]);
  });

  it('the exempt list holds no table with an organization_id except the two reviewed ones', async () => {
    const rows = await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organization_id'`;
    const offenders = rows.map((r) => r.table_name).filter((name) => EXEMPT.has(name) && !EXEMPT_WITH_ORGANIZATION.has(name));
    expect(offenders).toEqual([]);
  });

  it('every policy tests the transaction-local organisation, for reads and writes', async () => {
    const policies = await prisma.$queryRaw<{ tablename: string; qual: string | null; with_check: string | null }[]>`
      SELECT tablename, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND policyname <> 'rls_bypass'`;
    expect(policies.length).toBeGreaterThan(40);
    for (const policy of policies) {
      expect(policy.qual ?? '').toContain('app.organization_id');
      expect(policy.with_check ?? '').toContain('app.organization_id');
    }
  });
});
