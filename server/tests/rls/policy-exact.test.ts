import { prisma, disconnectDb } from '../setup/db';

/**
 * F1 (audit C1-05, proposal 4): `tests/architecture/rls.test.ts` proves every policy *mentions* the organisation setting. This proves the
 * policies are exactly the reviewed ones: the tenant policy of every table is the one canonical expression, for every command, applying to
 * every role, as a permissive policy - so a policy that was loosened (`OR true`, a role list, `FOR SELECT` only, restrictive) or hand-edited
 * in a migration fails here - and the only other policy is the bypass group's.
 */
const SETTING = `(NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid`;
/** Every tenant table is keyed by `organization_id`, except the organisation itself. */
const canonical = (table: string) => `(${table === 'organizations' ? 'id' : 'organization_id'} = ${SETTING})`;

type PolicyRow = { tablename: string; policyname: string; cmd: string; permissive: string; roles: string; qual: string | null; with_check: string | null };

afterAll(disconnectDb);

describe('row-level security policies are exactly the reviewed ones (audit C1-05)', () => {
  let policies: PolicyRow[];
  const tenant = () => policies.filter((p) => p.policyname === 'tenant_isolation');
  const bypass = () => policies.filter((p) => p.policyname === 'rls_bypass');

  beforeAll(async () => {
    policies = await prisma.$queryRaw<PolicyRow[]>`
      SELECT tablename::text, policyname::text, cmd::text, permissive::text, roles::text, qual, with_check
      FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname`;
  });

  it('has a tenant policy for every table and nothing but the tenant and bypass policies', () => {
    expect(tenant().length).toBeGreaterThan(80);
    expect(policies.filter((p) => !['tenant_isolation', 'rls_bypass'].includes(p.policyname)).map((p) => `${p.tablename}.${p.policyname}`)).toEqual([]);
    const tables = new Set(tenant().map((p) => p.tablename));
    expect(bypass().map((p) => p.tablename).sort()).toEqual([...tables].sort());
  });

  it('every tenant policy is permissive, for ALL commands, for every role, and is the canonical expression for USING and WITH CHECK', () => {
    const offenders = tenant()
      .filter(
        (p) =>
          p.cmd !== 'ALL' ||
          p.permissive !== 'PERMISSIVE' ||
          p.roles !== '{public}' ||
          p.qual !== canonical(p.tablename) ||
          p.with_check !== canonical(p.tablename)
      )
      .map((p) => `${p.tablename}: ${p.cmd} ${p.permissive} ${p.roles} ${p.qual} / ${p.with_check}`);
    expect(offenders).toEqual([]);
  });

  it('the bypass policy is the group role\'s, for every command, and nothing else', () => {
    const offenders = bypass()
      .filter((p) => p.cmd !== 'ALL' || p.permissive !== 'PERMISSIVE' || p.roles !== '{clinic_rls_bypass}' || p.qual !== 'true' || p.with_check !== 'true')
      .map((p) => `${p.tablename}: ${p.cmd} ${p.permissive} ${p.roles} ${p.qual} / ${p.with_check}`);
    expect(offenders).toEqual([]);
  });

  it('the organisations table is the one tenant keyed by id, and no other table is', () => {
    const byId = tenant().filter((p) => (p.qual ?? '').startsWith('(id =')).map((p) => p.tablename);
    expect(byId).toEqual(['organizations']);
  });
});
