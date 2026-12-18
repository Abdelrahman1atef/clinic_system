import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs, provisionRoles } from '../setup/auth';
import { field, msg, msgWith } from '../setup/i18n';
import { nextDate } from '../setup/scheduling';
import { INTAKE_FIELD_NAMES, type IntakeFieldName } from '../../src/shared/intake';
import {
  FULL_INTAKE, createAppointment, dayFromToday, encounterIntakeUrl, getAppointmentIntake, putAppointmentIntake, seedIntakeContext, startVisit,
  type IntakeContext,
} from './fixtures';

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/intake-reference.json'), 'utf8')) as {
  fields: Record<IntakeFieldName, { min: number; max: number }>;
  values: Record<IntakeFieldName, { below: number; above: number; too_many_decimals: number }>;
};

/** data-model *Response shapes* `Intake` — an intake response carries these keys and nothing else (FR-008). */
const INTAKE_KEYS = [
  'appointment_id', 'blood_glucose', 'bmi', 'created_at', 'diastolic', 'encounter_id', 'glucose_timing', 'height', 'id', 'notes', 'oxygen_saturation',
  'pulse', 'recorded_by', 'respiratory_rate', 'systolic', 'temperature', 'updated_at', 'updated_by', 'weight',
];

const fieldError = (res: request.Response, name: string) =>
  (res.body.error as { field: string; message: string }[] | undefined)?.find((e) => e.field === name)?.message;

