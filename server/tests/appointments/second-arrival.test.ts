import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 067 (MVP v1.66 §8 rule 33, owner decisions 2026-11-23): a patient already checked in today (at the desk, waiting or in the
 * chair) is not checked in a second time by the next shift without the desk confirming it. The first answer is 409
 * `appointment.patient_already_arrived` listing the open arrivals and writes nothing; `confirm_second_arrival: true` goes
 * ahead with the warning `appointment.second_arrival`. A warning, never a refusal: the patient may see a second doctor.
 */
describe('appointments: a second arrival is confirmed first (§8 rule 33)', () => {
  let ctx: CycleContext;
  let patientSeq = 0;

  const newPatient = async () => {
    patientSeq += 1;
    return prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: `P-SA-${patientSeq}-${Date.now()}`,
      first_name: 'Arrival', last_name: `Test ${patientSeq}`, phone: `+96650009${String(patientSeq).padStart(4, '0')}`,
    } });
  };

  const walkIn = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/appointments/walk-in').set(bearer(token)).send(body);
  const checkIn = (token: string, id: string, body: Record<string, unknown> = {}) =>
    request(app).post(`/api/v1/appointments/${id}/check-in`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('a second walk-in of a waiting patient lists the first arrival and writes nothing until confirmed', async () => {
    const patient = await newPatient();
    const first = await walkIn(ctx.receptionist.token, { patient_id: patient.id, provider_id: ctx.doctor.id });
    expect(first.status).toBe(201);

    const again = await walkIn(ctx.ownerToken, { patient_id: patient.id, provider_id: ctx.doctor.id, chief_complaint: 'Pain' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('appointment.patient_already_arrived');
    expect(again.body.error.arrivals).toEqual([expect.objectContaining({
      appointment_id: first.body.data.id,
      ticket_number: first.body.data.ticket_number,
      status: 'checked_in',
      provider: expect.objectContaining({ id: ctx.doctor.id }),
      checked_in_by: expect.objectContaining({ id: ctx.receptionist.id }),
    })]);
    expect(again.body.error.arrivals[0].check_in_time).toBeTruthy();
    expect(await prisma.appointment.count({ where: { patient_id: patient.id } })).toBe(1);

    const confirmed = await walkIn(ctx.ownerToken, { patient_id: patient.id, provider_id: ctx.otherDoctor.id, confirm_second_arrival: true });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.data.status).toBe('checked_in');
    expect(confirmed.body.data.warnings).toContain('appointment.second_arrival');
    expect(await prisma.appointment.count({ where: { patient_id: patient.id } })).toBe(2);
  });

  it('checking in a booking of a patient already in the chair asks first; confirmed, it arrives with the warning', async () => {
    const patient = await newPatient();
    await createAppointment(ctx, { patientId: patient.id, status: 'in_progress', startTime: '08:00' });
    const booking = await createAppointment(ctx, { patientId: patient.id, status: 'scheduled', startTime: '00:00', providerId: ctx.otherDoctor.id });

    const asked = await checkIn(ctx.receptionist.token, booking.id);
    expect(asked.status).toBe(409);
    expect(asked.body.error.code).toBe('appointment.patient_already_arrived');
    expect(asked.body.error.arrivals).toEqual([expect.objectContaining({ status: 'in_progress' })]);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('scheduled');

    const confirmed = await checkIn(ctx.receptionist.token, booking.id, { confirm_second_arrival: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.status).toBe('checked_in');
    expect(confirmed.body.data.warnings).toContain('appointment.second_arrival');
  });

  it('a finished, no-show or cancelled arrival does not count, nor an arrival in another branch, nor another patient', async () => {
    const patient = await newPatient();
    const otherPatient = await newPatient();
    await createAppointment(ctx, { patientId: patient.id, status: 'completed', startTime: '07:00' });
    await createAppointment(ctx, { patientId: patient.id, status: 'no_show', startTime: '07:30' });
    await createAppointment(ctx, { patientId: patient.id, status: 'cancelled', startTime: '08:00' });
    await createAppointment(ctx, { status: 'checked_in', startTime: '08:30', patientId: otherPatient.id });
    const elsewhere = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second arrival branch', code: 'SA-067' } });
    await createAppointment(ctx, { status: 'checked_in', startTime: '09:00', branchId: elsewhere.id });

    const res = await walkIn(ctx.receptionist.token, { patient_id: patient.id, provider_id: ctx.doctor.id });
    expect(res.status).toBe(201);
    expect(res.body.data.warnings).not.toContain('appointment.second_arrival');
  });

  it('an arrival from an earlier day still at the desk does not count against today', async () => {
    const patient = await newPatient();
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await createAppointment(ctx, { patientId: patient.id, status: 'checked_in', date: yesterday });
    const res = await walkIn(ctx.receptionist.token, { patient_id: patient.id, provider_id: ctx.doctor.id });
    expect(res.status).toBe(201);
  });
});
