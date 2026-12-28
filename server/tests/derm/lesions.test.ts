import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { createClinic } from '../setup/identity';
import { startAudit, waitForAudit } from '../setup/audit';
import { createEncounter, createLesion, seedDermContext, today, type DermContext } from './fixtures';

/** 038 (MVP v1.34 §27.3 DM4, §27.4–27.5): lesions on the body map — numbering, rules, permissions, the module gate. */
describe('dermatology lesions', () => {
  let ctx: DermContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDermContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('creates numbered lesions per patient and shows them on the skin record', async () => {
    const first = await createLesion(app, ctx.doctorToken, ctx.patientId);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ number: 1, body_site: 'trunk', side: 'left', view: 'back', lesion_type: 'naevus', size_mm: 4, status: 'active' });
    const second = await createLesion(app, ctx.doctorToken, ctx.patientId, { body_site: 'arm', side: 'right', view: 'front' });
    expect(second.body.data.number).toBe(2);
    const other = await createLesion(app, ctx.doctorToken, ctx.otherPatientId);
    expect(other.body.data.number).toBe(1);

    const skin = await request(app).get(`/api/v1/patients/${ctx.patientId}/skin`).set(bearer(ctx.assistantToken));
    expect(skin.status).toBe(200);
    expect(skin.body.data.lesions.map((l: { number: number }) => l.number)).toEqual([1, 2]);
    expect(skin.body.data.counts).toMatchObject({ active: 2, flagged: 0, resolved: 0 });
    expect(skin.body.data.consent).toBeNull();
  });

  it('never reuses a number, even after a same-day deletion', async () => {
    const lesion = await createLesion(app, ctx.doctorToken, ctx.patientId);
    const del = await request(app).delete(`/api/v1/derm-lesions/${lesion.body.data.id}`).set(bearer(ctx.doctorToken));
    expect(del.status).toBe(200);
    const next = await createLesion(app, ctx.doctorToken, ctx.patientId);
    expect(next.body.data.number).toBe(lesion.body.data.number + 1);
  });

  it('refuses a deletion once the lesion has an observation (it can only be resolved)', async () => {
    const lesion = await createLesion(app, ctx.doctorToken, ctx.patientId);
    await request(app).post(`/api/v1/derm-lesions/${lesion.body.data.id}/observations`).set(bearer(ctx.doctorToken)).send({ observed_on: today() });
    const del = await request(app).delete(`/api/v1/derm-lesions/${lesion.body.data.id}`).set(bearer(ctx.doctorToken));
    expect(del.status).toBe(409);
  });

  it('refuses a deletion of a lesion created on an earlier day', async () => {
    const lesion = await createLesion(app, ctx.doctorToken, ctx.patientId);
    await prisma.dermLesion.update({ where: { id: lesion.body.data.id }, data: { created_at: new Date(Date.now() - 3 * 86_400_000) } });
    const del = await request(app).delete(`/api/v1/derm-lesions/${lesion.body.data.id}`).set(bearer(ctx.doctorToken));
    expect(del.status).toBe(409);
  });

  it('checks the body site, its view and its side', async () => {
    expect((await createLesion(app, ctx.doctorToken, ctx.patientId, { body_site: 'elbow' })).status).toBe(400);
    expect((await createLesion(app, ctx.doctorToken, ctx.patientId, { body_site: 'perianal_perineal', view: 'front', side: 'none' })).status).toBe(400);
    expect((await createLesion(app, ctx.doctorToken, ctx.patientId, { body_site: 'umbilicus', view: 'front', side: 'left' })).status).toBe(400);
    expect((await createLesion(app, ctx.doctorToken, ctx.patientId, { pos_x: 1.5 })).status).toBe(400);
    expect((await createLesion(app, ctx.doctorToken, ctx.patientId, { size_mm: 0 })).status).toBe(400);
    expect((await createLesion(app, ctx.doctorToken, ctx.patientId, { lesion_type: undefined })).status).toBe(400);
  });

  it('links the first visit only when it is the same patient\'s and not cancelled', async () => {
    const visit = await createEncounter(ctx);
    const ok = await createLesion(app, ctx.doctorToken, ctx.patientId, { encounter_id: visit.id });
    expect(ok.status).toBe(201);
    expect(ok.body.data.first_encounter_id).toBe(visit.id);
    const foreign = await createEncounter(ctx, ctx.otherPatientId);
    expect((await createLesion(app, ctx.doctorToken, ctx.patientId, { encounter_id: foreign.id })).status).toBe(400);
    const cancelled = await createEncounter(ctx, ctx.patientId, 'cancelled');
    expect((await createLesion(app, ctx.doctorToken, ctx.patientId, { encounter_id: cancelled.id })).status).toBe(400);
  });

  it('moves a lesion to another site keeping its number, resolves it with a date and flags clinical concern', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    const moved = await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ body_site: 'thigh', side: 'right', view: 'front', expected_updated_at: lesion.updated_at });
    expect(moved.status).toBe(200);
    expect(moved.body.data).toMatchObject({ number: lesion.number, body_site: 'thigh', side: 'right' });
    const concern = await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ clinical_concern: true, expected_updated_at: moved.body.data.updated_at });
    expect(concern.body.data.clinical_concern).toBe(true);
    const resolved = await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ status: 'resolved', status_on: '2026-01-15', expected_updated_at: concern.body.data.updated_at });
    expect(resolved.body.data).toMatchObject({ status: 'resolved', status_on: '2026-01-15' });
    const reopened = await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ status: 'active', expected_updated_at: resolved.body.data.updated_at });
    expect(reopened.body.data).toMatchObject({ status: 'active', status_on: null });
    expect((await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ status: 'excised', status_on: '2999-01-01', expected_updated_at: reopened.body.data.updated_at })).status).toBe(400);
  });

  it('tells the later saver that someone else saved first (last save wins)', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    const loaded = lesion.updated_at;
    await new Promise((r) => setTimeout(r, 20));
    await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.adminToken)).send({ note: 'admin edit', expected_updated_at: loaded });
    const late = await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ note: 'doctor edit', expected_updated_at: loaded });
    expect(late.status).toBe(200);
    expect(late.body.data).toMatchObject({ note: 'doctor edit', overwritten: true });
    const fresh = await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ note: 'again', expected_updated_at: late.body.data.updated_at });
    expect(fresh.body.data.overwritten).toBe(false);
  });

  it('follows §27.5: assistants read but do not record lesions; reception and accounting see nothing', async () => {
    expect((await createLesion(app, ctx.assistantToken, ctx.patientId)).status).toBe(403);
    expect((await createLesion(app, ctx.receptionistToken, ctx.patientId)).status).toBe(403);
    expect((await request(app).get(`/api/v1/patients/${ctx.patientId}/skin`).set(bearer(ctx.receptionistToken))).status).toBe(403);
    expect((await request(app).get(`/api/v1/patients/${ctx.patientId}/skin`).set(bearer(ctx.accountantToken))).status).toBe(403);
    expect((await createLesion(app, ctx.ownerToken, ctx.patientId)).status).toBe(201);
    expect((await createLesion(app, ctx.adminToken, ctx.patientId)).status).toBe(201);
  });

  it('records the lesion create and update in the audit log', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    expect(await waitForAudit({ entity_type: 'derm_lesion', entity_id: lesion.id, action: 'create' })).not.toBeNull();
    await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ size_mm: 5.5, expected_updated_at: lesion.updated_at });
    expect(await waitForAudit({ entity_type: 'derm_lesion', entity_id: lesion.id, action: 'update' })).not.toBeNull();
  });

  describe('a second clinic', () => {
    let dental: Awaited<ReturnType<typeof createClinic>>;
    let dentalDoctor: string;
    let dentalPatientId: string;

    beforeAll(async () => {
      // A dental-only clinic (it holds Dentistry from the test trigger, never Dermatology).
      dental = await createClinic('Dental Only');
      dentalDoctor = (await createUserWithRoles(app, { ...dental, roleId: dental.roles.owner, userId: '' }, ['doctor'])).token;
      dentalPatientId = (await prisma.patient.create({ data: { branch_id: dental.branchId, patient_number: 'P-DENT-1', first_name: 'Dental', last_name: 'Only', phone: '+966500003999' } })).id;
    });

    it('keeps clinics apart: another clinic\'s lesion and patient read as not found', async () => {
      const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
      expect((await request(app).get(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(dentalDoctor))).status).toBe(404);
      expect((await request(app).get(`/api/v1/patients/${dentalPatientId}/skin`).set(bearer(ctx.doctorToken))).status).toBe(404);
    });

    it('refuses dermatology writes in a clinic without Dermatology and shows no lesions there', async () => {
      const write = await createLesion(app, dentalDoctor, dentalPatientId);
      expect(write.status).toBe(403);
      // #115: the plan carries derm.chart (038 gives it to every plan) and what this clinic lacks is the specialty, so that is
      // the sentence - "not in your plan" would send it to a plan that lists the module.
      expect(write.body.message).toMatch(/specialty/i);
      const read = await request(app).get(`/api/v1/patients/${dentalPatientId}/skin`).set(bearer(dentalDoctor));
      // A *records* module keeps reading (§25 P33): nothing was ever recorded, so the record is empty.
      expect(read.status).toBe(200);
      expect(read.body.data.lesions).toEqual([]);
    });
  });
});
