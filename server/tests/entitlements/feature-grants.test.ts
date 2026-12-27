import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import * as entitlementRepository from '../../src/modules/entitlement/entitlement.repository';
import { createAdmin } from '../setup/platform';

/**
 * 079 WP-07 T067-01 (G11, FR-027; COMM-01, COMM-02): a clinic buys once and keeps the right after the subscription ends.
 *
 * The record is `feature_grants` (`data-model.md` §2 option B) and the resolver reads it as its fifth input, at §9.8's stage 4 beside the plan. These are
 * the cases the task names: the right outlives the plan that sold it, an operator's expiring exception does not take it with it, writing one is a new
 * stamp, one clinic's grant is invisible to another, and a local installation resolves exactly as it did before there were grants.
 */
const grant = async (organizationId: string, key: string, overrides: Partial<{ kind: string; ends_at: Date | null; superseded_by: string | null }> = {}) =>
  prisma.featureGrant.create({
    data: {
      organization_id: organizationId,
      feature_key: key,
      kind: overrides.kind ?? 'permanent',
      origin: 'order',
      reason: 'bought with the opening order',
      ends_at: overrides.ends_at ?? null,
      superseded_by: overrides.superseded_by ?? null,
    },
  });

describe('079 WP-07 T067-01: a clinic keeps what it bought', () => {
  let ctx: SeededContext;
  let planId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    const plan = await prisma.plan.create({
      data: { code: 'grants-plan', name: 'Grants', name_ar: 'منح', module_keys: ['core.patients', 'core.billing'] },
    });
    planId = plan.id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { plan_id: planId } });
  });

  afterEach(() => prisma.featureGrant.deleteMany());
  afterAll(disconnectDb);

  it('keeps the capability after the plan stops carrying it', async () => {
    await grant(ctx.organizationId, 'core.billing');
    // The subscription ends: the plan no longer sells what the clinic bought outright.
    await prisma.plan.update({ where: { id: planId }, data: { module_keys: ['core.patients'] } });

    const answer = await entitlementService.resolve(ctx.organizationId, 'hosted');
    expect(answer.modules).toContain('core.billing');
    expect(answer.readOnlyModules).not.toContain('core.billing');
    // Read as a purchase, at the stage a purchase is read - not as an override, which is what an operator sets.
    expect(answer.sources['core.billing'].stage).toBe('grants');
  });

  it('is not taken away by a temporary override expiring', async () => {
    await grant(ctx.organizationId, 'core.billing');
    // An operator's exception has an author: `set_by` is not nullable, and the resolver reads the author to tell "you turned this off" from "we did".
    const operator = await createAdmin({ role: 'platform_owner' });
    await prisma.tenantFeatureOverride.create({
      data: { organization: { connect: { id: ctx.organizationId } }, key: 'core.billing', enabled: true, ends_at: new Date(Date.now() + 60_000), set_by: operator.id, reason: 'pilot for one clinic' },
    });

    expect((await entitlementService.resolve(ctx.organizationId, 'hosted')).modules).toContain('core.billing');
    // The operator's exception lapses; the purchase does not.
    await prisma.tenantFeatureOverride.updateMany({ where: { organization_id: ctx.organizationId }, data: { ends_at: new Date(Date.now() - 60_000) } });
    expect((await entitlementService.resolve(ctx.organizationId, 'hosted')).modules).toContain('core.billing');
  });

  it('changes the stamp when it is written, so a cached resolution cannot outlive it', async () => {
    const before = await entitlementRepository.findStamp(ctx.organizationId);
    await grant(ctx.organizationId, 'core.billing');
    const after = await entitlementRepository.findStamp(ctx.organizationId);
    expect(after).not.toBe(before);

    // Superseding it is a change too: the row that replaced it is what the resolver reads, and the old row leaving the live set moves the stamp. The
    // replacement is a real row - a branch allowance, a different scope, so the one-live-per-scope index allows both until the old one is superseded.
    const live = await prisma.featureGrant.findFirstOrThrow();
    const replacement = await prisma.featureGrant.create({
      data: {
        organization_id: ctx.organizationId,
        feature_key: 'core.billing',
        kind: 'permanent',
        scope: 'branch_allowance',
        origin: 'manual',
        reason: 'the branch that bought it',
      },
    });
    await prisma.featureGrant.update({ where: { id: live.id }, data: { superseded_by: replacement.id } });
    expect(await entitlementRepository.findStamp(ctx.organizationId)).not.toBe(after);
  });

  it('buys capability inside the rules - the specialty and the flag still decide', async () => {
    // The specialty half at the resolver's own level, because every clinic in this database is seeded with the one specialty that exists: a grant on a
    // dentistry module, with no specialty in the inputs, is bought and still not entitled. Pure inputs, so the case states the rule rather than the seed.
    const withoutSpecialty = entitlementService.compute(
      { planKeys: [], grants: [{ key: 'dental.chart', ends_at: null }], overrides: [], specialties: [], flags: [] },
      new Date(),
      'hosted'
    );
    expect(withoutSpecialty.modules).not.toContain('dental.chart');
    expect(withoutSpecialty.sources['dental.chart'].specialty).toBe(false);

    // The flag half against the database: a global flag that is off withholds a granted module, and turning it on is what entitles it - which is the
    // difference between a purchase and a bypass.
    await prisma.featureFlag.create({ data: { key: 'core.billing', default_enabled: false } });
    await grant(ctx.organizationId, 'core.billing');
    expect((await entitlementService.resolve(ctx.organizationId, 'hosted')).modules).not.toContain('core.billing');
    await prisma.featureFlag.update({ where: { key: 'core.billing' }, data: { default_enabled: true } });
    expect((await entitlementService.resolve(ctx.organizationId, 'hosted')).modules).toContain('core.billing');
    await prisma.featureFlag.deleteMany();
  });

  it('is invisible to another clinic', async () => {
    const other = await prisma.organization.create({
      data: { currency: 'EGP', country: 'EG', name: 'Other Clinic', email: 'other-clinic@test.clinic' },
    });
    await grant(ctx.organizationId, 'core.billing');

    // What the resolver is given for the other clinic carries no grant, which is the claim: the input is read per organisation, not the table.
    const mine = await entitlementRepository.findInputs(ctx.organizationId, new Date());
    const theirs = await entitlementRepository.findInputs(other.id, new Date());
    expect(mine.grants.map((g) => g.key)).toContain('core.billing');
    expect(theirs.grants).toEqual([]);
    // And the row itself belongs to one clinic, which is the policy as much as the query.
    expect(await prisma.featureGrant.count({ where: { organization_id: other.id } })).toBe(0);
  });

  it('leaves a local installation resolving exactly as it did', async () => {
    // A local installation has no plan and reads no grants: what it runs follows the specialty. The claim is that a grant changes nothing there, so the
    // case compares the same installation before and after one is written rather than asserting a list that a specialty could change.
    const before = await entitlementService.resolve(ctx.organizationId, 'local');
    await grant(ctx.organizationId, 'core.billing');
    const after = await entitlementService.resolve(ctx.organizationId, 'local');
    expect(after.modules).toEqual(before.modules);
    expect(after.features).toEqual(before.features);
  });
});
