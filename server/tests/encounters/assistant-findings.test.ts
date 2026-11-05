import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';

/** Spec §9 v1.10 rule 14 + §20 note (d): assistants record symptoms and signs on in-progress visits of their branch (FR-014a, SC-008). */
describe('encounters: assistant findings intake', () => {
  let ctx: SeededContext;
  let doctor: { id: string; token: string };
  let otherDoctor: { id: string; token: string };
  let assistant: { userId: string; token: string };
  let receptionist: { userId: string; token: string };
  let patientId: string;
  let openId: string;
  let completedId: string;
  let otherBranchId: string;
  let doctorDiagnosisId: string;

  const asAssistant = (method: 'get' | 'post' | 'put' | 'delete', path: string) => request(app)[method](path).set(bearer(assistant.token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    doctor = await seedProvider(app, ctx, { schedule: false });
    otherDoctor = await seedProvider(app, ctx, { schedule: false });
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    receptionist = await createUserWithRoles(app, ctx, ['receptionist']);

    const open = await request(app).post('/api/v1/encounters').set(bearer(doctor.token)).send({ patient_id: patientId, chief_complaint: 'Open visit' });
    openId = open.body.data.id;
    const diagnosis = await request(app).post(`/api/v1/encounters/${openId}/diagnoses`).set(bearer(doctor.token)).send({ name: 'Doctor diagnosis' });
    doctorDiagnosisId = diagnosis.body.data.id;

    const completed = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: doctor.id, created_by: doctor.id, encounter_number: 'ENC-DONE',
        encounter_date: new Date(), status: 'completed', chief_complaint: 'Done',
      },
    });
    completedId = completed.id;

    const branch2 = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SEC' } });
    const patient2 = await prisma.patient.create({ data: { branch_id: branch2.id, patient_number: 'P-BR2', first_name: 'Omar', last_name: 'Nasser', phone: '+966500002000' } });
    const elsewhere = await prisma.encounter.create({
      data: {
        branch_id: branch2.id, patient_id: patient2.id, provider_id: doctor.id, created_by: doctor.id, encounter_number: 'ENC-BR2',
        encounter_date: new Date(), status: 'in_progress',
      },
    });
    otherBranchId = elsewhere.id;
  });
  afterAll(disconnectDb);

  describe('visibility', () => {
    it('lists the in-progress visits of the branch only', async () => {
      const res = await asAssistant('get', '/api/v1/encounters');
      expect(res.status).toBe(200);
      const ids = res.body.data.items.map((e: { id: string }) => e.id);
      expect(ids).toContain(openId);
      expect(ids).not.toContain(completedId);
      expect(ids).not.toContain(otherBranchId);
    });

    it('opens an in-progress visit, and answers 404 for a completed or other-branch visit', async () => {
      expect((await asAssistant('get', `/api/v1/encounters/${openId}`)).status).toBe(200);
      expect((await asAssistant('get', `/api/v1/encounters/${completedId}`)).status).toBe(404);
      expect((await asAssistant('get', `/api/v1/encounters/${otherBranchId}`)).status).toBe(404);
      expect((await asAssistant('get', `/api/v1/encounters/${completedId}/diagnoses`)).status).toBe(404);
    });

    it('lists the findings of an in-progress visit', async () => {
      const res = await asAssistant('get', `/api/v1/encounters/${openId}/diagnoses`);
      expect(res.status).toBe(200);
      expect(res.body.data.some((d: { id: string }) => d.id === doctorDiagnosisId)).toBe(true);
    });
  });

  describe('what an assistant may record', () => {
    // Audit C4-18: an assistant's symptom carries the assistant, not the visit's provider; the doctor's diagnosis carries the doctor.
    it('records who recorded each finding', async () => {
      const created = await asAssistant('post', `/api/v1/encounters/${openId}/diagnoses`).send({ kind: 'symptom', name: 'Who recorded me' });
      expect(created.status).toBe(201);
      expect((await prisma.diagnosis.findUniqueOrThrow({ where: { id: created.body.data.id } })).recorded_by).toBe(assistant.userId);
      expect((await prisma.diagnosis.findUniqueOrThrow({ where: { id: doctorDiagnosisId } })).recorded_by).toBe(doctor.id);
      // ... and the visit's findings name them, where the provider used to stand in
      const list = await asAssistant('get', `/api/v1/encounters/${openId}/diagnoses`);
      const named = list.body.data.find((d: { id: string }) => d.id === created.body.data.id);
      expect(named.recorder).toMatchObject({ id: assistant.userId });
      expect(list.body.data.find((d: { id: string }) => d.id === doctorDiagnosisId).recorder.id).toBe(doctor.id);
      await asAssistant('delete', `/api/v1/diagnoses/${created.body.data.id}`);
    });

    it('creates, updates and removes a symptom and a sign', async () => {
      for (const kind of ['symptom', 'sign'] as const) {
        const created = await asAssistant('post', `/api/v1/encounters/${openId}/diagnoses`).send({ kind, name: `Assistant ${kind}` });
        expect(created.status).toBe(201);
        expect(created.body.data).toMatchObject({ kind, type: null, certainty: null });
        const updated = await asAssistant('put', `/api/v1/diagnoses/${created.body.data.id}`).send({ severity: 'mild', tooth_numbers: [3] });
        expect(updated.status).toBe(200);
        expect(updated.body.data).toMatchObject({ severity: 'mild', tooth_numbers: [3] });
        expect((await asAssistant('delete', `/api/v1/diagnoses/${created.body.data.id}`)).status).toBe(200);
      }
    });

    it('cannot record on a completed or other-branch visit (404)', async () => {
      expect((await asAssistant('post', `/api/v1/encounters/${completedId}/diagnoses`).send({ kind: 'symptom', name: 'x' })).status).toBe(404);
      expect((await asAssistant('post', `/api/v1/encounters/${otherBranchId}/diagnoses`).send({ kind: 'symptom', name: 'x' })).status).toBe(404);
    });
  });

  describe('what an assistant may not do', () => {
    it('is refused diagnoses and chronic conditions (403 finding_kind_forbidden)', async () => {
      for (const kind of ['diagnosis', 'chronic_condition'] as const) {
        const res = await asAssistant('post', `/api/v1/encounters/${openId}/diagnoses`).send({ kind, name: `Assistant ${kind}` });
        expect(res.status).toBe(403);
        expect(res.body.message).toBe(msg('errors.finding_kind_forbidden'));
      }
      const chronic = await prisma.patient.findUniqueOrThrow({ where: { id: patientId } });
      expect(chronic.chronic_conditions).toEqual([]);
    });

    it('cannot edit or remove a doctor diagnosis (403)', async () => {
      expect((await asAssistant('put', `/api/v1/diagnoses/${doctorDiagnosisId}`).send({ notes: 'x' })).status).toBe(403);
      expect((await asAssistant('delete', `/api/v1/diagnoses/${doctorDiagnosisId}`)).status).toBe(403);
    });

    it('cannot reach notes, procedures, completion or cancellation (403)', async () => {
      expect((await asAssistant('put', `/api/v1/encounters/${openId}`).send({ clinical_notes: 'x' })).status).toBe(403);
      expect((await asAssistant('post', `/api/v1/encounters/${openId}/procedures`).send({ name: 'Scaling', unit_price: 10 })).status).toBe(403);
      expect((await asAssistant('post', `/api/v1/encounters/${openId}/complete`)).status).toBe(403);
      expect((await asAssistant('post', `/api/v1/encounters/${openId}/cancel`).send({ reason: 'not allowed' })).status).toBe(403);
    });
  });

  describe('scopes stay as they were', () => {
    it('a doctor with own scope still cannot reach another doctor visit (404)', async () => {
      expect((await request(app).get(`/api/v1/encounters/${openId}`).set(bearer(otherDoctor.token))).status).toBe(404);
      expect((await request(app).post(`/api/v1/encounters/${openId}/diagnoses`).set(bearer(otherDoctor.token)).send({ kind: 'symptom', name: 'x' })).status).toBe(404);
      const list = await request(app).get('/api/v1/encounters').set(bearer(otherDoctor.token));
      expect(list.body.data.items.map((e: { id: string }) => e.id)).not.toContain(openId);
    });

    it('a doctor keeps recording every kind on their own visit', async () => {
      for (const kind of ['diagnosis', 'symptom', 'sign', 'chronic_condition'] as const) {
        const res = await request(app).post(`/api/v1/encounters/${openId}/diagnoses`).set(bearer(doctor.token)).send({ kind, name: `Doctor ${kind}` });
        expect(res.status).toBe(201);
      }
    });

    it('a receptionist is refused (403)', async () => {
      const res = await request(app).post(`/api/v1/encounters/${openId}/diagnoses`).set(bearer(receptionist.token)).send({ kind: 'symptom', name: 'x' });
      expect(res.status).toBe(403);
      expect((await request(app).get('/api/v1/encounters').set(bearer(receptionist.token))).status).toBe(403);
    });
  });
});
