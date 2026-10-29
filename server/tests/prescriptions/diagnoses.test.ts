import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { API, addDiagnosis, createDraft, createVisit, drugOf, issue, seedRxContext, type RxContext, endRunningCourses } from './fixtures';

/**
 * 053 (MVP v1.51 §28 RX5, §21 Prescriptions 3, 7): the diagnoses a prescription names — the visit's confirmed primary ones by
 * default, only diagnosis-kind findings of the same visit, the code and names copied; a removed finding leaves a draft, an issued
 * prescription keeps its copy.
 */
describe('prescription diagnoses', () => {
  let ctx: RxContext;
  let drugId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app);
    drugId = (await drugOf(ctx.organizationId, 'amoxicillin-500-capsule')).id;
  });
  // Each case starts with no running course of the shared patient (RX9 duplicate-course warning).
  beforeEach(() => endRunningCourses(ctx));
  afterAll(disconnectDb);

  it('links the visit\'s confirmed primary diagnoses by default, with their code and names', async () => {
    const visit = await createVisit(ctx);
    const primary = await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId);
    await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId, { code: 'K02.9', name: 'Caries', type: 'secondary' });
    await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId, { code: 'K05.0', name: 'Acute gingivitis', certainty: 'provisional' });
    const res = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drugId }] });
    expect(res.status).toBe(201);
    expect(res.body.data.diagnoses).toEqual([{ diagnosis_id: primary.id, code: 'K04.7', name: 'Periapical abscess without sinus', name_ar: 'خراج ذروي بدون ناسور', removed: false }]);
  });

  it('takes the diagnoses chosen (*Prescribe* on a row), and only diagnosis findings of this visit (422 otherwise)', async () => {
    const visit = await createVisit(ctx);
    const secondary = await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId, { code: 'K02.9', name: 'Caries', type: 'secondary' });
    const chosen = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drugId }], diagnosis_ids: [secondary.id] });
    expect(chosen.body.data.diagnoses.map((d: { diagnosis_id: string }) => d.diagnosis_id)).toEqual([secondary.id]);

    const other = await createVisit(ctx);
    const elsewhere = await addDiagnosis(ctx.organizationId, other.id, ctx.patientId);
    const symptom = await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId, { kind: 'symptom', name: 'Pain' });
    for (const id of [elsewhere.id, symptom.id]) {
      const refused = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drugId }], diagnosis_ids: [id] });
      expect(refused.status).toBe(422);
      expect(refused.body.message).toBe(msg('prescription.diagnosis_not_in_visit'));
    }
  });

  it('drops a removed finding from a draft, at read and at issue (§21 Prescriptions 3)', async () => {
    const visit = await createVisit(ctx);
    const finding = await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId);
    const draft = (await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drugId }] })).body.data;
    expect(draft.diagnoses).toHaveLength(1);
    await prisma.diagnosis.update({ where: { id: finding.id }, data: { deleted_at: new Date() } });
    expect((await request(app).get(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken))).body.data.diagnoses).toEqual([]);
    const issued = await issue(app, ctx.doctorToken, draft.id);
    expect(issued.status).toBe(200);
    expect(issued.body.data.diagnoses).toEqual([]);
    expect(await prisma.prescriptionDiagnosis.count({ where: { prescription_id: draft.id } })).toBe(0);
  });

  it('keeps an issued prescription\'s copy when the finding is removed later (marked removed)', async () => {
    const visit = await createVisit(ctx);
    const finding = await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId);
    const draft = (await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drugId }] })).body.data;
    await issue(app, ctx.doctorToken, draft.id);
    await prisma.diagnosis.update({ where: { id: finding.id }, data: { deleted_at: new Date() } });
    const read = await request(app).get(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken));
    expect(read.body.data.diagnoses).toEqual([expect.objectContaining({ code: 'K04.7', removed: true })]);
  });

  it('warns on the insurance route when no diagnosis is linked (§21 Prescriptions 7)', async () => {
    const visit = await createVisit(ctx);
    const res = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drugId }], payment_route: 'insurance', diagnosis_ids: [] });
    expect(res.body.data.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'insurance_no_diagnosis', severity: 'caution' })]));
  });
});
