import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import * as specialtyService from '../../src/modules/specialty/specialty.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 028 T091 (FR-045–FR-050, §26 G1–G4, G7): body regions and specialties (slug, bilingual), status changes with a note and
 * history, *available* / *partial* refused without existing module keys, the consistency check, a clinic's specialties
 * (≥ 1, exactly one primary, only available / partial / beta) that bust the entitlement cache, `GET /specialties/mine`.
 */
let ctx: SeededContext;
let otherOrganizationId: string;
let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let dentistryId: string;

const sessionFor = async (role: 'platform_owner' | 'platform_support' | 'platform_viewer') => {
  const session = await platformSignIn(app, await createAdmin({ role }));
  await stepUp(app, session);
  return session;
};
const get = (session: PlatformSessionInfo, path: string) => request(app).get(`${PLATFORM_API}${path}`).set(platformBearer(session.token));
const post = (session: PlatformSessionInfo, path: string, body: object = {}) => request(app).post(`${PLATFORM_API}${path}`).set(platformBearer(session.token)).send(body);
const patch = (session: PlatformSessionInfo, path: string, body: object) => request(app).patch(`${PLATFORM_API}${path}`).set(platformBearer(session.token)).send(body);
const put = (session: PlatformSessionInfo, path: string, body: object) => request(app).put(`${PLATFORM_API}${path}`).set(platformBearer(session.token)).send(body);

const specialtyBody = (slug: string, patchBody: Record<string, unknown> = {}) => ({
  slug,
  name: slug.replace(/-/g, ' '),
  name_ar: 'تخصص',
  ...patchBody,
});

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  otherOrganizationId = (await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other clinic', email: 'other@registry.test', phone: '+966500000003' } })).id;
  dentistryId = (await prisma.specialty.findUniqueOrThrow({ where: { slug: 'dentistry' } })).id;
  [owner, support, viewer] = [await sessionFor('platform_owner'), await sessionFor('platform_support'), await sessionFor('platform_viewer')];
});
beforeEach(async () => {
  await prisma.organizationSpecialty.deleteMany({});
  await prisma.specialtyStatusChange.deleteMany({});
  await prisma.specialty.deleteMany({ where: { slug: { not: 'dentistry' } } });
  await prisma.bodyRegion.deleteMany({});
  for (const id of [ctx.organizationId, otherOrganizationId]) {
    await prisma.organizationSpecialty.create({ data: { organization_id: id, specialty_id: dentistryId, is_primary: true } });
  }
  await entitlementService.bustAll();
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('body regions', () => {
  it('creates, nests, lists as a tree and edits a region', async () => {
    const head = await post(owner, '/body-regions', { slug: 'head', name: 'Head', name_ar: 'الرأس' });
    expect(head.status).toBe(201);
    const mouth = await post(owner, '/body-regions', { slug: 'mouth', name: 'Mouth', name_ar: 'الفم', parent_id: head.body.data.id, anchor_key: 'mouth' });
    expect(mouth.status).toBe(201);
    const list = await get(viewer, '/body-regions');
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].slug).toBe('head');
    expect(list.body.data[0].children[0]).toMatchObject({ slug: 'mouth', anchor_key: 'mouth' });
    const edited = await patch(owner, `/body-regions/${mouth.body.data.id}`, { name_ar: 'الفم والأسنان' });
    expect(edited.status).toBe(200);
    expect(edited.body.data.name_ar).toBe('الفم والأسنان');
  });

  it('refuses a duplicate or malformed slug', async () => {
    await post(owner, '/body-regions', { slug: 'skin', name: 'Skin', name_ar: 'الجلد' });
    const again = await post(owner, '/body-regions', { slug: 'skin', name: 'Skin 2', name_ar: 'الجلد' });
    expect(again.status).toBe(409);
    expect(again.body.message).toBeDefined();
    expect((await post(owner, '/body-regions', { slug: 'Bad Slug', name: 'x', name_ar: 'x' })).status).toBe(422);
    expect((await post(owner, '/body-regions', { slug: 'x', name: 'x', name_ar: 'x' })).status).toBe(422);
  });
});

