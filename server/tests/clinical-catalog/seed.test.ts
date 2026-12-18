import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { createOrganization } from '../../src/modules/organization/organization.service';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/clinical-catalog/clinical-catalog.service';
import { CLINICAL_CATALOG_SEED } from '../../src/modules/clinical-catalog/clinical-catalog.seed';
import { provisionAllOrganizations } from '../../src/modules/permission/permission.service';

/** 017 research R6: insert-only, idempotent seeding per organisation (FR-002, FR-003). */
describe('clinical catalogue: seeding', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  const count = (organization_id: string) => prisma.clinicalCatalogItem.count({ where: { organization_id } });

  it('seeds every entry as a system row, and a second seed adds nothing', async () => {
    expect(await seedOrganization(ctx.organizationId)).toBe(CLINICAL_CATALOG_SEED.length);
    expect(await count(ctx.organizationId)).toBe(CLINICAL_CATALOG_SEED.length);
    expect(await prisma.clinicalCatalogItem.count({ where: { organization_id: ctx.organizationId, is_system: false } })).toBe(0);
    expect(await seedOrganization(ctx.organizationId)).toBe(0);
    expect(await count(ctx.organizationId)).toBe(CLINICAL_CATALOG_SEED.length);
  });

  it('fills the search text (folded) of every seeded row', async () => {
    const blank = await prisma.clinicalCatalogItem.count({ where: { organization_id: ctx.organizationId, search_text: '' } });
    expect(blank).toBe(0);
  });

  it('never overwrites an edited seeded entry and re-adds only a missing one', async () => {
    const [first, second] = await prisma.clinicalCatalogItem.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { seed_key: 'asc' }, take: 2 });
    await prisma.clinicalCatalogItem.update({ where: { id: first.id }, data: { name_ar: 'اسم معدل من العيادة', is_active: false } });
    await prisma.clinicalCatalogItem.delete({ where: { id: second.id } });

    expect(await seedOrganization(ctx.organizationId)).toBe(1);
    const kept = await prisma.clinicalCatalogItem.findUniqueOrThrow({ where: { id: first.id } });
    expect(kept.name_ar).toBe('اسم معدل من العيادة');
    expect(kept.is_active).toBe(false);
    expect(await prisma.clinicalCatalogItem.count({ where: { organization_id: ctx.organizationId, seed_key: second.seed_key } })).toBe(1);
  });

  it('seeds a new organisation at creation (organizationService.createOrganization)', async () => {
    const created = await createOrganization({ name: 'Second Clinic', currency: 'EGP', country: 'EG' });
    expect(await count(created.id)).toBe(CLINICAL_CATALOG_SEED.length);
  });

  it('boot provisioning seeds an existing organisation that has no catalogue', async () => {
    const legacy = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Legacy Clinic' } });
    expect(await count(legacy.id)).toBe(0);
    await provisionAllOrganizations();
    expect(await count(legacy.id)).toBe(CLINICAL_CATALOG_SEED.length);
    await provisionAllOrganizations();
    expect(await count(legacy.id)).toBe(CLINICAL_CATALOG_SEED.length);
  });
});
