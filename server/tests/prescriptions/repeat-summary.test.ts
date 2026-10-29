import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { createClinic } from '../setup/identity';
import { msg } from '../setup/i18n';
import { API, addDiagnosis, createDraft, createVisit, dayPlus, draftWith, drugOf, issue, issuedWith, seedRxContext, today, type RxContext } from './fixtures';

/**
 * 053 phase 1b (MVP v1.51 §28 RX19, RX20): *Repeat* — a new draft in an open visit of the same patient with the earlier lines,
 * checked again, diagnoses never copied; the hub's summary key `prescriptions` — the last three, the courses still running (the
 * *On course* chip; nothing written into `current_medications`) and the open visit a repeat would go into; other clinics 404.
 */
describe('repeat and the hub summary', () => {
  let ctx: RxContext;

  const summary = (token: string, patientId = ctx.patientId) => request(app).get(`${API}/patients/${patientId}/summary`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app, 'repeat');
    await prisma.patient.update({ where: { id: ctx.patientId }, data: { allergy_status: 'none_known' } });
  });
  afterAll(disconnectDb);

  it('repeats an issued prescription in an open visit: the lines copied, the checks run again, no diagnosis copied', async () => {
    const first = await createVisit(ctx);
    await addDiagnosis(ctx.organizationId, first.id, ctx.patientId, { code: 'K04.7' });
    const items = await Promise.all(['ibuprofen-400-tablet', 'amoxicillin-500-capsule'].map(async (slug) => ({ drug_catalog_item_id: (await drugOf(ctx.organizationId, slug)).id })));
    const draft = await createDraft(app, ctx.doctorToken, first.id, { items });
    expect(draft.body.data.diagnoses).toHaveLength(1);
    const issued = await issue(app, ctx.doctorToken, draft.body.data.id);
    expect(issued.status).toBe(200);
    const prescription = issued.body.data as { id: string };
    const later = await createVisit(ctx);
    const res = await createDraft(app, ctx.doctorToken, later.id, { repeat_of: prescription.id });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'draft', encounter_id: later.id, diagnoses: [], skipped: [] });
    expect(res.body.data.items.map((i: { generic_name: string }) => i.generic_name)).toEqual(['Ibuprofen', 'Amoxicillin']);
    // The earlier course still runs: the checks see it again (two NSAIDs / penicillins at once).
    const keys = (res.body.data.warnings as { key: string; severity: string }[]).map((w) => `${w.severity}|${w.key}`);
    expect(keys).toEqual(expect.arrayContaining(['high|duplicate_course:1:nsaid', 'high|duplicate_course:2:penicillin']));
  });

  it('refuses a repeat of another patient\'s prescription (422) or of a draft (404)', async () => {
    const other = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-RX-OTHER', first_name: 'Other', last_name: 'Patient', phone: '+966500004088' } });
    const { prescription } = await issuedWith(app, ctx, ['paracetamol-500-tablet']);
    const theirs = await createVisit(ctx, { patient_id: other.id });
    const refused = await createDraft(app, ctx.doctorToken, theirs.id, { repeat_of: prescription.id });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toBe(msg('prescription.repeat_other_patient'));
    const { draft } = await draftWith(app, ctx);
    const visit = await createVisit(ctx);
    expect((await createDraft(app, ctx.doctorToken, visit.id, { repeat_of: draft.id })).status).toBe(404);
  });

  it('skips an entry switched off since the earlier prescription, with a note', async () => {
    const { prescription } = await issuedWith(app, ctx, ['metronidazole-400-tablet', 'paracetamol-500-tablet']);
    const metronidazole = await prisma.drugCatalogItem.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'dental:metronidazole-400-tablet' } });
    await prisma.drugCatalogItem.update({ where: { id: metronidazole.id }, data: { is_active: false } });
    try {
      const res = await createDraft(app, ctx.doctorToken, (await createVisit(ctx)).id, { repeat_of: prescription.id });
      expect(res.status).toBe(201);
      expect(res.body.data.items.map((i: { generic_name: string }) => i.generic_name)).toEqual(['Paracetamol']);
      expect(res.body.data.skipped).toEqual([{ position: 1, generic_name: 'Metronidazole', reason: 'inactive' }]);
    } finally {
      await prisma.drugCatalogItem.update({ where: { id: metronidazole.id }, data: { is_active: true } });
    }
  });

  it('gives the hub the last three prescriptions, the courses still running and the open visit for *Repeat*', async () => {
    const open = await createVisit(ctx);
    const res = await summary(ctx.doctorToken);
    expect(res.status).toBe(200);
    const rx = res.body.data.prescriptions as {
      recent: { id: string; number: string; status: string; items: { generic_name: string }[] }[];
      on_course: { number: string; generic_name: string; ends_on: string }[];
      open_visit: { id: string } | null;
    };
    expect(rx.recent).toHaveLength(3);
    expect(rx.recent.every((p) => p.status === 'issued' || p.status === 'cancelled')).toBe(true);
    expect(rx.on_course.length).toBeGreaterThan(0);
    for (const course of rx.on_course) expect(course.ends_on >= today()).toBe(true);
    expect(rx.on_course.map((c) => c.generic_name)).toContain('Amoxicillin');
    // The newest in-progress visit of the patient the Doctor provides.
    expect(rx.open_visit?.id).toBe(open.id);
    // Nothing is written into the patient's current medications (RX20).
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: ctx.patientId } })).current_medications).toEqual([]);
  });

  it('ends a course on its last day: a course that ended yesterday is not running', async () => {
    const { prescription } = await issuedWith(app, ctx, ['fluconazole-50-capsule']);
    await prisma.prescription.update({ where: { id: prescription.id }, data: { issued_at: new Date(`${dayPlus(today(), -7)}T08:00:00.000Z`) } });
    const res = await summary(ctx.doctorToken);
    expect((res.body.data.prescriptions.on_course as { number: string }[]).map((c) => c.number)).not.toContain(prescription.number);
  });

  it('leaves the key out for readers without Prescriptions Read, and offers no open visit to one who cannot write', async () => {
    expect('prescriptions' in (await summary(ctx.receptionistToken)).body.data).toBe(false);
    const assistant = await summary(ctx.assistantToken);
    expect(assistant.body.data.prescriptions.open_visit).toBeNull();
  });

  it('answers a patient with no prescription with no card (null)', async () => {
    const fresh = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-RX-FRESH', first_name: 'Fresh', last_name: 'Patient', phone: '+966500004077' } });
    expect((await summary(ctx.doctorToken, fresh.id)).body.data.prescriptions).toBeNull();
  });

  it('answers 404 to another clinic repeating or reading one of these prescriptions (SC-003)', async () => {
    const { prescription } = await issuedWith(app, ctx, ['paracetamol-500-tablet']);
    const other = await createClinic('Other Repeat Clinic');
    const { token } = await createUserWithRoles(app, { ...other, roleId: other.roles.owner, userId: '' }, ['owner']);
    expect((await request(app).get(`${API}/prescriptions/${prescription.id}`).set(bearer(token))).status).toBe(404);
    expect((await summary(token)).status).toBe(404);
  });
});