describe('specialties', () => {
  it('creates a planned specialty with both languages and lists it in the tree', async () => {
    const created = await post(owner, '/specialties', specialtyBody('dermatology', { status: undefined, summary: 'Skin care', summary_ar: 'العناية بالجلد' }));
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ slug: 'dermatology', status: 'requested', module_keys: [] });
    const list = await get(viewer, '/specialties');
    expect(list.body.data.map((s: { slug: string }) => s.slug)).toEqual(expect.arrayContaining(['dentistry', 'dermatology']));
  });

  it('refuses a taken slug (409), a bad slug and ratings outside 0-5 (422)', async () => {
    await post(owner, '/specialties', specialtyBody('eyes'));
    expect((await post(owner, '/specialties', specialtyBody('eyes'))).status).toBe(409);
    expect((await post(owner, '/specialties', specialtyBody('A'))).status).toBe(422);
    expect((await post(owner, '/specialties', specialtyBody('heart', { fit_rating: 6 }))).status).toBe(422);
  });

  it('edits fields but never the status through PATCH', async () => {
    const id = (await post(owner, '/specialties', specialtyBody('ent'))).body.data.id;
    const edited = await patch(owner, `/specialties/${id}`, { name: 'ENT', fit_rating: 4, market_rating: 3, risk_rating: 2, is_featured: true, coverage: [{ text: 'Hearing tests', text_ar: 'فحص السمع', included: true }] });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ name: 'ENT', fit_rating: 4, is_featured: true, status: 'requested' });
    await patch(owner, `/specialties/${id}`, { status: 'available' });
    expect((await prisma.specialty.findUniqueOrThrow({ where: { id } })).status).toBe('requested');
  });

  it('changes the status with a note and writes the history', async () => {
    const id = (await post(owner, '/specialties', specialtyBody('pediatrics'))).body.data.id;
    expect((await post(owner, `/specialties/${id}/status`, { status: 'planned' })).status).toBe(422);
    const changed = await post(owner, `/specialties/${id}/status`, { status: 'planned', note: 'Scheduled for the next quarter' });
    expect(changed.status).toBe(200);
    expect(changed.body.data.status).toBe('planned');
    const history = await prisma.specialtyStatusChange.findMany({ where: { specialty_id: id } });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ from_status: 'requested', to_status: 'planned', note: 'Scheduled for the next quarter' });
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'registry.specialty_status' }, orderBy: { created_at: 'desc' } });
    expect(entry.changes).toMatchObject({ before: { status: 'requested' }, after: { status: 'planned' } });
  });

  it('refuses available / partial without existing module keys (422 specialty_modules_missing)', async () => {
    const id = (await post(owner, '/specialties', specialtyBody('cardiology'))).body.data.id;
    const none = await post(owner, `/specialties/${id}/status`, { status: 'available', note: 'Ready' });
    expect(none.status).toBe(422);
    expect(JSON.stringify(none.body)).toContain('specialty_modules_missing');
    await patch(owner, `/specialties/${id}`, { module_keys: ['not.a.module'] });
    expect((await post(owner, `/specialties/${id}/status`, { status: 'partial', note: 'Part' })).status).toBe(422);
    await patch(owner, `/specialties/${id}`, { module_keys: ['dental.chart'] });
    expect((await post(owner, `/specialties/${id}/status`, { status: 'partial', note: 'Part' })).status).toBe(200);
    expect((await post(owner, `/specialties/${id}/status`, { status: 'beta', note: 'Beta needs no keys' })).status).toBe(200);
  });

  it('flags a specialty whose module key is unknown in the list (consistency check)', async () => {
    await prisma.specialty.create({ data: { slug: 'broken', name: 'Broken', name_ar: 'معطل', status: 'available', module_keys: ['dental.chart', 'gone.module'] } });
    const list = await get(owner, '/specialties');
    const broken = list.body.data.find((s: { slug: string }) => s.slug === 'broken');
    expect(broken.inconsistent).toBe(true);
    expect(list.body.data.find((s: { slug: string }) => s.slug === 'dentistry').inconsistent).toBe(false);
    expect(await specialtyService.inconsistentSlugs()).toEqual(['broken']);
  });

  it('is written by platform owners only; every role may read', async () => {
    expect((await post(support, '/specialties', specialtyBody('sleep'))).status).toBe(403);
    expect((await post(viewer, '/body-regions', { slug: 'a1', name: 'a', name_ar: 'a' })).status).toBe(403);
    expect((await get(support, '/specialties')).status).toBe(200);
    expect((await get(viewer, '/body-regions')).status).toBe(200);
  });
});

