import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import { createBranch, branchCreationEligibility } from '../../src/modules/branch/branch.service';
import { checklist } from '../../src/modules/onboarding/onboarding.service';
import bcrypt from 'bcryptjs';

/**
 * 079 WP-12 T078-01 (G41, FR-037/FR-038): a clinic grows by opening a second branch in the product, not by asking an operator.
 *
 * What these cases are for: a second branch is usable the moment it exists - it sells what the clinic sells, at the clinic's own
 * prices - and the clinic's onboarding card asks the new branch for its own hours and its own providers instead of reading the
 * first branch's answers as the organisation's. The eligibility the screen reads before the form and the refusal a write throws
 * come from the same function, so they cannot disagree, and the refusal names its cause.
 *
 * The defect this package found: `spec.md` §3.1 said a second branch gets its services and its price list. It gets the price list
 * because `copyPriceListToNewBranch` copies the source branch's service rows; when no branch has services yet there is nothing to
 * copy, and the new branch is empty - which is a copy of nothing rather than a lost feature. Issue #750 records the stale claim.
 */
const seedClinic = async (email: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Growth ${email}`, email, phone: '+201000000030' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id };
};

/** The services run in the clinic's context, the way a request does: the client sets the organisation for the transaction it opens. */
const asClinic = <T,>(organizationId: string, work: () => Promise<T>) => runAsOrganization(organizationId, work);

beforeAll(resetDb);
afterAll(disconnectDb);

describe('a second branch is usable the moment it exists (T078-01)', () => {
  it('gives the new branch the services the clinic sells, at the clinic\'s prices', async () => {
    const org = await seedClinic('growth-services@test.clinic');
    await prisma.service.createMany({ data: [
      { organization_id: org.organizationId, branch_id: org.branchId, name: 'Consultation', name_ar: 'استشارة', duration: 20, default_price: 150 },
      { organization_id: org.organizationId, branch_id: org.branchId, name: 'Filling', name_ar: 'حشوة', duration: 45, default_price: 400 },
    ] });

    const second = await asClinic(org.organizationId, () => createBranch({ name: 'North', name_ar: 'الشمال', code: 'NORTH' }, org.organizationId));

    const copied = await prisma.service.findMany({
      where: { organization_id: org.organizationId, branch_id: second.id },
      select: { name: true, default_price: true },
      orderBy: { name: 'asc' },
    });
    expect(copied.map((s) => ({ name: s.name, price: s.default_price.toString() }))).toEqual([
      { name: 'Consultation', price: '150' },
      { name: 'Filling', price: '400' },
    ]);
  });

  it('asks the new branch for its own hours and providers, not the first branch\'s', async () => {
    const org = await seedClinic('growth-onboarding@test.clinic');
    const second = await asClinic(org.organizationId, () => createBranch({ name: 'North', code: 'NORTH' }, org.organizationId));
    // The first branch is complete: a provider who works there, and hours.
    const provider = await prisma.user.create({
      data: {
        organization_id: org.organizationId, branch_id: org.branchId, email: 'growth-provider@test.clinic', password_hash: 'x',
        first_name: 'Dana', last_name: 'Provider', is_provider: true, status: 'active',
      },
    });
    await prisma.workingHours.create({ data: { organization_id: org.organizationId, branch_id: org.branchId, day_of_week: 1, start_time: '09:00', end_time: '17:00' } });

    const card = await asClinic(org.organizationId, () => checklist({ id: provider.id, organization_id: org.organizationId, branch_id: org.branchId }));

    // The new branch has no hours, so the card asks for them and names that branch - the first branch's hours are not the answer.
    const hours = card.items.find((item) => item.key === 'hours')!;
    expect(hours.done).toBe(false);
    expect(hours.missing.map((entry: { id: string }) => entry.id)).toEqual([second.id]);
  });

  it('answers the same reason before the form that the write refuses with', async () => {
    const org = await seedClinic('growth-eligibility@test.clinic');
    await prisma.tenantFeatureOverride.create({
      data: { organization_id: org.organizationId, key: 'org.multibranch', enabled: false, reason: 'test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
    });

    const eligibility = await asClinic(org.organizationId, () => branchCreationEligibility(org.organizationId));
    expect(eligibility).toEqual({ can_create: false, reason: 'override' });

    const token = await loginAs(app, 'growth-eligibility@test.clinic');
    const read = await request(app).get('/api/v1/branches/eligibility').set(bearer(token));
    expect(read.status).toBe(200);
    expect(read.body.data).toEqual({ can_create: false, reason: 'override' });

    const refused = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'North', code: 'NORTH' });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({ code: 'module_not_entitled', cause: 'override' });
  });

  it('lets the first branch through whatever the plan says, and offers the form once the module is there', async () => {
    const org = await seedClinic('growth-first@test.clinic');
    // No active branch yet: the first one is always allowed, so the screen offers the form.
    await prisma.branch.update({ where: { id: org.branchId }, data: { status: 'inactive' } });
    expect(await asClinic(org.organizationId, () => branchCreationEligibility(org.organizationId))).toEqual({ can_create: true, reason: null });
    const first = await asClinic(org.organizationId, () => createBranch({ name: 'Main again', code: 'MAIN2' }, org.organizationId));
    expect(first.status).toBe('active');
    expect(await branchCreationEligibility(org.organizationId)).toEqual({ can_create: true, reason: null });
  });
});
