import { prisma, resetDb, disconnectDb } from '../setup/db';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import * as entitlementRepository from '../../src/modules/entitlement/entitlement.repository';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';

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
  afterAll(disconnectDb);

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
  it('computes the inputs once across two resolutions with no write between them', async () => {
    await entitlementService.resolve(ctx.organizationId);
    const spy = jest.spyOn(entitlementRepository, 'findInputs');
    try {
      await entitlementService.resolve(ctx.organizationId);
      await entitlementService.resolve(ctx.organizationId);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});