describe("a clinic's specialties", () => {
  const url = (id: string) => `/tenants/${id}/specialties`;
  let betaId: string;
  let requestedId: string;

  beforeEach(async () => {
    betaId = (await prisma.specialty.create({ data: { slug: 'beta-one', name: 'Beta', name_ar: 'تجريبي', status: 'beta', module_keys: [] } })).id;
    requestedId = (await prisma.specialty.create({ data: { slug: 'req-one', name: 'Requested', name_ar: 'مطلوب', status: 'requested' } })).id;
  });

  it('replaces the set, keeps exactly one primary and busts the entitlement cache', async () => {
    expect(await entitlementService.hasFeature(ctx.organizationId, 'dental.chart')).toBe(true);
    const res = await put(support, url(ctx.organizationId), { specialties: [{ specialty_id: betaId, is_primary: true }] });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ id: betaId, is_primary: true });
    expect(await entitlementService.hasFeature(ctx.organizationId, 'dental.chart')).toBe(false);
    const back = await put(owner, url(ctx.organizationId), { specialties: [{ specialty_id: dentistryId, is_primary: true }, { specialty_id: betaId, is_primary: false }] });
    expect(back.status).toBe(200);
    expect(back.body.data.filter((s: { is_primary: boolean }) => s.is_primary)).toHaveLength(1);
    expect(await entitlementService.hasFeature(ctx.organizationId, 'dental.chart')).toBe(true);
    expect(await prisma.organizationSpecialty.count({ where: { organization_id: otherOrganizationId } })).toBe(1);
  });

  it('refuses an empty list, no or two primaries (422) and a not-assignable status (422 specialty_not_assignable)', async () => {
    expect((await put(owner, url(ctx.organizationId), { specialties: [] })).status).toBe(422);
    expect((await put(owner, url(ctx.organizationId), { specialties: [{ specialty_id: dentistryId, is_primary: false }] })).status).toBe(422);
    expect((await put(owner, url(ctx.organizationId), { specialties: [{ specialty_id: dentistryId, is_primary: true }, { specialty_id: betaId, is_primary: true }] })).status).toBe(422);
    const notAssignable = await put(owner, url(ctx.organizationId), { specialties: [{ specialty_id: requestedId, is_primary: true }] });
    expect(notAssignable.status).toBe(422);
    expect(JSON.stringify(notAssignable.body.error)).toContain('specialty_not_assignable');
    expect((await prisma.organizationSpecialty.findMany({ where: { organization_id: ctx.organizationId } })).map((s) => s.specialty_id)).toEqual([dentistryId]);
  });

  it('answers 404 for an unknown clinic or specialty, 403 for a viewer, and records the audit entry', async () => {
    expect((await put(owner, url('00000000-0000-4000-8000-0000000000aa'), { specialties: [{ specialty_id: dentistryId, is_primary: true }] })).status).toBe(404);
    expect((await put(owner, url(ctx.organizationId), { specialties: [{ specialty_id: '00000000-0000-4000-8000-0000000000aa', is_primary: true }] })).status).toBe(404);
    expect((await put(viewer, url(ctx.organizationId), { specialties: [{ specialty_id: dentistryId, is_primary: true }] })).status).toBe(403);
    await put(support, url(ctx.organizationId), { specialties: [{ specialty_id: betaId, is_primary: true }] });
    await settle();
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'tenant.specialties' }, orderBy: { created_at: 'desc' } });
    expect(entry.organization_id).toBe(ctx.organizationId);
    expect(entry.changes).toMatchObject({ before: [{ slug: 'dentistry' }], after: [{ slug: 'beta-one' }] });
  });

  it('GET /specialties/mine lists only the signed-in clinic, primary first', async () => {
    await put(owner, url(ctx.organizationId), { specialties: [{ specialty_id: betaId, is_primary: false }, { specialty_id: dentistryId, is_primary: true }] });
    const token = await loginAs(app);
    const mine = await request(app).get('/api/v1/specialties/mine').set(bearer(token));
    expect(mine.status).toBe(200);
    expect(mine.body.data.map((s: { slug: string }) => s.slug)).toEqual(['dentistry', 'beta-one']);
    expect(mine.body.data[0]).toMatchObject({ is_primary: true, name: 'Dentistry' });
    expect(mine.body.data[0].name_ar).toBeDefined();
    expect((await request(app).get('/api/v1/specialties/mine')).status).toBe(401);
  });
});

