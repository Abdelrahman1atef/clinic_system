import request from 'supertest';
import app from '../../src/app';
import appPrisma from '../../src/config/db';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { buildSearchText } from '../../src/modules/clinical-catalog/clinical-catalog.service';

const EN = 'Type 2 diabetes mellitus without complications';
const AR = 'داء السكري من النوع الثاني بدون مضاعفات';

/** Spec §9 v1.10 rule 13 + research R4: a chronic-condition finding also reaches the patient (FR-015/016, SC-004). */
describe('encounters: chronic-condition findings', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctor: { id: string; token: string };
  let patientId: string;
  let encounterId: string;
  let diabetesId: string;

  const chronicOf = async () => (await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).chronic_conditions;
  const setChronic = (chronic_conditions: string[]) => prisma.patient.update({ where: { id: patientId }, data: { chronic_conditions } });
  const add = (body: Record<string, unknown>, id = encounterId) =>
    request(app).post(`/api/v1/encounters/${id}/diagnoses`).set(bearer(doctor.token)).send(body);
  const patientAudits = () => prisma.auditLog.count({ where: { entity_type: 'patient', entity_id: patientId, action: 'update' } });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await prisma.rolePermission.deleteMany({
      where: { role_id: ctx.roles.doctor, permission: { resource: 'patients', action: 'update' } },
    });
    ownerToken = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    doctor = await seedProvider(app, ctx, { schedule: false });
    const created = await request(app).post('/api/v1/encounters').set(bearer(doctor.token)).send({ patient_id: patientId, chief_complaint: 'Chronic visit' });
    encounterId = created.body.data.id;
    const item = await prisma.clinicalCatalogItem.create({
      data: {
        organization_id: ctx.organizationId, kind: 'chronic_condition', code_system: 'icd10_cm', code: 'E11.9', name: EN, name_ar: AR,
        search_text: buildSearchText({ code: 'E11.9', name: EN, name_ar: AR }),
      },
    });
    diabetesId = item.id;
  });
  afterAll(disconnectDb);

  beforeEach(async () => {
    await setChronic([]);
  });

  it('lets a doctor without patients:update record E11.9; the patient gains the bilingual entry, audited', async () => {
    // Warm the patient profile cache first — the append must clear it.
    const warm = await request(app).get(`/api/v1/patients/${patientId}`).set(bearer(ownerToken));
    expect(warm.body.data.chronic_conditions).toEqual([]);
    expect((await putFresh(app, `/api/v1/patients/${patientId}`, doctor.token, { city: 'Riyadh' })).status).toBe(403);

    const res = await add({ kind: 'chronic_condition', catalog_item_id: diabetesId });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ kind: 'chronic_condition', code: 'E11.9', type: null, certainty: null });
    expect(await chronicOf()).toEqual([`${EN} / ${AR}`]);

    const after = await request(app).get(`/api/v1/patients/${patientId}`).set(bearer(ownerToken));
    expect(after.body.data.chronic_conditions).toEqual([`${EN} / ${AR}`]);

    const audited = await waitForAudit({ entity_type: 'patient', entity_id: patientId, action: 'update', description: `finding:${res.body.data.id}` });
    expect(audited.user_id).toBe(doctor.id);
    expect(audited.changes).toEqual({ chronic_conditions: { before: [], after: [`${EN} / ${AR}`] } });
  });

  it('adds a single-name free-text chronic condition as that name', async () => {
    const res = await add({ kind: 'chronic_condition', name: 'Hypertension' });
    expect(res.status).toBe(201);
    expect(await chronicOf()).toEqual(['Hypertension']);
  });

  it('adds a free-text condition with both names in the combined form', async () => {
    await add({ kind: 'chronic_condition', name: 'Asthma', name_ar: 'الربو' });
    expect(await chronicOf()).toEqual(['Asthma / الربو']);
  });

  it.each([
    ['the English name, other case', [EN.toUpperCase()]],
    ['the Arabic name', [AR]],
    ['the combined form with different spacing and case', [`  ${EN.toLowerCase()}/   ${AR}`]],
  ])('skips the append when the list already holds %s — no patient audit entry', async (_label, existing) => {
    await setChronic(existing);
    const before = await patientAudits();
    const res = await add({ kind: 'chronic_condition', catalog_item_id: diabetesId });
    expect(res.status).toBe(201);
    expect(await chronicOf()).toEqual(existing);
    expect(await expectNoAudit({ entity_type: 'patient', entity_id: patientId, action: 'update', description: `finding:${res.body.data.id}` })).toBe(0);
    expect(await patientAudits()).toBe(before);
  });

  it('keeps existing conditions and appends after them', async () => {
    await setChronic(['Hypertension']);
    await add({ kind: 'chronic_condition', catalog_item_id: diabetesId });
    expect(await chronicOf()).toEqual(['Hypertension', `${EN} / ${AR}`]);
  });

  it('does not touch the patient when a finding is edited or deleted', async () => {
    const res = await add({ kind: 'chronic_condition', name: 'Epilepsy' });
    const id = res.body.data.id as string;
    expect(await chronicOf()).toEqual(['Epilepsy']);
    await request(app).put(`/api/v1/diagnoses/${id}`).set(bearer(doctor.token)).send({ name: 'Epilepsy (controlled)', notes: 'x' });
    expect(await chronicOf()).toEqual(['Epilepsy']);
    await request(app).delete(`/api/v1/diagnoses/${id}`).set(bearer(doctor.token));
    expect(await chronicOf()).toEqual(['Epilepsy']);
  });

  it('is atomic: a failure after the append rolls the finding and the patient list back together', async () => {
    const original = appPrisma.$transaction.bind(appPrisma) as (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
    const spy = jest.spyOn(appPrisma, '$transaction').mockImplementation(((fn: (tx: unknown) => Promise<unknown>) =>
      original(async (tx) => {
        const failing = new Proxy(tx as object, {
          get: (target, prop) => {
            if (prop === 'patient') return { update: async () => { throw new Error('forced failure after the append'); } };
            const value = (target as Record<PropertyKey, unknown>)[prop];
            return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
          },
        });
        return fn(failing);
      })) as never);
    const count = await prisma.diagnosis.count({ where: { encounter_id: encounterId } });
    const res = await add({ kind: 'chronic_condition', name: 'Rolled back' });
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(await prisma.diagnosis.count({ where: { encounter_id: encounterId } })).toBe(count);
    expect(await chronicOf()).toEqual([]);
  });

  it('still appends on the open visit of an archived (inactive) patient', async () => {
    await prisma.patient.update({ where: { id: patientId }, data: { status: 'inactive' } });
    try {
      const res = await add({ kind: 'chronic_condition', name: 'Chronic kidney disease' });
      expect(res.status).toBe(201);
      expect(await chronicOf()).toEqual(['Chronic kidney disease']);
    } finally {
      await prisma.patient.update({ where: { id: patientId }, data: { status: 'active' } });
    }
  });

  it('does not append for the other kinds', async () => {
    await add({ name: 'Pulpitis' });
    await add({ kind: 'symptom', name: 'Toothache' });
    expect(await chronicOf()).toEqual([]);
  });
});
