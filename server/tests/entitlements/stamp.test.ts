import { prisma, resetDb, disconnectDb } from '../setup/db';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import * as entitlementRepository from '../../src/modules/entitlement/entitlement.repository';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';
import { MODULES } from '../../src/config/modules';

/**
 * 028: a plan written behind the API's back - SQL, a support script, a migration - must not be read stale. The cache is
 * keyed on a database stamp as well as the version stamp, so the next resolution sees the write instead of serving the
 * old plan for the rest of the 60 s TTL.
 *
 * Without the stamp this test fails on the second assertion: `resolve` answers from the cache written by the first call.
 * That is the shape that let a downgraded clinic keep writing on its old plan in e2e/entitlements.spec.ts, and on
 * master's own e2e run on 2026-12-15.
 */
describe('entitlement resolution follows a plan written behind the API', () => {
  let ctx: SeededContext;
  let planId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    const plan = await prisma.plan.create({
      data: { code: 'stamp-big', name: 'Stamp big', name_ar: 'كبير', module_keys: ['core.patients', 'core.billing'] },
    });
    planId = plan.id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { plan_id: planId } });
    await entitlementService.bust(ctx.organizationId);
  });

  it('serves the plan it resolved first', async () => {
    const before = await entitlementService.resolve(ctx.organizationId);
    expect(before.modules).toContain('core.billing');
    expect(before.readOnlyModules).not.toContain('core.billing');
  });

  it('sees a plan edit made straight in the database, with no bust and no version bump', async () => {
    // A writer the API never hears from: no service call, no cache invalidation of any kind.
    await prisma.plan.update({ where: { id: planId }, data: { module_keys: ['core.patients'] } });
    const after = await entitlementService.resolve(ctx.organizationId);
    expect(after.modules).not.toContain('core.billing');
    expect(after.readOnlyModules).toContain('core.billing');
  });

  it('sees a tenant override written straight in the database', async () => {
    // core.billing is back on the plan and entitled by the test above's own resolution, so an override that switches it
    // off is a change the cache has to notice on its own.
    await prisma.plan.update({ where: { id: planId }, data: { module_keys: ['core.patients', 'core.billing'] } });
    expect((await entitlementService.resolve(ctx.organizationId)).modules).toContain('core.billing');
    await prisma.tenantFeatureOverride.create({
      data: {
        organization_id: ctx.organizationId,
        key: 'core.billing',
        enabled: false,
        reason: 'stamp test',
        ends_at: new Date(Date.now() + 86_400_000),
        set_by: '00000000-0000-4000-8000-000000000001',
      },
    });
    const after = await entitlementService.resolve(ctx.organizationId);
    expect(after.modules).not.toContain('core.billing');
    expect(after.readOnlyModules).toContain('core.billing');
    expect(after.sources['core.billing'].override).toBe('off');
  });

  /**
   * The other half of the guard: the stamp must not defeat the cache. A stamp that moved on every call - a timestamp in
   * it, an unstable ordering, a row id - would pass both assertions above while turning the cache off, and the cost of
   * the stamp query would then be paid twice on every resolution with nothing to show for it.
   */
  it('reads the stamp on every resolution and recomputes nothing while it holds', async () => {
    // Warm the cache, so both resolutions below are hits and the only database work left is the stamp.
    await entitlementService.resolve(ctx.organizationId);
    const stampSpy = jest.spyOn(entitlementRepository, 'findStamp');
    const inputsSpy = jest.spyOn(entitlementRepository, 'findInputs');
    try {
      await entitlementService.resolve(ctx.organizationId);
      await entitlementService.resolve(ctx.organizationId);
      // One stamp read per resolution, and the calls have to be visible: a spy that intercepts nothing also reports
      // zero, which is how the previous version of this test passed while asserting the opposite of what the code does.
      expect(stampSpy).toHaveBeenCalledTimes(2);
      // The stamp held, so the cache held: with no write between the two resolutions, no input is recomputed.
      expect(inputsSpy).toHaveBeenCalledTimes(0);
      // The same stamp both times. A stamp that moved on every call - a timestamp in it, an unstable ordering, a row id
      // - would turn the cache off rather than fix it, and the assertion above is what catches that.
      const stamps = await Promise.all(stampSpy.mock.results.map((r) => r.value as Promise<string>));
      expect(stamps).toHaveLength(2);
      expect(stamps[0]).not.toBe('');
      expect(stamps[0]).toBe(stamps[1]);
    } finally {
      stampSpy.mockRestore();
      inputsSpy.mockRestore();
    }
  });
});

/**
 * 079 WP-02 (#552): on a local installation `resolve` must not read the plan at all. This is the failure path the bypass is for - a resolution that still
 * consults `findInputs` would pass every unit test above and still gate a clinic on a plan it has no way to have - so the spy is asserted to be zero.
 */
describe('a local installation resolves without reading a plan (079 #552)', () => {
  let ctx2: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx2 = await seedOrgBranchAdmin();
    const plan = await prisma.plan.create({
      data: { code: 'local-narrow', name: 'Narrow', name_ar: 'ضيق', module_keys: ['core.patients'] },
    });
    await prisma.organization.update({ where: { id: ctx2.organizationId }, data: { plan_id: plan.id } });
    await entitlementService.bust(ctx2.organizationId);
  });

  it('withholds only what its specialty does not name, and reads neither the inputs nor the stamp', async () => {
    const inputsSpy = jest.spyOn(entitlementRepository, 'findInputs');
    const stampSpy = jest.spyOn(entitlementRepository, 'findStamp');
    try {
      const e = await entitlementService.resolve(ctx2.organizationId, 'local');
      // The plan above sells one module; a local installation does not read it, so nothing it would sell is withheld.
      expect(e.modules).toContain('core.accounting');
      // Read-only is exactly the record modules the clinic's specialty does not name - the seeded clinic holds dentistry.
      const notNamed = MODULES.filter((m) => m.kind === 'records' && !e.modules.includes(m.key)).map((m) => m.key);
      expect(e.readOnlyModules).toEqual(notNamed);
      expect(notNamed).toEqual(['derm.chart']);
      expect(inputsSpy).not.toHaveBeenCalled();
      expect(stampSpy).not.toHaveBeenCalled();
    } finally {
      inputsSpy.mockRestore();
      stampSpy.mockRestore();
    }
  });

  it('the same organisation on the hosted path is withheld, which is what makes the case above a bypass rather than a change', async () => {
    const hosted = await entitlementService.resolve(ctx2.organizationId, 'hosted');
    expect(hosted.readOnlyModules).toContain('core.accounting');
  });
});

// One teardown for the whole file: the second describe needs the singleton `prisma`, so a teardown inside the first one closed the connection before
// the local-profile cases could use it (`Error: Connection is closed`).
afterAll(disconnectDb);
