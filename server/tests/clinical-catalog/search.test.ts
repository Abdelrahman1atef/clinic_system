import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { buildSearchText } from '../../src/modules/clinical-catalog/clinical-catalog.service';
import type { ClinicalFindingKind } from '@prisma/client';

/** 017 research R5 / contracts: GET /clinical-catalog?q= — bilingual, letter-form insensitive, ranked, org-scoped. */
describe('clinical catalogue: search', () => {
  let ctx: SeededContext;
  let token: string;

  const add = (organization_id: string, item: { kind?: ClinicalFindingKind; code?: string | null; name: string; name_ar: string; synonyms?: string[]; is_active?: boolean }) =>
    prisma.clinicalCatalogItem.create({
      data: {
        organization_id, kind: item.kind ?? 'diagnosis', code_system: item.code ? 'icd10_cm' : 'local', code: item.code ?? null,
        name: item.name, name_ar: item.name_ar, synonyms: item.synonyms ?? [], is_active: item.is_active ?? true,
        search_text: buildSearchText({ code: item.code, name: item.name, name_ar: item.name_ar, synonyms: item.synonyms }),
      },
    });

  const search = async (query: string, as = token) => {
    const res = await request(app).get(`/api/v1/clinical-catalog?${query}`).set(bearer(as));
    expect(res.status).toBe(200);
    return res.body.data.items as { code: string | null; name: string }[];
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await add(ctx.organizationId, { code: 'K02.52', name: 'Dental caries on pit and fissure surface penetrating into dentin', name_ar: 'تسوس الأسنان في الحفر والشقوق يصل إلى العاج', synonyms: ['caries', 'decay', 'تسوس'] });
    await add(ctx.organizationId, { code: 'K04.01', name: 'Reversible pulpitis', name_ar: 'التهاب اللب القابل للعكس', synonyms: ['pulpitis'] });
    await add(ctx.organizationId, { code: 'K04.7', name: 'Periapical abscess without sinus', name_ar: 'خراج حول الذروة بدون ناسور', synonyms: ['abscess', 'خراج'] });
    await add(ctx.organizationId, { kind: 'symptom', name: 'Toothache', name_ar: 'ألم في الأسنان', synonyms: ['pain', 'وجع'] });
    await add(ctx.organizationId, { kind: 'sign', name: 'Facial swelling', name_ar: 'تورم الوجه' });
    await add(ctx.organizationId, { name: 'Other', name_ar: 'أخرى', synonyms: ['k02 alias'] });
    await add(ctx.organizationId, { kind: 'sign', name: '50% relief_test', name_ar: 'تخفيف' });
    await add(ctx.organizationId, { code: 'K04.02', name: 'Irreversible pulpitis old', name_ar: 'التهاب لب قديم', is_active: false });
    for (let i = 1; i <= 25; i += 1) await add(ctx.organizationId, { kind: 'symptom', name: `Bulk entry ${i}`, name_ar: `بند ${i}` });
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic' } });
    await add(other.id, { code: 'K04.03', name: 'Pulpitis of another clinic', name_ar: 'التهاب لب عيادة أخرى' });
  });
  afterAll(disconnectDb);

  it('finds by code prefix, case-insensitively', async () => {
    expect((await search('q=k02')).map((i) => i.code)[0]).toBe('K02.52');
    expect((await search('q=K04')).map((i) => i.code).sort()).toEqual(['K04.01', 'K04.7']);
  });

  it('finds by an English word and by every word of the query', async () => {
    expect((await search('q=pulpitis')).map((i) => i.code)).toEqual(['K04.01']);
    expect((await search('q=periapical%20sinus')).map((i) => i.code)).toEqual(['K04.7']);
  });

  it.each(['أسنان', 'اسنان', 'إسنان'])('finds the Arabic word %s in every alef form', async (word) => {
    const names = (await search(`q=${encodeURIComponent(word)}`)).map((i) => i.name);
    expect(names).toContain('Toothache');
    expect(names.some((n) => n.startsWith('Dental caries'))).toBe(true);
  });

  it('finds by a synonym in either language', async () => {
    expect((await search('q=decay')).map((i) => i.code)).toEqual(['K02.52']);
    expect((await search(`q=${encodeURIComponent('وجع')}`)).map((i) => i.name)).toEqual(['Toothache']);
  });

  it('filters by kind', async () => {
    expect((await search('q=swelling&kind=sign')).map((i) => i.name)).toEqual(['Facial swelling']);
    expect(await search('q=swelling&kind=diagnosis')).toEqual([]);
  });

  it('hides deactivated entries and never returns another organisation entries', async () => {
    const codes = (await search('q=pulpitis')).map((i) => i.code);
    expect(codes).not.toContain('K04.02');
    expect(codes).not.toContain('K04.03');
  });

  it('ranks a code match before a synonym match', async () => {
    const codes = (await search('q=k02')).map((i) => i.code);
    expect(codes[0]).toBe('K02.52');
    expect(codes).toHaveLength(2);
  });

  it('answers at most 20 results', async () => {
    expect(await search('q=bulk')).toHaveLength(20);
  });

  it('treats % and _ as literal characters', async () => {
    // A wildcard would match every row; a literal only the entry that really contains the character.
    expect((await search('q=%25')).map((i) => i.name)).toEqual(['50% relief_test']);
    expect((await search('q=relief_t')).map((i) => i.name)).toEqual(['50% relief_test']);
    expect(await search('q=k0_')).toEqual([]);
  });

  it('is available to a receptionist, doctor and assistant as shared reference content', async () => {
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
    expect((await request(app).get('/api/v1/clinical-catalog?q=k02').set(bearer(receptionist.token))).status).toBe(200);
    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    expect((await search('q=k02', doctor.token)).length).toBeGreaterThan(0);
    const assistant = await createUserWithRoles(app, ctx, ['assistant']);
    expect((await search('q=k02', assistant.token)).length).toBeGreaterThan(0);
  });

  it('rejects an over-long query and an unknown kind (400)', async () => {
    expect((await request(app).get(`/api/v1/clinical-catalog?q=${'a'.repeat(101)}`).set(bearer(token))).status).toBe(400);
    expect((await request(app).get('/api/v1/clinical-catalog?q=a&kind=nope').set(bearer(token))).status).toBe(400);
  });

  it('lists the admin view (all=true): paginated, and inactive entries for every reader', async () => {
    const admin = await request(app).get('/api/v1/clinical-catalog?all=true&status=all&limit=10').set(bearer(token));
    expect(admin.status).toBe(200);
    expect(admin.body.data.items).toHaveLength(10);
    expect(admin.body.data.total).toBeGreaterThan(30);
    const inactive = await request(app).get('/api/v1/clinical-catalog?all=true&status=inactive').set(bearer(token));
    expect(inactive.body.data.items.map((i: { code: string }) => i.code)).toEqual(['K04.02']);

    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    const asDoctor = await request(app).get('/api/v1/clinical-catalog?all=true&status=inactive').set(bearer(doctor.token));
    expect(asDoctor.status).toBe(200);
    // Shared reference visibility does not require write permission.
    expect(asDoctor.body.data.items.length).toBeGreaterThan(0);
    expect(asDoctor.body.data.items.map((i: { code: string }) => i.code)).toEqual(['K04.02']);
  });
});
