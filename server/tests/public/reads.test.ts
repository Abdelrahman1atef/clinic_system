import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedRegistry } from '../../src/modules/specialty/specialty.seed';
import { invalidatePrefix, publicCatalogPrefix } from '../../src/shared/cache';

/** 031 (MVP v1.26 §26 G14): the public registry and plans — no sign-in, no declined specialty, honest request counts. */
const qualifiedLeads = async (slug: string, count: number, status: 'qualified' | 'new' = 'qualified') => {
  const specialty = await prisma.specialty.findUniqueOrThrow({ where: { slug } });
  for (let i = 0; i < count; i += 1) {
    const lead = await prisma.lead.create({ data: { source: 'specialty_request', status, lawful_basis: 'own_request', name: `Lead ${slug} ${status} ${i}`, email: `${slug}-${status}-${i}@leads.test`, email_normalized: `${slug}-${status}-${i}@leads.test` } });
    await prisma.specialtyRequest.create({ data: { lead_id: lead.id, specialty_id: specialty.id } });
  }
};

describe('public catalogue reads', () => {
  beforeAll(async () => {
    await resetDb();
    await seedRegistry();
    // resetDb's reference Dentistry row predates the seed (the seed keeps it): give it the seed's region and flag.
    const teeth = await prisma.bodyRegion.findUniqueOrThrow({ where: { slug: 'teeth' } });
    await prisma.specialty.update({ where: { slug: 'dentistry' }, data: { is_featured: true, body_region_ids: [teeth.id] } });
    await prisma.specialty.update({ where: { slug: 'pediatrics' }, data: { status: 'declined' } });
    await prisma.plan.createMany({
      data: [
        { code: 'starter', name: 'Starter', name_ar: 'البداية', price_monthly: 249, price_yearly: 2490, is_public: true, sort_order: 1, limits: { users: 3, providers: 1 }, module_keys: ['core.patients'] },
        { code: 'hidden', name: 'Hidden', name_ar: 'مخفي', is_public: false, module_keys: [] },
        { code: 'old', name: 'Old', name_ar: 'قديم', is_public: true, status: 'retired', module_keys: [] },
      ],
    });
    await qualifiedLeads('dermatology', 23);
    await qualifiedLeads('ophthalmology', 9);
    await qualifiedLeads('ophthalmology', 15, 'new');
    await invalidatePrefix(publicCatalogPrefix());
  });
  afterAll(disconnectDb);

  it('lists regions and every specialty that is not declined, with coverage, parents and children', async () => {
    const res = await request(app).get('/api/public/specialties');
    expect(res.status).toBe(200);
    const { regions, specialties, version } = res.body.data;
    expect(typeof version).toBe('string');
    const slugs = specialties.map((s: { slug: string }) => s.slug);
    expect(slugs).toEqual(expect.arrayContaining(['dentistry', 'periodontics', 'orthodontics', 'dermatology', 'ophthalmology']));
    expect(slugs).not.toContain('pediatrics');
    const dentistry = specialties.find((s: { slug: string }) => s.slug === 'dentistry');
    expect(dentistry).toMatchObject({ name: 'Dentistry', name_ar: 'طب الأسنان', status: 'available', parent: null, is_featured: true });
    expect(dentistry.children).toEqual(expect.arrayContaining(['periodontics', 'orthodontics']));
    const ortho = specialties.find((s: { slug: string }) => s.slug === 'orthodontics');
    expect(ortho).toMatchObject({ status: 'partial', parent: 'dentistry' });
    expect(Array.isArray(ortho.coverage)).toBe(true);
    expect(ortho.coverage[0]).toEqual({ key: 'treatment_plans', text: expect.any(String), text_ar: expect.any(String), included: true });
    // 033 (G29): regions carry their explorer anchor.
    expect(regions.find((r: { slug: string }) => r.slug === 'heart')).toMatchObject({ anchor_key: 'chest', specialties: ['cardiology'] });
    const teeth = regions.find((r: { slug: string }) => r.slug === 'teeth');
    expect(teeth).toMatchObject({ parent: 'mouth', specialties: expect.arrayContaining(['dentistry']) });
    expect(res.body.data).not.toHaveProperty('module_keys');
    expect(dentistry).not.toHaveProperty('notes');
  });

  it('shows a request count only from 10 qualified leads, rounded down to the ten', async () => {
    const { specialties } = (await request(app).get('/api/public/specialties')).body.data;
    const bySlug = (slug: string) => specialties.find((s: { slug: string }) => s.slug === slug);
    expect(bySlug('dermatology').request_count).toBe(20);
    expect(bySlug('ophthalmology').request_count).toBeNull();
    expect(bySlug('dentistry').request_count).toBeNull();
  });

  it('lists only active public plans with bilingual names, prices and limits', async () => {
    const res = await request(app).get('/api/public/plans');
    expect(res.status).toBe(200);
    expect(res.body.data.plans).toEqual([
      { code: 'starter', name: 'Starter', name_ar: 'البداية', price_monthly: '249.00', price_yearly: '2490.00', currency: 'SAR', limits: { users: 3, providers: 1 }, module_keys: ['core.patients'], sort_order: 1 },
    ]);
  });

  it('needs no sign-in and sets no cookie', async () => {
    const res = await request(app).get('/api/public/plans');
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});