/** MVP v1.15 §9 rules 17–18, §21 *Front-Desk Intake* — the intake on the appointment (020 US1). */
describe('PUT / GET /appointments/:appointmentId/intake', () => {
  let ctx: IntakeContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedIntakeContext(app);
  });
  afterAll(disconnectDb);

  describe('recording', () => {
    it('records the nine values as the receptionist: 201 with the body-mass index and who recorded it', async () => {
      const appointment = await createAppointment(ctx);
      const res = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, FULL_INTAKE);
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('messages.intake_saved'));
      expect(res.body.data).toMatchObject({
        ...FULL_INTAKE,
        appointment_id: appointment.id,
        encounter_id: null,
        bmi: 25.2,
        recorded_by: { id: ctx.receptionistId, name: 'receptionist User' },
        updated_by: null,
      });
      expect(Object.keys(res.body.data).sort()).toEqual(INTAKE_KEYS);
      expect(Object.keys(res.body.data.recorded_by).sort()).toEqual(['id', 'name']);
      const rows = await prisma.visitIntake.findMany({ where: { appointment_id: appointment.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ branch_id: ctx.branchId, patient_id: ctx.patientId, recorded_by: ctx.receptionistId, updated_by: null });
    });

    it('marks a blood-sugar value as random when no timing is sent, and drops a timing sent without a value', async () => {
      const withValue = await createAppointment(ctx);
      const random = await putAppointmentIntake(app, ctx.receptionistToken, withValue.id, { blood_glucose: 140 });
      expect(random.status).toBe(201);
      expect(random.body.data).toMatchObject({ blood_glucose: 140, glucose_timing: 'random' });

      const withoutValue = await createAppointment(ctx);
      const dropped = await putAppointmentIntake(app, ctx.receptionistToken, withoutValue.id, { pulse: 70, glucose_timing: 'fasting' });
      expect(dropped.status).toBe(201);
      expect(dropped.body.data).toMatchObject({ pulse: 70, blood_glucose: null, glucose_timing: null });
    });

    it('accepts a partial intake (one value) and a note-only intake; the body-mass index needs both measures', async () => {
      const one = await createAppointment(ctx);
      const partial = await putAppointmentIntake(app, ctx.receptionistToken, one.id, { weight: 80 });
      expect(partial.status).toBe(201);
      expect(partial.body.data).toMatchObject({ weight: 80, height: null, bmi: null, systolic: null, notes: null });

      const two = await createAppointment(ctx);
      const noteOnly = await putAppointmentIntake(app, ctx.receptionistToken, two.id, { notes: '  Patient refused the readings  ' });
      expect(noteOnly.status).toBe(201);
      expect(noteOnly.body.data).toMatchObject({ notes: 'Patient refused the readings', pulse: null, bmi: null });
    });

    it('refuses an intake with no value and no note (400 errors.intake_empty)', async () => {
      const appointment = await createAppointment(ctx);
      for (const body of [{}, { systolic: null, notes: null }, { notes: '   ' }, { glucose_timing: 'fasting' }]) {
        const res = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, body);
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(msg('errors.intake_empty'));
      }
      expect(await prisma.visitIntake.count({ where: { appointment_id: appointment.id } })).toBe(0);
    });
  });

  describe('replacing', () => {
    it('replaces the values on a second save: 200, one row, omitted fields cleared, updated_by set', async () => {
      const appointment = await createAppointment(ctx);
      const first = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, FULL_INTAKE);
      expect(first.status).toBe(201);

      const second = await putAppointmentIntake(app, ctx.doctorToken, appointment.id, { systolic: 130, diastolic: 85, weight: 75 });
      expect(second.status).toBe(200);
      expect(second.body.message).toBe(msg('messages.intake_saved'));
      expect(second.body.data).toMatchObject({
        id: first.body.data.id,
        systolic: 130, diastolic: 85, weight: 75,
        pulse: null, respiratory_rate: null, temperature: null, oxygen_saturation: null, blood_glucose: null, glucose_timing: null, height: null, notes: null,
        bmi: null,
        recorded_by: { id: ctx.receptionistId },
        updated_by: { id: ctx.doctorId, name: 'doctor User' },
      });
      expect(await prisma.visitIntake.count({ where: { appointment_id: appointment.id } })).toBe(1);
    });
  });

  describe('validation', () => {
    let appointmentId: string;
    beforeAll(async () => {
      appointmentId = (await createAppointment(ctx)).id;
    });

    it.each(INTAKE_FIELD_NAMES)('refuses %s below, above or with too many decimals, naming the field and its range', async (name) => {
      const { min, max } = fixture.fields[name];
      const expected = msgWith('validation.out_of_range', { field: field(name), min, max });
      const cases = fixture.values[name];
      for (const value of [cases.below, cases.above, cases.too_many_decimals, 'abc', true]) {
        const res = await putAppointmentIntake(app, ctx.receptionistToken, appointmentId, { pulse: 72, [name]: value });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(msg('errors.validation_error'));
        expect(fieldError(res, name)).toBe(expected);
      }
    });

    it('names the field and range in Arabic too', async () => {
      const res = await request(app)
        .put(`/api/v1/appointments/${appointmentId}/intake`)
        .set(bearer(ctx.receptionistToken))
        .set('Accept-Language', 'ar')
        .send({ pulse: 900 });
      expect(res.status).toBe(400);
      expect(fieldError(res, 'pulse')).toBe(msgWith('validation.out_of_range', { field: field('pulse', 'ar'), min: 20, max: 250 }, 'ar'));
    });

    it('refuses a diastolic pressure that is not lower than the systolic', async () => {
      for (const diastolic of [120, 130]) {
        const res = await putAppointmentIntake(app, ctx.receptionistToken, appointmentId, { systolic: 120, diastolic });
        expect(res.status).toBe(400);
        expect(fieldError(res, 'diastolic')).toBe(msgWith('validation.diastolic_below_systolic', { field: field('diastolic') }));
      }
    });

    it('refuses an unknown blood-sugar timing and a note longer than 1000 characters', async () => {
      const timing = await putAppointmentIntake(app, ctx.receptionistToken, appointmentId, { blood_glucose: 100, glucose_timing: 'after_meal' });
      expect(timing.status).toBe(400);
      expect(fieldError(timing, 'glucose_timing')).toBeTruthy();

      const notes = await putAppointmentIntake(app, ctx.receptionistToken, appointmentId, { notes: 'x'.repeat(1001) });
      expect(notes.status).toBe(400);
      expect(fieldError(notes, 'notes')).toBe(msgWith('validation.max_length', { field: field('notes'), max: 1000 }));
    });

    it('saved nothing while every save was refused', async () => {
      expect(await prisma.visitIntake.count({ where: { appointment_id: appointmentId } })).toBe(0);
    });

    it('accepts the limits themselves and numbers sent as text', async () => {
      const res = await putAppointmentIntake(app, ctx.receptionistToken, appointmentId, { systolic: '260', diastolic: 30, temperature: '45', weight: 0.5, height: 260 });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ systolic: 260, diastolic: 30, temperature: 45, weight: 0.5, height: 260 });
    });
  });

  describe('when a save is allowed (rule 18)', () => {
    // 039 (MVP v1.35 §8 rule 22): the desk takes the intake of a patient who is paying (Awaiting payment) too.
    it.each(['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'] as const)('accepts a %s appointment of today', async (status) => {
      const appointment = await createAppointment(ctx, { status });
      expect((await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 })).status).toBe(201);
    });

    it.each(['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'] as const)('refuses a %s appointment of another day (409)', async (status) => {
      for (const date of [dayFromToday(-1), dayFromToday(1)]) {
        const appointment = await createAppointment(ctx, { status, date });
        const res = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(msg('errors.intake_not_editable'));
      }
    });

    it('accepts an in-progress appointment, whatever its date', async () => {
      const appointment = await createAppointment(ctx, { status: 'in_progress', date: dayFromToday(-1) });
      expect((await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 })).status).toBe(201);
    });

    it.each(['completed', 'cancelled', 'no_show'] as const)('refuses a %s appointment (409)', async (status) => {
      const appointment = await createAppointment(ctx, { status });
      const res = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('errors.intake_not_editable'));
    });

    it('refuses an inactive patient (409 errors.patient_inactive)', async () => {
      const appointment = await createAppointment(ctx, { patientId: ctx.inactivePatientId });
      const res = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('errors.patient_inactive'));
    });
  });

  describe('kept with its appointment (§21 cases 4–5)', () => {
    it('still returns the intake after the appointment is cancelled, read-only', async () => {
      const appointment = await createAppointment(ctx, { status: 'scheduled' });
      await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 66 });
      const cancelled = await request(app).delete(`/api/v1/appointments/${appointment.id}`).set(bearer(ctx.receptionistToken)).send({ cancellation_reason: 'Patient called' });
      expect(cancelled.status).toBe(200);

      const read = await getAppointmentIntake(app, ctx.receptionistToken, appointment.id);
      expect(read.status).toBe(200);
      expect(read.body.data).toMatchObject({ pulse: 66, appointment_id: appointment.id });
      expect((await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 })).status).toBe(409);
    });

    it('still returns the intake after a no-show, and a new appointment of the same patient starts without one', async () => {
      const appointment = await createAppointment(ctx, { status: 'confirmed' });
      await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 67 });
      // 046 (§8 rule 29): a no-show before the booked time is confirmed (`early`) — the test runs at any hour.
      const noShow = await request(app).post(`/api/v1/appointments/${appointment.id}/no-show`).set(bearer(ctx.receptionistToken)).send({ early: true });
      expect(noShow.status).toBe(200);
      expect((await getAppointmentIntake(app, ctx.receptionistToken, appointment.id)).body.data).toMatchObject({ pulse: 67 });

      const next = await createAppointment(ctx, { status: 'scheduled' });
      const fresh = await getAppointmentIntake(app, ctx.receptionistToken, next.id);
      expect(fresh.status).toBe(200);
      expect(fresh.body.data).toBeNull();
    });

    it('stays with the original appointment when it is rescheduled', async () => {
      for (const day of [0, 1, 2, 3, 4]) {
        await prisma.workingHours.create({ data: { branch_id: ctx.branchId, day_of_week: day, start_time: '09:00', end_time: '17:00' } });
        await prisma.providerSchedule.create({ data: { user_id: ctx.doctorId, branch_id: ctx.branchId, day_of_week: day, start_time: '09:00', end_time: '17:00', slot_duration: 30 } });
      }
      const original = await createAppointment(ctx, { status: 'scheduled', patientId: ctx.otherPatientId });
      await putAppointmentIntake(app, ctx.receptionistToken, original.id, { pulse: 68 });

      const moved = await request(app)
        .post(`/api/v1/appointments/${original.id}/reschedule`)
        .set(bearer(ctx.receptionistToken))
        .send({ date: nextDate(1), start_time: '10:00' });
      expect(moved.status).toBe(201);
      expect(moved.body.data.rescheduled_from).toBe(original.id);

      expect((await getAppointmentIntake(app, ctx.receptionistToken, moved.body.data.id)).body.data).toBeNull();
      expect((await getAppointmentIntake(app, ctx.receptionistToken, original.id)).body.data).toMatchObject({ pulse: 68, appointment_id: original.id });
    });

    it('keeps one intake per appointment for two appointments of one patient on the same day', async () => {
      const morning = await createAppointment(ctx, { startTime: '09:00' });
      const afternoon = await createAppointment(ctx, { startTime: '15:00' });
      await putAppointmentIntake(app, ctx.receptionistToken, morning.id, { pulse: 61 });
      await putAppointmentIntake(app, ctx.receptionistToken, afternoon.id, { pulse: 62 });
      const first = await getAppointmentIntake(app, ctx.receptionistToken, morning.id);
      const second = await getAppointmentIntake(app, ctx.receptionistToken, afternoon.id);
      expect(first.body.data).toMatchObject({ pulse: 61, appointment_id: morning.id });
      expect(second.body.data).toMatchObject({ pulse: 62, appointment_id: afternoon.id });
      expect(first.body.data.id).not.toBe(second.body.data.id);
    });
  });

  describe('scope', () => {
    it('answers 404 to a doctor on another provider\'s appointment', async () => {
      const appointment = await createAppointment(ctx, { providerId: ctx.otherDoctorId });
      await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });
      const read = await getAppointmentIntake(app, ctx.doctorToken, appointment.id);
      expect(read.status).toBe(404);
      expect(read.body.message).toBe(msg('errors.appointment_not_found'));
      const write = await putAppointmentIntake(app, ctx.doctorToken, appointment.id, { pulse: 71 });
      expect(write.status).toBe(404);
      // The appointment's own doctor reaches it.
      expect((await getAppointmentIntake(app, ctx.otherDoctorToken, appointment.id)).body.data).toMatchObject({ pulse: 70 });
      expect((await putAppointmentIntake(app, ctx.otherDoctorToken, appointment.id, { pulse: 71 })).status).toBe(200);
    });

    it('answers 404 to a user of another organisation, and to an unknown appointment', async () => {
      const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Foreign Clinic' } });
      const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Foreign', code: 'FOR', is_main: true } });
      const roles = await provisionRoles(organization.id);
      await prisma.user.create({
        data: {
          organization_id: organization.id, branch_id: branch.id, email: 'foreign-owner@test.clinic', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
          first_name: 'Foreign', last_name: 'Owner', user_roles: { create: [{ role_id: roles.owner }] },
        },
      });
      const foreignToken = await loginAs(app, 'foreign-owner@test.clinic');
      const appointment = await createAppointment(ctx);
      await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });

      const read = await getAppointmentIntake(app, foreignToken, appointment.id);
      expect(read.status).toBe(404);
      expect(read.body.message).toBe(msg('errors.appointment_not_found'));
      expect((await putAppointmentIntake(app, foreignToken, appointment.id, { pulse: 99 })).status).toBe(404);
      expect((await getAppointmentIntake(app, ctx.ownerToken, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    });
  });

  describe('reading (FR-009)', () => {
    it('returns data: null before the first save and the intake after it', async () => {
      const appointment = await createAppointment(ctx);
      const before = await getAppointmentIntake(app, ctx.receptionistToken, appointment.id);
      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({ status: 'success', data: null });

      await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, FULL_INTAKE);
      const after = await getAppointmentIntake(app, ctx.doctorToken, appointment.id);
      expect(after.status).toBe(200);
      expect(after.body.data).toMatchObject({ ...FULL_INTAKE, bmi: 25.2 });
      expect(Object.keys(after.body.data).sort()).toEqual(INTAKE_KEYS);
    });

    it('refuses a custom role that only reads appointments (403 on GET and PUT)', async () => {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'appointments', action: 'read' } });
      const role = await prisma.role.create({
        data: { organization_id: ctx.organizationId, name: 'Desk viewer', slug: 'desk_viewer', role_permissions: { create: [{ permission_id: permission.id, scope: 'all' }] } },
      });
      await prisma.user.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'viewer-intake@test.clinic', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
          first_name: 'Desk', last_name: 'Viewer', user_roles: { create: [{ role_id: role.id }] },
        },
      });
      const viewerToken = await loginAs(app, 'viewer-intake@test.clinic');
      const appointment = await createAppointment(ctx);
      await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });

      // They read the appointment itself, without the intake.
      const own = await request(app).get(`/api/v1/appointments/${appointment.id}`).set(bearer(viewerToken));
      expect(own.status).toBe(200);
      expect(JSON.stringify(own.body)).not.toMatch(/intake|pulse/);
      expect((await getAppointmentIntake(app, viewerToken, appointment.id)).status).toBe(403);
      expect((await putAppointmentIntake(app, viewerToken, appointment.id, { pulse: 71 })).status).toBe(403);
    });

    it('refuses the accountant, who reads no appointments (403)', async () => {
      const appointment = await createAppointment(ctx);
      expect((await getAppointmentIntake(app, ctx.accountantToken, appointment.id)).status).toBe(403);
      expect((await putAppointmentIntake(app, ctx.accountantToken, appointment.id, { pulse: 70 })).status).toBe(403);
    });
  });

  describe('the receptionist stays out of the visit (FR-008)', () => {
    it('reads and records on the appointment, and gets 403 on the visit and on both visit intake routes', async () => {
      const appointment = await createAppointment(ctx);
      expect((await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 })).status).toBe(201);
      expect((await getAppointmentIntake(app, ctx.receptionistToken, appointment.id)).status).toBe(200);

      const visit = await startVisit(app, ctx, { appointment_id: appointment.id });
      expect((await request(app).get(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.receptionistToken))).status).toBe(403);
      expect((await request(app).get(encounterIntakeUrl(visit.id)).set(bearer(ctx.receptionistToken))).status).toBe(403);
      expect((await request(app).put(encounterIntakeUrl(visit.id)).set(bearer(ctx.receptionistToken)).send({ pulse: 75 })).status).toBe(403);

      // The appointment stays their way in while the visit is in progress (clarification 4).
      const corrected = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 74 });
      expect(corrected.status).toBe(200);
      expect(corrected.body.data).toMatchObject({ pulse: 74, updated_by: { id: ctx.receptionistId } });
    });
  });
});
