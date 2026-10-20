import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedRegistry } from '../../src/modules/specialty/specialty.seed';
import { invalidatePublicCatalog } from '../../src/shared/cache';
import * as specialtyService from '../../src/modules/specialty/specialty.service';
import * as planService from '../../src/modules/plan/plan.service';
import { createAdmin } from '../setup/platform';

/**
 * 033 (MVP v1.28 §26 G27; contracts/public-and-console.md): the public catalogue is rebuilt right after a registry or
 * public-plan write (the server cache is cleared on write), is cacheable for a minute by browsers and shared caches, and
 * revalidates as 304 while unchanged.
 */
const registry = () => request(app).get('/api/public/specialties');
const plans = () => request(app).get('/api/public/plans');
const statusOf = async (slug: string) =>
  (await registry()).body.data.specialties.find((s: { slug: string }) => s.slug === slug)?.status as string | undefined;

describe('public catalogue freshness', () => {
  let adminId: string;

  beforeAll(async () => {
    await resetDb();
    adminId = (await createAdmin()).id;
    await seedRegistry();
    await invalidatePublicCatalog();
  });
  afterAll(disconnectDb);

  it('marks both reads public for a minute, stale for five while revalidating', async () => {
    for (const res of [await registry(), await plans()]) {
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60, stale-while-revalidate=300');
      expect(res.headers.etag).toMatch(/^W\//);
    }
  });

  it('answers 304 to an unchanged conditional read', async () => {
    const first = await plans();
    const again = await plans().set('If-None-Match', first.headers.etag);
    expect(again.status).toBe(304);
  });

  it('shows a status change on the very next read', async () => {
    expect(await statusOf('cardiology')).toBe('requested');
    const cardiology = await prisma.specialty.findUniqueOrThrow({ where: { slug: 'cardiology' } });
    await specialtyService.changeStatus(cardiology.id, 'planned', 'Design partners found', adminId);
    expect(await statusOf('cardiology')).toBe('planned');
  });

  it('shows a specialty or region edit on the very next read', async () => {
    await registry();
    const ent = await prisma.specialty.findUniqueOrThrow({ where: { slug: 'ent' } });
    await specialtyService.updateSpecialty(ent.id, { summary: 'Hearing and balance.' });
    const after = (await registry()).body.data.specialties.find((s: { slug: string }) => s.slug === 'ent');
    expect(after.summary).toBe('Hearing and balance.');

    const lungs = await prisma.bodyRegion.findUniqueOrThrow({ where: { slug: 'lungs' } });
    await specialtyService.updateRegion(lungs.id, { name: 'Lungs and airways' });
    const region = (await registry()).body.data.regions.find((r: { slug: string }) => r.slug === 'lungs');
    expect(region.name).toBe('Lungs and airways');
  });

  it('shows a public plan as soon as it is created, and hides it once retired', async () => {
    expect((await plans()).body.data.plans).toEqual([]);
    const plan = await planService.create({ code: 'fresh', name: 'Fresh', name_ar: 'جديد', price_monthly: 100, price_yearly: 1000, limits: {}, module_keys: ['core.patients'], is_public: true }, adminId);
    expect((await plans()).body.data.plans.map((p: { code: string }) => p.code)).toEqual(['fresh']);
    await planService.setStatus(plan.id, 'retired');
    expect((await plans()).body.data.plans).toEqual([]);
  });
});
