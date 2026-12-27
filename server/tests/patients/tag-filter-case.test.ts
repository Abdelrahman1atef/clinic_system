import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';

/**
 * Clinic tester note, 2026-11-05: a patient tagged `Vip` was not found when the list was filtered by `VIP` - the list's tag filter was an exact match. It now
 * matches whatever the case or the spaces around the tag, as the segments' tag condition always did (`lower(btrim(tag))`): the repository reads the clinic's
 * stored spellings of the tags asked for and filters on those exact spellings. The tags stay as typed.
 */
describe('the patient list filters by tag without regard to case (tester note 2026-11-05)', () => {
  let ctx: SeededContext;
  let token: string;
  let n = 0;

  const register = async (tags: string[] | undefined, name: string, branch_id = ctx.branchId) => {
    n += 1;
    const res = await request(app)
      .post('/api/v1/patients')
      .set(bearer(token))
      .send({ branch_id, first_name: name, last_name: 'Tag', phone: `+9665000${String(80_000 + n)}`, date_of_birth: '1990-01-01', gender: 'female', ...(tags ? { tags } : {}) });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; tags: string[] };
  };
  const search = async (body: Record<string, unknown>) => {
    const res = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ take: 100, ...body });
    expect(res.status).toBe(200);
    return (res.body.data.items as { first_name: string }[]).map((p) => p.first_name).sort();
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await register(['Vip'], 'Typed');
    await register([' VIP '], 'Spaced');
    await register(['vip', 'Ortho'], 'Lower');
    await register(['VIPER'], 'Longer');
    await register(['Ortho'], 'Other');
    await register(undefined, 'Untagged');
  });
  afterAll(disconnectDb);

  it('finds `Vip`, ` VIP ` and `vip` by `VIP`, `vip` or ` Vip ` - and not `VIPER`', async () => {
    for (const asked of ['VIP', 'vip', ' Vip ']) {
      expect(await search({ tags: [asked] })).toEqual(['Lower', 'Spaced', 'Typed']);
    }
  });

  it('any of several tags, each compared the same way; an empty or blank tag, or one nobody has, matches nothing; no tags filter = everyone', async () => {
    expect(await search({ tags: ['VIP', 'ORTHO'] })).toEqual(['Lower', 'Other', 'Spaced', 'Typed']);
    expect(await search({ tags: ['ORTHO'] })).toEqual(['Lower', 'Other']);
    expect(await search({ tags: ['   '] })).toEqual([]);
    expect(await search({ tags: ['nobody-has-this'] })).toEqual([]);
    expect((await search({})).length).toBe(6);
  });

  it('answers the total of the empty result too (the list is not run when no spelling matches)', async () => {
    const res = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ tags: ['nobody-has-this'], take: 10 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ items: [], total: 0 });
  });

  it('combines with the other filters', async () => {
    expect(await search({ tags: ['VIP'], q: 'Typed' })).toEqual(['Typed']);
    expect(await search({ tags: ['VIP'], gender: 'male' })).toEqual([]);
  });

  it('matches partial bilingual tags in quick and advanced search (065)', async () => {
    const bilingual = await register(['Orthodontics / تقويم الأسنان'], 'Bilingual');
    expect(await search({ q: 'Orthodomatch-not-found' })).toEqual([]);
    expect(await search({ q: 'orthodon' })).toEqual(['Bilingual']);
    expect(await search({ q: 'تقويم', tags: ['VIP'] })).toEqual([]);
    expect(await search({ q: 'تقويم' })).toEqual(['Bilingual']);
    const quick = await request(app).get('/api/v1/patients/search').query({ q: 'تقويم' }).set(bearer(token));
    expect(quick.status).toBe(200);
    expect(quick.body.data).toEqual([expect.objectContaining({ id: bilingual.id })]);
  });

  it('finds an Arabic-digit local number across branch countries in both searches (065)', async () => {
    const egypt = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Egypt', code: 'EGY', country: 'EG' } });
    const patient = await prisma.patient.create({ data: {
      branch_id: egypt.id, patient_number: 'T-EG', first_name: 'Egyptian', last_name: 'Patient',
      phone: '+201012345678', phone_normalized: '+201012345678',
    } });
    const q = '٠١٠-١٢٣٤٥٦٧٨';
    expect(await search({ q })).toEqual(['Egyptian']);
    const quick = await request(app).get('/api/v1/patients/search').query({ q }).set(bearer(token));
    expect(quick.status).toBe(200);
    expect(quick.body.data).toEqual([expect.objectContaining({ id: patient.id })]);

    await prisma.branch.update({ where: { id: egypt.id }, data: { country: 'eg' } });
    expect(await search({ q })).toEqual(['Egyptian']);
    const lowerCaseCountry = await request(app).get('/api/v1/patients/search').query({ q }).set(bearer(token));
    expect(lowerCaseCountry.body.data).toEqual([expect.objectContaining({ id: patient.id })]);
  });

  it('keeps the tags as typed', async () => {
    const res = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ tags: ['vip'], take: 100 });
    const items = res.body.data.items as Record<string, unknown>[];
    expect(items.find((p) => p.first_name === 'Typed')?.tags).toEqual(['Vip']);
    expect(items.find((p) => p.first_name === 'Spaced')?.tags).toEqual([' VIP ']);
    const created = await register(['Mixed Case'], 'Created');
    expect(created.tags).toEqual(['Mixed Case']);
  });

  it('follows an edit of the tags', async () => {
    const patient = await register(['Gold'], 'Edited');
    expect(await search({ tags: ['GOLD'] })).toContain('Edited');
    expect((await putFresh(app, `/api/v1/patients/${patient.id}`, token, { tags: ['Platinum'] })).status).toBe(200);
    expect(await search({ tags: ['gold'] })).not.toContain('Edited');
    expect(await search({ tags: ['PLATINUM'] })).toContain('Edited');
  });

  it('is the same reading as the segments\' tag condition (they were already case-insensitive)', async () => {
    const preview = await request(app)
      .post('/api/v1/segments/preview')
      .set(bearer(token))
      .send({ filters: { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'VIP' }] } });
    expect(preview.status).toBe(200);
    expect(preview.body.data.count).toBe((await search({ tags: ['VIP'] })).length);
  });

  it('never matches another clinic\'s tags (the spellings are read under the clinic\'s row-level security)', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other clinic' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH', is_main: true } });
    await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'OTH-1', first_name: 'Stranger', last_name: 'Tag', phone: '+966500099001', tags: ['Secret Club'] } });
    expect(await search({ tags: ['secret club'] })).toEqual([]);
    expect(await search({ tags: ['SECRET CLUB'] })).toEqual([]);
    const options = await request(app).get('/api/v1/patients/tags').set(bearer(token));
    expect(options.status).toBe(200);
    const tags = (options.body.data as string[]).map((tag) => tag.toLowerCase());
    expect(tags.filter((tag) => tag === 'vip')).toEqual(['vip']);
    expect(tags).not.toContain('secret club');
  });
});
