import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { msg, msgWith } from '../setup/i18n';
import { isoDate, parseDate } from '../../src/shared/time';
import { nextDate, seedBranchCalendar } from '../setup/scheduling';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';

/**
 * 046 — the edge cases an independent review of the branch found (MVP v1.44 §8 rules 28–31, §9 rule 25): a patient left at the
 * desk on an earlier day, the early arrival's booked day on later moves, a date move of an arrived appointment, *Undo
 * no-show* of a replaced or clashing no-show, a reopened visit that is cancelled, and the bulk run's refusals.
 */
describe('appointments: reception decisions — edge cases', () => {
  let ctx: CycleContext;
  let seq = 0;
  const monday = nextDate(1, 3);
  const saturday = nextDate(6, 3);

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const put = (url: string, body: Record<string, unknown>) => request(app).put(`/api/v1/${url}`).set(bearer(ctx.receptionist.token)).send(body);
  const row = (id: string) => prisma.appointment.findUniqueOrThrow({ where: { id } });
  const patient = async () => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-EDGE-${seq}`, first_name: 'Edge', last_name: `Case${seq}`, phone: `+9665000093${String(seq).padStart(2, '0')}` },
      })
    ).id;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await seedBranchCalendar(ctx);
    for (const dow of [0, 1, 2, 3, 4]) {
      await prisma.providerSchedule.create({ data: { user_id: ctx.doctor.id, branch_id: ctx.branchId, day_of_week: dow, start_time: '09:00', end_time: '12:00', slot_duration: 30 } });
    }
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  describe('a patient left at the desk on an earlier day', () => {
    it('is not let in on that day\'s date (409 appointment.not_today)', async () => {
      const apt = await createAppointment(ctx, { patientId: await patient(), date: dayFromToday(-1), startTime: '10:00', status: 'awaiting_payment', checkInTime: new Date() });
      const res = await post(ctx.receptionist.token, `appointments/${apt.id}/admit-unpaid`, { reason: 'Pays tomorrow' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msgWith('appointment.not_today', { date: dayFromToday(-1) }));
    });

    it('checked in again today only once confirmed — moved to today, still at the desk, with today\'s ticket', async () => {
      const apt = await createAppointment(ctx, { patientId: await patient(), date: dayFromToday(-1), startTime: '10:30', status: 'awaiting_payment', checkInTime: new Date() });
      expect((await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`)).status).toBe(409);
      const res = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`, { early: true });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('awaiting_payment');
      const after = await row(apt.id);
      expect(isoDate(after.date)).toBe(today());
      expect(after.ticket_number).not.toBeNull();
    });
  });

  describe('moves and the early arrival\'s booked day', () => {
    it('a move to another day clears the booked day of an early arrival', async () => {
      const apt = await createAppointment(ctx, { patientId: await patient(), date: today(), startTime: '23:00' });
      await prisma.appointment.update({ where: { id: apt.id }, data: { early_from_date: parseDate(dayFromToday(3)) } });
      const res = await putFresh(app, `/api/v1/appointments/${apt.id}`, ctx.receptionist.token, { date: monday, start_time: '10:00' });
      expect(res.status).toBe(200);
      expect((await row(apt.id)).early_from_date).toBeNull();
    });

    it('an arrived appointment moved to another day is numbered on its new day at once', async () => {
      const apt = await createAppointment(ctx, { patientId: await patient(), date: today(), startTime: '23:10', status: 'checked_in' });
      expect((await row(apt.id)).ticket_number).not.toBeNull();
      const res = await putFresh(app, `/api/v1/appointments/${apt.id}`, ctx.receptionist.token, { date: monday, start_time: '10:30' });
      expect(res.status).toBe(200);
      const after = await row(apt.id);
      expect(isoDate(after.date)).toBe(monday);
      expect(after.ticket_number).toBe(1);
    });
  });

  describe('Undo no-show', () => {
    it('is refused for a no-show already replaced by a booking (409 appointment.undo_rebooked)', async () => {
      const pid = await patient();
      const missed = await createAppointment(ctx, { patientId: pid, date: dayFromToday(-2), startTime: '09:00', status: 'no_show' });
      const replacement = await createAppointment(ctx, { patientId: pid, date: dayFromToday(5), startTime: '09:00', rebookedFrom: missed.id });
      const res = await post(ctx.receptionist.token, `appointments/${missed.id}/undo-no-show`);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msgWith('appointment.undo_rebooked', { number: replacement.appointment_number }));
    });

    it('clears the arrival it had, and warns when its time is taken meanwhile', async () => {
      const missed = await createAppointment(ctx, { patientId: await patient(), date: dayFromToday(-2), startTime: '11:00', status: 'no_show', checkInTime: new Date() });
      await createAppointment(ctx, { patientId: await patient(), date: dayFromToday(-2), startTime: '11:00', status: 'scheduled' });
      const res = await post(ctx.receptionist.token, `appointments/${missed.id}/undo-no-show`);
      expect(res.status).toBe(200);
      expect(res.body.data.warnings).toContain('appointment.undo_overlap');
      expect((await row(missed.id)).check_in_time).toBeNull();
    });
  });

  it('a reopened visit that is cancelled returns its appointment to Checked-in (rule 15)', async () => {
    const apt = await createAppointment(ctx, { patientId: await patient(), date: today(), startTime: '08:00', status: 'checked_in' });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id });
    await putFresh(app, `/api/v1/encounters/${visit.id}`, ctx.doctor.token, { clinical_notes: 'Examined.' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/complete`)).status).toBe(200);
    expect((await post(ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
    expect((await row(apt.id)).status).toBe('completed');
    const cancelled = await post(ctx.doctor.token, `encounters/${visit.id}/cancel`, { reason: 'Opened on the wrong patient' });
    expect(cancelled.status).toBe(200);
    expect((await row(apt.id)).status).toBe('checked_in');
  });

  it('the bulk run names each refusal in the reader\'s language and counts a repeated id once', async () => {
    const apt = await createAppointment(ctx, { patientId: await patient(), date: monday, startTime: '10:00' });
    const res = await post(ctx.ownerToken, 'appointments/bulk-reschedule', {
      provider_id: ctx.doctor.id, date: monday, appointment_ids: [apt.id, apt.id], action: 'move', target_date: saturday, preview: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    const [item] = res.body.data.items as { result: string; refusal: string; refusal_message: string }[];
    expect(item.result).toBe('skipped');
    expect(item.refusal_message).toBe(msg(item.refusal));
    expect(item.refusal_message).not.toBe(item.refusal);
  });
});