describe('the starter registry seed', () => {
  it('inserts the regions and specialties once, by slug, without touching edits', async () => {
    const { seedRegistry } = await import('../../src/modules/specialty/specialty.seed');
    await seedRegistry();
    const first = await prisma.specialty.count();
    expect(await prisma.specialty.findUnique({ where: { slug: 'periodontics' } })).toMatchObject({ status: 'available' });
    expect(await prisma.specialty.findUnique({ where: { slug: 'orthodontics' } })).toMatchObject({ status: 'partial' });
    // 038 (MVP v1.34 §27.1 DM2): dermatology is the second specialty, in beta.
    expect(await prisma.specialty.findUnique({ where: { slug: 'dermatology' } })).toMatchObject({ status: 'beta', module_keys: ['derm.chart'] });
    expect(await prisma.specialty.findUnique({ where: { slug: 'ophthalmology' } })).toMatchObject({ status: 'requested' });
    expect(await prisma.bodyRegion.findUnique({ where: { slug: 'teeth' } })).not.toBeNull();
    await prisma.specialty.update({ where: { slug: 'dermatology' }, data: { name: 'Edited' } });
    await seedRegistry();
    expect(await prisma.specialty.count()).toBe(first);
    expect((await prisma.specialty.findUniqueOrThrow({ where: { slug: 'dermatology' } })).name).toBe('Edited');
    expect(await specialtyService.inconsistentSlugs()).toEqual([]);
  });
});

describe('provisioning', () => {
  it('gives Dentistry to a clinic created from the console as a dental clinic', async () => {
    const res = await post(owner, '/tenants', {
      organization: { name: 'Fresh Dental', slug: 'fresh-dental', type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en' },
      branch: { name: 'Main', code: 'MAIN', country: 'SA' },
      owner: { first_name: 'Sam', last_name: 'Owner', email: 'sam@fresh-dental.test' },
    });
    expect(res.status).toBe(201);
    const organizationId = res.body.data.tenant.tenant.id as string;
    const rows = await prisma.organizationSpecialty.findMany({ where: { organization_id: organizationId }, include: { specialty: true } });
    expect(rows.map((r) => [r.specialty.slug, r.is_primary])).toEqual([['dentistry', true]]);
    expect(await entitlementService.hasFeature(organizationId, 'dental.chart')).toBe(true);
  });

  it('takes the operator\'s own choice instead of the default', async () => {
    const betaId = (await prisma.specialty.create({ data: { slug: 'beta-two', name: 'Beta 2', name_ar: 'تجريبي٢', status: 'beta' } })).id;
    const res = await post(owner, '/tenants', {
      organization: { name: 'Fresh Other', slug: 'fresh-other', type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en' },
      branch: { name: 'Main', code: 'MAIN', country: 'SA' },
      owner: { first_name: 'Sam', last_name: 'Owner', email: 'sam@fresh-other.test' },
      specialties: [{ specialty_id: betaId, is_primary: true }],
    });
    expect(res.status).toBe(201);
    const rows = await prisma.organizationSpecialty.findMany({ where: { organization_id: res.body.data.tenant.tenant.id } });
    expect(rows.map((r) => r.specialty_id)).toEqual([betaId]);
  });
});
