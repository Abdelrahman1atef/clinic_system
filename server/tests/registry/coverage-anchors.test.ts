import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { seedRegistry } from '../../src/modules/specialty/specialty.seed';
import { BODY_ANCHORS, COVERAGE_KEYS } from '../../src/modules/specialty/specialty.constants';
import { MODULE_KEYS } from '../../src/config/modules';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 033 (MVP v1.28 §26 G28–G29; contracts/public-and-console.md *Platform API*): coverage lines may carry a known key, an
 * included keyed line may name a specialty module only when the specialty has it, a region's anchor is one of the
 * explorer's anchors or null; and the registry seed fills only blank anchors and empty coverage, keeping operator edits.
 */
let owner: PlatformSessionInfo;

const post = (path: string, body: object) => request(app).post(`${PLATFORM_API}${path}`).set(platformBearer(owner.token)).send(body);
const patch = (path: string, body: object) => request(app).patch(`${PLATFORM_API}${path}`).set(platformBearer(owner.token)).send(body);
const keyed = (key: string, included = true) => ({ key, text: key, text_ar: 'سطر', included });
const fieldsOf = (res: request.Response) => (res.body.error ?? []).map((e: { field: string }) => e.field);

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  await stepUp(app, owner);
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('coverage keys and region anchors (console writes)', () => {
  it('maps every coverage key to a real module', () => {
    for (const module of Object.values(COVERAGE_KEYS)) expect(MODULE_KEYS).toContain(module);
  });

  it('accepts known keys and refuses an unknown one', async () => {
    const ok = await post('/specialties', { slug: 'ck-one', name: 'One', name_ar: 'واحد', coverage: [keyed('appointments'), { text: 'Plain', text_ar: 'عادي', included: true }] });
    expect(ok.status).toBe(201);
    expect(ok.body.data.coverage[0]).toMatchObject({ key: 'appointments' });
    const bad = await post('/specialties', { slug: 'ck-two', name: 'Two', name_ar: 'اثنان', coverage: [keyed('teleportation')] });
    expect([400, 422]).toContain(bad.status);
    expect(fieldsOf(bad)).toContain('coverage');
  });

  it('refuses an included specialty-module line the specialty does not carry, allows it once the module is added', async () => {
    const refused = await post('/specialties', { slug: 'ck-three', name: 'Three', name_ar: 'ثلاثة', coverage: [keyed('dental_chart')] });
    expect(refused.status).toBe(400);
    expect(fieldsOf(refused)).toEqual(['coverage']);

    // a not-included line promises nothing, so it is allowed
    const notIncluded = await post('/specialties', { slug: 'ck-four', name: 'Four', name_ar: 'أربعة', coverage: [keyed('perio', false)] });
    expect(notIncluded.status).toBe(201);
    expect((await patch(`/specialties/${notIncluded.body.data.id}`, { coverage: [keyed('perio')] })).status).toBe(400);
    const withModule = await patch(`/specialties/${notIncluded.body.data.id}`, { module_keys: ['dental.perio'], coverage: [keyed('perio')] });
    expect(withModule.status).toBe(200);
    // removing the module while the line stays included is refused too
    expect((await patch(`/specialties/${notIncluded.body.data.id}`, { module_keys: [] })).status).toBe(400);
  });

  it('takes a known anchor or null on a region, and refuses anything else', async () => {
    const created = await post('/body-regions', { slug: 'ck-heart', name: 'Heart', name_ar: 'القلب', anchor_key: 'chest' });
    expect(created.status).toBe(201);
    expect(created.body.data.anchor_key).toBe('chest');
    const bad = await post('/body-regions', { slug: 'ck-tail', name: 'Tail', name_ar: 'ذيل', anchor_key: 'tail' });
    expect([400, 422]).toContain(bad.status);
    expect(fieldsOf(bad)).toContain('anchor_key');
    const cleared = await patch(`/body-regions/${created.body.data.id}`, { anchor_key: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.anchor_key).toBeNull();
  });
});

describe('the registry seed (033 additions)', () => {
  beforeAll(async () => {
    await prisma.organizationSpecialty.deleteMany({});
    await prisma.specialtyStatusChange.deleteMany({});
    await prisma.specialty.deleteMany({ where: { slug: { not: 'dentistry' } } });
    await prisma.bodyRegion.deleteMany({});
  });

  it('adds the new regions with anchors and the twelve requested specialties, all consistent', async () => {
    await seedRegistry();
    const regions = await prisma.bodyRegion.findMany();
    for (const r of regions) if (r.anchor_key !== null) expect(BODY_ANCHORS).toContain(r.anchor_key);
    expect(Object.fromEntries(regions.map((r) => [r.slug, r.anchor_key]))).toMatchObject({
      'head-and-neck': 'head', mouth: 'mouth', gums: 'gums', heart: 'chest', 'ears-nose-throat': 'ent', brain: 'brain', 'bones-joints': 'joints', mind: null,
    });
    const requested = await prisma.specialty.findMany({ where: { status: 'requested' }, select: { slug: true, module_keys: true } });
    expect(requested.map((s) => s.slug)).toEqual(expect.arrayContaining([
      'cardiology', 'orthopedics', 'ent', 'neurology', 'internal-medicine', 'obstetrics-gynecology', 'urology', 'gastroenterology', 'pulmonology', 'psychiatry', 'physiotherapy', 'general-practice',
    ]));
    expect(requested.every((s) => s.module_keys.length === 0)).toBe(true);
    const ent = await prisma.specialty.findUniqueOrThrow({ where: { slug: 'ent' } });
    const entRegion = await prisma.bodyRegion.findUniqueOrThrow({ where: { slug: 'ears-nose-throat' } });
    expect(ent.body_region_ids).toEqual([entRegion.id]);
    expect(entRegion.parent_id).toBe((await prisma.bodyRegion.findUniqueOrThrow({ where: { slug: 'head-and-neck' } })).id);
  });

  it('gives the available dental specialties keyed coverage whose specialty modules they carry', async () => {
    for (const slug of ['general-dentistry', 'periodontics']) {
      const s = await prisma.specialty.findUniqueOrThrow({ where: { slug } });
      const lines = s.coverage as { key?: string; included: boolean }[];
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) {
        expect(Object.keys(COVERAGE_KEYS)).toContain(l.key);
        const module = COVERAGE_KEYS[l.key as string];
        if (module.startsWith('dental.')) expect(s.module_keys).toContain(module);
      }
    }
  });

  it('fills a blank anchor and empty coverage on an existing database, and keeps what an operator set', async () => {
    await prisma.bodyRegion.update({ where: { slug: 'gums' }, data: { anchor_key: null } });
    await prisma.bodyRegion.update({ where: { slug: 'jaw' }, data: { anchor_key: 'face' } });
    await prisma.specialty.update({ where: { slug: 'general-dentistry' }, data: { coverage: [] } });
    await prisma.specialty.update({ where: { slug: 'periodontics' }, data: { coverage: [{ text: 'Operator line', text_ar: 'سطر المشغل', included: true }] } });
    const before = { regions: await prisma.bodyRegion.count(), specialties: await prisma.specialty.count() };

    await seedRegistry();
    await seedRegistry();

    expect({ regions: await prisma.bodyRegion.count(), specialties: await prisma.specialty.count() }).toEqual(before);
    expect((await prisma.bodyRegion.findUniqueOrThrow({ where: { slug: 'gums' } })).anchor_key).toBe('gums');
    expect((await prisma.bodyRegion.findUniqueOrThrow({ where: { slug: 'jaw' } })).anchor_key).toBe('face');
    expect(((await prisma.specialty.findUniqueOrThrow({ where: { slug: 'general-dentistry' } })).coverage as unknown[]).length).toBeGreaterThan(0);
    expect((await prisma.specialty.findUniqueOrThrow({ where: { slug: 'periodontics' } })).coverage).toEqual([{ text: 'Operator line', text_ar: 'سطر المشغل', included: true }]);
  });
});
