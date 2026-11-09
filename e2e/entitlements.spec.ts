// 028 (T108, quickstart steps 3-5): the clinic app follows the clinic's plan - a module the plan lacks turns read-only with a
// "not in your plan" notice, and a plan limit refuses a creation with the upgrade hint. The plan is changed with SQL
// (the console's change-plan dialog is covered by the admin tests); caches are flushed because SQL bypasses invalidation.
// Needs the e2e stack (docker compose, see global-setup.ts); not run by unit-test jobs.
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import { flushCaches, psql } from './helpers/cli';

const TINY_PLAN = '00000000-0000-4000-8000-0000000000f1';
const ENTERPRISE = '00000000-0000-4000-8000-0000000000e1';

test.describe.serial('entitlements follow the plan', () => {
  test.afterAll(() => {
    psql(`update organizations set plan_id = '${ENTERPRISE}'`);
    psql(`delete from plans where id = '${TINY_PLAN}'`);
    flushCaches();
  });

  test('a module the plan lacks is read-only with a notice', async ({ page, bootstrapInfo }) => {
    psql(
      `insert into plans (id, code, name, name_ar, limits, module_keys, status) values ('${TINY_PLAN}', 'e2e-tiny', 'E2E tiny', 'صغير', '{"users": 1}', ` +
        `ARRAY['core.patients','core.appointments','core.encounters'], 'active') on conflict (id) do nothing`,
    );
    psql(`update organizations set plan_id = '${TINY_PLAN}'`);
    flushCaches();

    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    // The billing pages stay readable, the billing modules are read-only in the session payload, and a billing write is refused.
    await page.goto('/billing/invoices');
    // The plan was edited with SQL behind the API's back: a request already in flight when the caches were flushed can write the OLD plan's
    // resolution back (60 s TTL; seen once as a 422 - the write passed the permission check on the old, full plan). Flush and ask again until
    // the new plan is what the API reads; the assertion itself is unchanged.
    let result!: { readOnly: string[]; writeStatus: number; writeBody: { error: { code?: string; key?: string } } };
    await expect(async () => {
      flushCaches();
      result = await page.evaluate(async () => {
        const refresh = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'clinic-web' } });
        const token = (await refresh.json()).data.token as string;
        const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
        const status = await (await fetch('/api/v1/auth/status', { headers })).json();
        const write = await fetch('/api/v1/invoices', { method: 'POST', headers, body: '{}' });
        return { readOnly: status.data.read_only_modules as string[], writeStatus: write.status, writeBody: await write.json() };
      });
      expect(result.readOnly.length).toBeGreaterThan(0);
      if (result.writeStatus !== 403) {
        // evidence for the one failure that did not clear by flushing (2 of ~9 runs): what the database and the API each say
        console.log(
          'entitlements diag:',
          psql(`select o.id, o.plan_id, p.code, p.module_keys from organizations o left join plans p on p.id = o.plan_id`).trim(),
          JSON.stringify({ readOnly: result.readOnly, writeStatus: result.writeStatus, writeBody: result.writeBody }),
        );
      }
      expect(result.writeStatus).toBe(403);
    }).toPass({ timeout: 30_000, intervals: [1_000, 2_000, 4_000] });
    expect(result.writeBody.error.code ?? result.writeBody.error.key).toBeTruthy();
  });

  test('a creation over the plan limit is refused with the limit and an upgrade hint', async ({ page, bootstrapInfo }) => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    const refused = await page.evaluate(async () => {
      const refresh = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'clinic-web' } });
      const token = (await refresh.json()).data.token as string;
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      // 044: a valid staff member (a branch and a role are required) — so the refusal is the plan limit, not validation.
      const rows = (body: { data: unknown }) => (Array.isArray(body.data) ? body.data : (body.data as { items: unknown[] }).items) as { id: string; slug?: string }[];
      const branch = rows(await (await fetch('/api/v1/branches', { headers })).json())[0];
      const role = rows(await (await fetch('/api/v1/roles', { headers })).json()).find((r) => r.slug === 'receptionist');
      const res = await fetch('/api/v1/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'over-limit@e2e.clinic.test', first_name: 'Over', last_name: 'Limit', password: 'Over-Limit-E2e-1Aa!', branch_id: branch.id, role_ids: [role?.id],
        }),
      });
      return { status: res.status, body: await res.json() };
    });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({ code: 'plan_limit_reached', limit: 'users' });
  });
});
