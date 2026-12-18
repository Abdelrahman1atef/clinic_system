import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { buildSearchText } from '../../src/modules/clinical-catalog/clinical-catalog.service';

/** 017 contracts/endpoints.md — the admin write API (FR-005): clinic entries, seeded-entry limits, audit. */
describe('clinical catalogue: create / update / deactivate', () => {
  let ctx: SeededContext;
  let token: string;
  let doctorToken: string;
  let receptionistToken: string;
  let seededId: string;

  const post = (body: Record<string, unknown>, as = token) => request(app).post('/api/v1/clinical-catalog').set(bearer(as)).send(body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    doctorToken = (await createUserWithRoles(app, ctx, ['doctor'])).token;
    receptionistToken = (await createUserWithRoles(app, ctx, ['receptionist'])).token;
    const name = 'Dental caries on pit and fissure surface penetrating into dentin';
    const seeded = await prisma.clinicalCatalogItem.create({
      data: {
        organization_id: ctx.organizationId, seed_key: 'K02.52', kind: 'diagnosis', code_system: 'icd10_cm', code: 'K02.52', is_system: true,
        name, name_ar: 'تسوس', search_text: buildSearchText({ code: 'K02.52', name, name_ar: 'تسوس' }),
      },
    });
    seededId = seeded.id;
  });
  afterAll(disconnectDb);

  it('creates a clinic entry (201), normalises the code, and stores its folded search text', async () => {
    const res = await post({ kind: 'diagnosis', code: ' x-01 ', name: 'Clinic entry', name_ar: 'بند العيادة', synonyms: ['alias', ' alias ', 'اسم آخر'], dental_condition: 'caries' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ code: 'X-01', code_system: 'local', is_system: false, is_active: true, synonyms: ['alias', 'اسم آخر'], dental_condition: 'caries' });
    const row = await prisma.clinicalCatalogItem.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row.search_text).toBe('x-01 clinic entry بند العياده alias اسم اخر');
    const audited = await waitForAudit({ entity_type: 'clinical_catalog_item', entity_id: res.body.data.id, action: 'create' });
    expect(audited).toBeTruthy();
  });

  it('exposes only active patient options to reception and protects catalogue writes', async () => {
    const input = { kind: 'allergy', name: 'Clinic allergen', name_ar: 'مسبب حساسية' };
    expect((await post(input, receptionistToken)).status).toBe(403);
    const created = await post(input);
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    const options = () => request(app).get('/api/v1/clinical-catalog/patient-options?kind=allergy').set(bearer(receptionistToken));
    const rename = await request(app).put(`/api/v1/clinical-catalog/${id}`).set(bearer(token)).send({ name: 'Updated allergen' });
    expect(rename.status).toBe(200);
    const listed = await options();
    expect(listed.status).toBe(200);
    expect(listed.body.data.items).toEqual([expect.objectContaining({ id, name: 'Updated allergen', name_ar: input.name_ar })]);

    const clinicalSearch = await request(app).get('/api/v1/clinical-catalog?q=updated+allergen').set(bearer(doctorToken));
    expect(clinicalSearch.body.data.items).toEqual([]);
    const removed = await request(app).post(`/api/v1/clinical-catalog/${id}/deactivate`).set(bearer(token));
    expect(removed.status).toBe(200);
    expect((await options()).body.data.items).toEqual([]);
  });

  it('allows several entries without a code, and refuses a duplicate code (409)', async () => {
    expect((await post({ kind: 'symptom', name: 'No code one', name_ar: 'بلا رمز 1' })).status).toBe(201);
    expect((await post({ kind: 'symptom', name: 'No code two', name_ar: 'بلا رمز 2' })).status).toBe(201);
    const dup = await post({ kind: 'diagnosis', code: 'x-01', name: 'Again', name_ar: 'مرة أخرى' });
    expect(dup.status).toBe(409);
  });

  it('refuses both mappings (400) and missing names or kind', async () => {
    expect((await post({ kind: 'diagnosis', name: 'Both', name_ar: 'كلاهما', dental_condition: 'caries', tooth_status: 'missing' })).status).toBe(400);
    expect((await post({ kind: 'diagnosis', name: 'No Arabic' })).status).toBe(400);
    expect((await post({ name: 'No kind', name_ar: 'بلا نوع' })).status).toBe(400);
    expect((await post({ kind: 'diagnosis', name: 'Too many', name_ar: 'كثير', synonyms: Array.from({ length: 21 }, (_, i) => `s${i}`) })).status).toBe(400);
  });

  it('updates a clinic entry, recomputes the search text, and audits the diff', async () => {
    const created = await post({ kind: 'diagnosis', code: 'Y-01', name: 'Before', name_ar: 'قبل' });
    const id = created.body.data.id as string;
    const res = await request(app).put(`/api/v1/clinical-catalog/${id}`).set(bearer(token)).send({ name: 'After', name_ar: 'بعد', synonyms: ['renamed'] });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('After');
    const row = await prisma.clinicalCatalogItem.findUniqueOrThrow({ where: { id } });
    expect(row.search_text).toBe('y-01 after بعد renamed');
    const audited = await waitForAudit({ entity_type: 'clinical_catalog_item', entity_id: id, action: 'update' });
    expect(JSON.stringify(audited.changes)).toContain('After');
    expect(JSON.stringify(audited.changes)).not.toContain('search_text');
  });

  it('moves the chart mapping from a condition to a status in one update', async () => {
    const created = await post({ kind: 'diagnosis', code: 'Z-01', name: 'Mapped', name_ar: 'مربوط', dental_condition: 'caries' });
    const res = await request(app).put(`/api/v1/clinical-catalog/${created.body.data.id}`).set(bearer(token)).send({ dental_condition: null, tooth_status: 'missing' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ dental_condition: null, tooth_status: 'missing' });
    const both = await request(app).put(`/api/v1/clinical-catalog/${created.body.data.id}`).set(bearer(token)).send({ dental_condition: 'caries' });
    expect(both.status).toBe(400);
  });

  it('lets a seeded entry change only its Arabic name, synonyms and mapping', async () => {
    const ok = await request(app).put(`/api/v1/clinical-catalog/${seededId}`).set(bearer(token)).send({ name_ar: 'تسوس محدث', synonyms: ['cavity'], dental_condition: 'caries' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ name_ar: 'تسوس محدث', synonyms: ['cavity'], dental_condition: 'caries' });
    for (const field of [{ name: 'Renamed' }, { code: 'K02.99' }, { kind: 'symptom' }, { code_system: 'local' }]) {
      const refused = await request(app).put(`/api/v1/clinical-catalog/${seededId}`).set(bearer(token)).send(field);
      expect(refused.status).toBe(400);
    }
  });

  it('answers 404 for another organisation entry', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Elsewhere' } });
    const foreign = await prisma.clinicalCatalogItem.create({ data: { organization_id: other.id, kind: 'sign', code_system: 'local', name: 'Foreign', name_ar: 'أجنبي' } });
    expect((await request(app).put(`/api/v1/clinical-catalog/${foreign.id}`).set(bearer(token)).send({ name_ar: 'x' })).status).toBe(404);
    expect((await request(app).post(`/api/v1/clinical-catalog/${foreign.id}/deactivate`).set(bearer(token))).status).toBe(404);
  });

  it('deactivates and reactivates idempotently', async () => {
    const created = await post({ kind: 'sign', name: 'Toggle', name_ar: 'تبديل' });
    const id = created.body.data.id as string;
    for (let i = 0; i < 2; i += 1) {
      const off = await request(app).post(`/api/v1/clinical-catalog/${id}/deactivate`).set(bearer(token));
      expect(off.status).toBe(200);
      expect(off.body.data.is_active).toBe(false);
    }
    for (let i = 0; i < 2; i += 1) {
      const on = await request(app).post(`/api/v1/clinical-catalog/${id}/activate`).set(bearer(token));
      expect(on.status).toBe(200);
      expect(on.body.data.is_active).toBe(true);
    }
    expect(await waitForAudit({ entity_type: 'clinical_catalog_item', entity_id: id, action: 'update' })).toBeTruthy();
  });

  it('lets every clinic member read the shared catalogue while writes stay permission gated', async () => {
    expect((await request(app).get('/api/v1/clinical-catalog?all=true').set(bearer(doctorToken))).status).toBe(200);
    expect((await post({ kind: 'sign', name: 'Nope', name_ar: 'لا' }, doctorToken)).status).toBe(403);
    expect((await request(app).put(`/api/v1/clinical-catalog/${seededId}`).set(bearer(doctorToken)).send({ name_ar: 'x' })).status).toBe(403);
    expect((await request(app).get('/api/v1/clinical-catalog?all=true').set(bearer(receptionistToken))).status).toBe(200);
  });
});
