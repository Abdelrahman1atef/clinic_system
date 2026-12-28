import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { startAudit, waitForAudit } from '../setup/audit';
import {
  FULL_INTAKE, createAppointment, getAppointmentIntake, getEncounterIntake, putAppointmentIntake, putEncounterIntake, seedIntakeContext, startVisit,
  type IntakeContext,
} from './fixtures';

const complete = (id: string, token: string) => request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(token)).send({});
const cancel = (id: string, token: string) => request(app).post(`/api/v1/encounters/${id}/cancel`).set(bearer(token)).send({ reason: 'Started by mistake' });

/** MVP v1.15 §9 rules 17–18, §21 cases 6–9 — the intake inside the visit (020 US2, research R2 and R4). */
describe('GET / PUT /encounters/:encounterId/intake', () => {
  let ctx: IntakeContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedIntakeContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  describe('a visit started from an appointment (one record, research R2)', () => {
    let appointmentId: string;
    let visitId: string;
    let intakeId: string;

    beforeAll(async () => {
      appointmentId = (await createAppointment(ctx)).id;
      const recorded = await putAppointmentIntake(app, ctx.receptionistToken, appointmentId, FULL_INTAKE);
      intakeId = recorded.body.data.id;
      visitId = (await startVisit(app, ctx, { appointment_id: appointmentId })).id;
    });

    it('shows the appointment\'s intake with no write in between', async () => {
      const before = await prisma.visitIntake.findUniqueOrThrow({ where: { id: intakeId } });
      const res = await getEncounterIntake(app, ctx.doctorToken, visitId);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ ...FULL_INTAKE, id: intakeId, appointment_id: appointmentId, encounter_id: null, bmi: 25.2, recorded_by: { id: ctx.receptionistId } });
      const after = await prisma.visitIntake.findUniqueOrThrow({ where: { id: intakeId } });
      expect(after.updated_at).toEqual(before.updated_at);
      expect(after.encounter_id).toBeNull();
    });

    it('saves from the visit into the same row, stamps the visit, and the appointment shows the new values', async () => {
      const res = await putEncounterIntake(app, ctx.doctorToken, visitId, { ...FULL_INTAKE, temperature: 37.6 });
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(msg('messages.intake_saved'));
      expect(res.body.data).toMatchObject({ id: intakeId, appointment_id: appointmentId, encounter_id: visitId, temperature: 37.6, updated_by: { id: ctx.doctorId } });
      expect(await prisma.visitIntake.count({ where: { OR: [{ appointment_id: appointmentId }, { encounter_id: visitId }] } })).toBe(1);

      const fromAppointment = await getAppointmentIntake(app, ctx.receptionistToken, appointmentId);
      expect(fromAppointment.body.data).toMatchObject({ id: intakeId, temperature: 37.6, encounter_id: visitId });

      const entry = await waitForAudit({ action: 'update', entity_type: 'visit_intake', entity_id: intakeId });
      expect(entry.user_id).toBe(ctx.doctorId);
      expect(entry.changes).toEqual({ temperature: { before: 36.8, after: 37.6 }, encounter_id: { before: null, after: visitId } });
    });

    it('returns a correction made through the appointment while the visit is in progress', async () => {
      const corrected = await putAppointmentIntake(app, ctx.receptionistToken, appointmentId, { ...FULL_INTAKE, temperature: 37.6, weight: 76 });
      expect(corrected.status).toBe(200);
      const res = await getEncounterIntake(app, ctx.doctorToken, visitId);
      expect(res.body.data).toMatchObject({ id: intakeId, weight: 76, encounter_id: visitId, updated_by: { id: ctx.receptionistId } });
    });

    it('adds no entry to the patient timeline', async () => {
      const res = await request(app).get(`/api/v1/patients/${ctx.patientId}/timeline`).set(bearer(ctx.doctorToken));
      expect(res.status).toBe(200);
      const items = res.body.data.items as { type: string; ref: { entity_type: string; id: string } }[];
      expect(items.some((i) => i.ref.id === intakeId || /intake/.test(i.type) || /intake/.test(i.ref.entity_type))).toBe(false);
      expect(JSON.stringify(res.body.data)).not.toMatch(/visit_intake/);
    });

    it('is read-only once the visit is completed, from the visit and from the appointment', async () => {
      await putFresh(app, `/api/v1/encounters/${visitId}`, ctx.doctorToken, { chief_complaint: 'Check-up' });
      expect((await complete(visitId, ctx.doctorToken)).status).toBe(200);

      const write = await putEncounterIntake(app, ctx.doctorToken, visitId, { pulse: 80 });
      expect(write.status).toBe(409);
      expect(write.body.message).toBe(msg('errors.intake_not_editable'));
      const deskWrite = await putAppointmentIntake(app, ctx.receptionistToken, appointmentId, { pulse: 80 });
      expect(deskWrite.status).toBe(409);

      const read = await getEncounterIntake(app, ctx.doctorToken, visitId);
      expect(read.status).toBe(200);
      expect(read.body.data).toMatchObject({ id: intakeId, weight: 76 });
      expect((await getAppointmentIntake(app, ctx.receptionistToken, appointmentId)).body.data).toMatchObject({ id: intakeId, weight: 76 });
    });
  });

  describe('a visit without an appointment (§21 case 7)', () => {
    it('answers data: null, then keeps its own row keyed by the visit', async () => {
      // MVP v1.16 §9 rule 1: a walk-in visit now gets an appointment; visits created before v1.16 keep none.
      const visit = await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, patient_id: ctx.otherPatientId, provider_id: ctx.doctorId, created_by: ctx.doctorId,
          encounter_number: 'ENC-LEGACY-1', encounter_date: new Date(),
        },
      });
      const empty = await getEncounterIntake(app, ctx.doctorToken, visit.id);
      expect(empty.status).toBe(200);
      expect(empty.body).toMatchObject({ status: 'success', data: null });

      const first = await putEncounterIntake(app, ctx.doctorToken, visit.id, { pulse: 70, weight: 60, height: 160 });
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({ appointment_id: null, encounter_id: visit.id, pulse: 70, bmi: 23.4, recorded_by: { id: ctx.doctorId }, updated_by: null });
      await waitForAudit({ action: 'create', entity_type: 'visit_intake', entity_id: first.body.data.id });

      const second = await putEncounterIntake(app, ctx.doctorToken, visit.id, { pulse: 74 });
      expect(second.status).toBe(200);
      expect(second.body.data).toMatchObject({ id: first.body.data.id, pulse: 74, weight: null, bmi: null });
      expect(await prisma.visitIntake.count({ where: { encounter_id: visit.id } })).toBe(1);
      expect((await getEncounterIntake(app, ctx.doctorToken, visit.id)).body.data).toMatchObject({ pulse: 74 });
    });

    it('validates like the appointment route and refuses an empty intake', async () => {
      const visit = await startVisit(app, ctx, { patient_id: ctx.patientId });
      const range = await putEncounterIntake(app, ctx.doctorToken, visit.id, { pulse: 900 });
      expect(range.status).toBe(400);
      expect((range.body.error as { field: string }[]).map((e) => e.field)).toEqual(['pulse']);
      const empty = await putEncounterIntake(app, ctx.doctorToken, visit.id, {});
      expect(empty.status).toBe(400);
      expect(empty.body.message).toBe(msg('errors.intake_empty'));
    });
  });

  describe('a visit cancelled and started again from the same appointment (§21 case 6)', () => {
    it('shows the appointment\'s intake in the new visit, and a save re-stamps it', async () => {
      const appointment = await createAppointment(ctx, { patientId: ctx.otherPatientId, startTime: '11:00' });
      const first = await startVisit(app, ctx, { appointment_id: appointment.id });
      const saved = await putEncounterIntake(app, ctx.doctorToken, first.id, { pulse: 65 });
      expect(saved.status).toBe(201);
      expect(saved.body.data).toMatchObject({ appointment_id: appointment.id, encounter_id: first.id });

      expect((await cancel(first.id, ctx.doctorToken)).status).toBe(200);
      const refused = await putEncounterIntake(app, ctx.doctorToken, first.id, { pulse: 66 });
      expect(refused.status).toBe(409);
      expect(refused.body.message).toBe(msg('errors.intake_not_editable'));
      expect((await getEncounterIntake(app, ctx.doctorToken, first.id)).body.data).toMatchObject({ pulse: 65 });

      const second = await startVisit(app, ctx, { appointment_id: appointment.id });
      const shown = await getEncounterIntake(app, ctx.doctorToken, second.id);
      expect(shown.body.data).toMatchObject({ id: saved.body.data.id, pulse: 65, encounter_id: first.id });

      const restamped = await putEncounterIntake(app, ctx.doctorToken, second.id, { pulse: 67 });
      expect(restamped.status).toBe(200);
      expect(restamped.body.data).toMatchObject({ id: saved.body.data.id, pulse: 67, appointment_id: appointment.id, encounter_id: second.id });
      expect(await prisma.visitIntake.count({ where: { appointment_id: appointment.id } })).toBe(1);
    });

    it('stamps the visit on a save that changes no value, without naming an updater', async () => {
      const appointment = await createAppointment(ctx, { startTime: '12:00' });
      await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });
      const visit = await startVisit(app, ctx, { appointment_id: appointment.id });
      const res = await putEncounterIntake(app, ctx.doctorToken, visit.id, { pulse: 70 });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ pulse: 70, encounter_id: visit.id, updated_by: null });
    });
  });

  describe('who reaches a visit\'s intake (research R4)', () => {
    let openId: string;
    let completedId: string;

    beforeAll(async () => {
      openId = (await startVisit(app, ctx, { patient_id: ctx.patientId, chief_complaint: 'Open visit' })).id;
      const done = await startVisit(app, ctx, { patient_id: ctx.otherPatientId, chief_complaint: 'Done visit' });
      await putEncounterIntake(app, ctx.doctorToken, done.id, { pulse: 60 });
      expect((await complete(done.id, ctx.doctorToken)).status).toBe(200);
      completedId = done.id;
    });

    it('lets the assistant read and record on an in-progress visit of their branch', async () => {
      const write = await putEncounterIntake(app, ctx.assistantToken, openId, { pulse: 71, oxygen_saturation: 97 });
      expect(write.status).toBe(201);
      expect(write.body.data).toMatchObject({ pulse: 71, encounter_id: openId, recorded_by: { id: ctx.assistantId } });
      const read = await getEncounterIntake(app, ctx.assistantToken, openId);
      expect(read.status).toBe(200);
      expect(read.body.data).toMatchObject({ pulse: 71, oxygen_saturation: 97 });
    });

    it('answers 404 to the assistant on a completed visit', async () => {
      const read = await getEncounterIntake(app, ctx.assistantToken, completedId);
      expect(read.status).toBe(404);
      expect(read.body.message).toBe(msg('errors.encounter_not_found'));
      expect((await putEncounterIntake(app, ctx.assistantToken, completedId, { pulse: 72 })).status).toBe(404);
    });

    it('answers 404 to a doctor on another provider\'s visit, and to an unknown visit', async () => {
      const read = await getEncounterIntake(app, ctx.otherDoctorToken, openId);
      expect(read.status).toBe(404);
      expect(read.body.message).toBe(msg('errors.encounter_not_found'));
      expect((await putEncounterIntake(app, ctx.otherDoctorToken, openId, { pulse: 72 })).status).toBe(404);
      expect((await getEncounterIntake(app, ctx.ownerToken, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    });

    it('lets the owner read and record on any visit of the organisation', async () => {
      expect((await getEncounterIntake(app, ctx.ownerToken, openId)).status).toBe(200);
      expect((await putEncounterIntake(app, ctx.ownerToken, openId, { pulse: 73 })).status).toBe(200);
    });

    it('refuses the receptionist and the accountant on both routes (403)', async () => {
      for (const token of [ctx.receptionistToken, ctx.accountantToken]) {
        expect((await getEncounterIntake(app, token, openId)).status).toBe(403);
        expect((await putEncounterIntake(app, token, openId, { pulse: 75 })).status).toBe(403);
      }
    });

    it('refuses a reader of visits who holds no record_intake grant on PUT (403), and lets them read', async () => {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'encounters', action: 'record_intake' } });
      await prisma.rolePermission.delete({ where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } } });
      try {
        expect((await getEncounterIntake(app, ctx.doctorToken, openId)).status).toBe(200);
        expect((await putEncounterIntake(app, ctx.doctorToken, openId, { pulse: 76 })).status).toBe(403);
      } finally {
        await prisma.rolePermission.create({ data: { role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'own' } });
      }
    });

    it('refuses an inactive patient (409 errors.patient_inactive)', async () => {
      await prisma.patient.update({ where: { id: ctx.patientId }, data: { status: 'inactive' } });
      try {
        const res = await putEncounterIntake(app, ctx.doctorToken, openId, { pulse: 77 });
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(msg('errors.patient_inactive'));
      } finally {
        await prisma.patient.update({ where: { id: ctx.patientId }, data: { status: 'active' } });
      }
    });

    it('records a read of the visit when its intake is read (sensitive read, research R6)', async () => {
      await getEncounterIntake(app, ctx.doctorToken, openId);
      const entry = await waitForAudit({ action: 'read', entity_type: 'encounter', entity_id: openId, user_id: ctx.doctorId });
      expect(entry.changes).toBeNull();
    });
  });
});
