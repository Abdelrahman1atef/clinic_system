import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { msgWith } from '../setup/i18n';
import { isoDate } from '../../src/shared/time';
import { createAppointment, dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { nextDate, seedBranchCalendar } from '../setup/scheduling';

/**
 * 046 (MVP v1.44 §8 rule 29; audit 2026-10-25 CLN-03 / W-05 and C4-16; owner decision 2026-10-27): *No-show* before the
 * appointment's time asks first; a no-show can be undone — back to Scheduled at its own day and time, even a past one —
 * and the patient's no-show count goes down again (never below 0), also when the no-show is re-booked in place.
 */
describe('appointments: no-show before its time, and undoing one (§8 rule 29)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(ctx.receptionist.token)).send(body);
  const countOf = async (patientId: string) => (await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).no_show_count;

  const newPatient = async (no_show_count = 0) => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-NS-${seq}`, first_name: 'No', last_name: `Show${seq}`, phone: `+9665000092${String(seq).padStart(2, '0')}`, no_show_count },
    });
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    // The re-book in place (PUT) checks its slot as a booking: the branch's hours and the doctor's mornings.
    await seedBranchCalendar(ctx);
    for (const dow of [0, 1, 2, 3, 4]) {
      await prisma.providerSchedule.create({ data: { user_id: ctx.doctor.id, branch_id: ctx.branchId, day_of_week: dow, start_time: '09:00', end_time: '12:00', slot_duration: 30 } });
    }
  });
  afterAll(disconnectDb);

  it('refuses a no-show before the appointment\'s time without the desk confirming (409 appointment.no_show_early)', async () => {
    const patient = await newPatient();
    const apt = await createAppointment(ctx, { patientId: patient.id, date: dayFromToday(1), startTime: '10:00' });
    const res = await post(`appointments/${apt.id}/no-show`);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msgWith('appointment.no_show_early', { date: dayFromToday(1), time: '10:00' }));
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).status).toBe('scheduled');
    expect(await countOf(patient.id)).toBe(0);
  });

  it('confirmed, marks it and counts it', async () => {
    const patient = await newPatient();
    const apt = await createAppointment(ctx, { patientId: patient.id, date: dayFromToday(1), startTime: '10:00' });
    const res = await post(`appointments/${apt.id}/no-show`, { early: true });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('no_show');
    expect(await countOf(patient.id)).toBe(1);
  });

  it('marks a no-show whose time has passed without asking', async () => {
    const patient = await newPatient();
    const apt = await createAppointment(ctx, { patientId: patient.id, date: dayFromToday(-1), startTime: '09:00' });
    const res = await post(`appointments/${apt.id}/no-show`);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('no_show');
  });

  it('undo puts a past no-show back to Scheduled at its own day and time, clears the marker and lowers the count', async () => {
    const patient = await newPatient();
    const apt = await createAppointment(ctx, { patientId: patient.id, date: dayFromToday(-1), startTime: '09:30' });
    await post(`appointments/${apt.id}/no-show`);
    expect(await countOf(patient.id)).toBe(1);
    const res = await post(`appointments/${apt.id}/undo-no-show`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'scheduled', start_time: '09:30' });
    const after = await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } });
    expect(isoDate(after.date)).toBe(dayFromToday(-1));
    expect(after.no_show_marked_by).toBeNull();
    expect(await countOf(patient.id)).toBe(0);
  });

  it('never lowers the count below 0', async () => {
    const patient = await newPatient();
    const apt = await createAppointment(ctx, { patientId: patient.id, date: dayFromToday(-1), startTime: '11:00', status: 'no_show' });
    const res = await post(`appointments/${apt.id}/undo-no-show`);
    expect(res.status).toBe(200);
    expect(await countOf(patient.id)).toBe(0);
  });

  it('refuses to undo an appointment that is not a no-show (409)', async () => {
    const apt = await createAppointment(ctx, { patientId: (await newPatient()).id, date: today(), startTime: '23:00' });
    const res = await post(`appointments/${apt.id}/undo-no-show`);
    expect(res.status).toBe(409);
  });

  it('a no-show re-booked in place (PUT back to Scheduled) also lowers the count', async () => {
    const patient = await newPatient();
    const apt = await createAppointment(ctx, { patientId: patient.id, date: nextDate(1, 3), startTime: '10:00' });
    await post(`appointments/${apt.id}/no-show`, { early: true });
    expect(await countOf(patient.id)).toBe(1);
    const res = await putFresh(app, `/api/v1/appointments/${apt.id}`, ctx.receptionist.token, { status: 'scheduled' });
    expect(res.status).toBe(200);
    expect(await countOf(patient.id)).toBe(0);
  });

  it('a doctor with own scope undoes only their own appointments', async () => {
    const apt = await createAppointment(ctx, { patientId: (await newPatient()).id, providerId: ctx.otherDoctor.id, date: dayFromToday(-1), startTime: '13:00', status: 'no_show' });
    const res = await request(app).post(`/api/v1/appointments/${apt.id}/undo-no-show`).set(bearer(ctx.doctor.token));
    expect([403, 404]).toContain(res.status);
  });
});
