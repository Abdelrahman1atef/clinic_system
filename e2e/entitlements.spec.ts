// 028 (T108, quickstart steps 3-5): the clinic app follows the clinic's plan - a module the plan lacks turns read-only with a
// "not in your plan" notice, and a plan limit refuses a creation with the upgrade hint. The plan is changed with SQL
// (the console's change-plan dialog is covered by the admin tests); the entitlement cache is then invalidated the way the
// product invalidates it, by bumping the version stamp (see bumpEntitlementVersion in helpers/cli).
//
// The eventual shape is the console's own change-plan flow, driven through the API instead of SQL, so the spec exercises the
// invalidation the product actually performs rather than imitating it. It is not done here because the plan assignment is
// `PUT /api/v1/platform/tenants/:id/plan` behind `authenticatePlatform` + `requirePlatformPermission('tenants:plan')` +
// `requireStepUp`, and the step-up is a browser form on the admin origin while this spec runs on the clinic origin: it needs
// the console page driven for the step-up, or a request-context platform login plus TOTP added to a helper.
// Needs the e2e stack (docker compose, see global-setup.ts); not run by unit-test jobs.
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import { bumpEntitlementVersion, flushCaches, psql } from './helpers/cli';

const TINY_PLAN = '00000000-0000-4000-8000-0000000000f1';
const ENTERPRISE = '00000000-0000-4000-8000-0000000000e1';

test.describe.serial('entitlements follow the plan', () => {
  test.afterAll(() => {
    psql(`update organizations set plan_id = '${ENTERPRISE}'`);
    psql(`delete from plans where id = '${TINY_PLAN}'`);
    flushCaches();
    bumpEntitlementVersion();
  });

  test('a module the plan lacks is read-only with a notice', async ({ page, bootstrapInfo }) => {
    psql(
      `insert into plans (id, code, name, name_ar, limits, module_keys, status) values ('${TINY_PLAN}', 'e2e-tiny', 'E2E tiny', 'صغير', '{"users": 1}', ` +
        `ARRAY['core.patients','core.appointments','core.encounters'], 'active') on conflict (id) do nothing`,
    );
    psql(`update organizations set plan_id = '${TINY_PLAN}'`);
    flushCaches();
    bumpEntitlementVersion();

    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    // The billing pages stay readable, the billing modules are read-only in the session payload, and a billing write is refused.
    await page.goto('/billing/invoices');
    // The plan was edited with SQL behind the API's back, so the API has to be told: the entitlement resolution is cached for 60 s and
    // only the product's own plan change invalidates it. FLUSHALL does not settle it on its own - it deletes the version stamp, so a
    // request already in flight that resolved the OLD plan writes that resolution back with the stamp the next read expects, and the
    // gate then answers on the full plan (seen once as a 422: the write passed the permission check and failed validation). The bump
    // leaves such a write-back stamped with a version nothing reads, so the next request recomputes from the database. Both calls, in
    // this order, before every attempt.
    let result!: { readOnly: string[]; writeStatus: number; writeBody: { error: { code?: string; key?: string } } };
    await expect(async () => {
      flushCaches();
      bumpEntitlementVersion();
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
        // evidence for a failure that did not clear by invalidating (2 of ~9 runs before the version bump): what the database and the API each say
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
