import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { msg, msgWith } from '../setup/i18n';
import { BLOCKING_STATUSES, TRANSITIONS } from '../../src/modules/appointment/appointment.constants';

/** Spec §8 state machine + rules 4–8, §21 case 8 (US2). */
describe('appointments: state machine', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  // Each test gets its own working day (Sun–Thu, next two weeks) so bookings never collide across tests.
  const DAYS = [nextDate(1), nextDate(2), nextDate(3), nextDate(4), nextDate(0, 9), nextDate(1, 9), nextDate(2, 9), nextDate(3, 9)];
  let day = DAYS[0];
  let slotIndex = 0;
  const useDay = (i: number) => {
    day = DAYS[i];
    slotIndex = 0;
  };
  const nextSlot = () => `${String(9 + Math.floor(slotIndex / 2)).padStart(2, '0')}:${slotIndex++ % 2 === 0 ? '00' : '30'}`;

  const book = async (overrides: Record<string, unknown> = {}) => {
    const res = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: day, start_time: nextSlot(), ...overrides });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; status: string; updated_at: string; start_time: string; date: string };
  };
  // 046 (MVP v1.44 §8 rules 28–29): these appointments are booked on later days — check-in and no-show confirm the early action.
  // 067 (MVP v1.66 §8 rule 33): each early check-in moves one patient to today, so the next one is a second arrival — confirmed here
  // (this file is about the state machine; tests/appointments/second-arrival.test.ts covers the confirmation itself).
  const act = (id: string, action: string, body: Record<string, unknown> = {}) =>
    request(app).post(`/api/v1/appointments/${id}/${action}`).set(bearer(token)).send(
      action === 'check-in' ? { early: true, confirm_second_arrival: true, ...body } : action === 'no-show' ? { early: true, ...body } : body,
    );

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { slot: 30 });
  });
  afterAll(disconnectDb);

  it('walks the happy path scheduled → confirmed → checked_in → in_progress → completed with timestamps', async () => {
    useDay(0);
    const appt = await book();
    const confirmed = await putFresh(app, `/api/v1/appointments/${appt.id}`, token, { status: 'confirmed' });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.status).toBe('confirmed');

    const checkedIn = await act(appt.id, 'check-in');
    expect(checkedIn.status).toBe(200);
    expect(checkedIn.body.message).toBe(msg('messages.appointment_checked_in'));
    expect(checkedIn.body.data.status).toBe('checked_in');
    expect(checkedIn.body.data.check_in_time).toBeTruthy();

    expect((await act(appt.id, 'start')).body.data.status).toBe('in_progress');
    // Audit D9 (CLN-13): no visit - an Owner/Admin completes it, and only with a stated reason.
    expect((await act(appt.id, 'complete')).status).toBe(400);
    const done = await act(appt.id, 'complete', { reason: 'Seen elsewhere, no record needed' });
    expect(done.body.data.status).toBe('completed');
    expect(done.body.data.check_out_time).toBeTruthy();

    // terminal: nothing else is allowed
    const again = await act(appt.id, 'check-in');
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(msgWith('errors.invalid_transition', { from: 'completed', to: 'checked_in' }));
    const edit = await putFresh(app, `/api/v1/appointments/${appt.id}`, token, { notes: 'late' });
    expect(edit.status).toBe(409);
    expect(edit.body.message).toBe(msg('errors.appointment_locked'));
  });

  it('refuses invalid moves: start before check-in, complete before start, no-show while in progress', async () => {
    useDay(1);
    const appt = await book();
    expect((await act(appt.id, 'start')).status).toBe(409);
    expect((await act(appt.id, 'complete')).status).toBe(409);
    await putFresh(app, `/api/v1/appointments/${appt.id}`, token, { status: 'confirmed' });
    await act(appt.id, 'check-in');
    await act(appt.id, 'start');
    expect((await act(appt.id, 'no-show')).status).toBe(409);
    expect((await request(app).delete(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ cancellation_reason: 'x' })).status).toBe(409);
    // statuses other than confirmed/scheduled are not settable through PUT
    const viaPut = await putFresh(app, `/api/v1/appointments/${appt.id}`, token, { status: 'completed' });
    expect(viaPut.status).toBe(400);
  });

  it('cancellation requires a reason and records who cancelled; cancelled can be re-booked', async () => {
    useDay(2);
    const appt = await book();
    const noReason = await request(app).delete(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({});
    expect(noReason.status).toBe(400);
    expect((noReason.body.error as { field: string }[])[0].field).toBe('cancellation_reason');

    const cancelled = await request(app).delete(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ cancellation_reason: 'Patient request' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({ status: 'cancelled', cancellation_reason: 'Patient request', cancelled_by: ctx.userId });

    // the slot is free again
    const reuse = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: day, start_time: appt.start_time });
    expect(reuse.status).toBe(201);
    await request(app).delete(`/api/v1/appointments/${reuse.body.data.id}`).set(bearer(token)).send({ cancellation_reason: 'cleanup' });

    const rebooked = await putFresh(app, `/api/v1/appointments/${appt.id}`, token, { status: 'scheduled' });
    expect(rebooked.status).toBe(200);
    expect(rebooked.body.data).toMatchObject({ status: 'scheduled', cancellation_reason: null, cancelled_by: null });
  });

  it('no-show marks who did it and counts on the patient; three flag the patient', async () => {
    useDay(3);
    const before = await prisma.patient.findUnique({ where: { id: patientId }, select: { no_show_count: true } });
    for (let i = 0; i < 3; i++) {
      const appt = await book();
      const res = await act(appt.id, 'no-show');
      expect(res.status).toBe(200);
      expect(res.body.data.no_show_marked_by).toBe(ctx.userId);
    }
    const after = await prisma.patient.findUnique({ where: { id: patientId }, select: { no_show_count: true } });
    expect(after!.no_show_count).toBe((before?.no_show_count ?? 0) + 3);
    const appt = await book();
    expect(appt).toBeTruthy();
    const detail = await request(app).get(`/api/v1/appointments/${appt.id}`).set(bearer(token));
    expect(detail.body.data.patient.no_show_flag).toBe(true);
    const patient = await request(app).get(`/api/v1/patients/${patientId}`).set(bearer(token));
    expect(patient.body.data.no_show_flag).toBe(true);
  });

  it('reschedules by cancelling the old one and linking the new one', async () => {
    useDay(4);
    const appt = await book();
    const res = await act(appt.id, 'reschedule', { start_time: '11:30', reason: 'Doctor delayed' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe(msg('messages.appointment_rescheduled'));
    expect(res.body.data).toMatchObject({ start_time: '11:30', status: 'scheduled', rescheduled_from: appt.id });
    const old = await request(app).get(`/api/v1/appointments/${appt.id}`).set(bearer(token));
    expect(old.body.data).toMatchObject({ status: 'cancelled', cancellation_reason: 'Doctor delayed' });
    expect((await act(appt.id, 'reschedule', { start_time: '11:00' })).status).toBe(409);
  });

  it('applies optimistic locking on updates', async () => {
    useDay(5);
    const appt = await book();
    // Hand-written on purpose: the version sent back is stale, so this cannot go through putFresh (which reads the current one).
    const stale = await request(app)
      .put(`/api/v1/appointments/${appt.id}`)
      .set(bearer(token))
      .send({ notes: 'a', expected_updated_at: '2000-01-01T00:00:00.000Z' });
    expect(stale.status).toBe(409);
    expect(stale.body.message).toBe(msg('errors.stale_write'));
    const fresh = await putFresh(app, `/api/v1/appointments/${appt.id}`, token, { notes: 'a', expected_updated_at: appt.updated_at });
    expect(fresh.status).toBe(200);
    expect(fresh.body.data.notes).toBe('a');
  });

  it('re-validates timing on update and refuses moving onto another booking', async () => {
    useDay(6);
    const a = await book();
    const b = await book();
    const clash = await putFresh(app, `/api/v1/appointments/${b.id}`, token, { start_time: a.start_time });
    expect(clash.status).toBe(409);
    const moved = await putFresh(app, `/api/v1/appointments/${b.id}`, token, { start_time: '11:00', duration: 60 });
    expect(moved.status).toBe(200);
    expect(moved.body.data).toMatchObject({ start_time: '11:00', end_time: '12:00', duration: 60 });
    const outside = await putFresh(app, `/api/v1/appointments/${b.id}`, token, { start_time: '11:45' }); // 11:45–12:45 leaves the schedule
    expect(outside.status).toBe(400);
  });

  // MVP v1.5 §8 (013 B007-2): an unconfirmed arrival is checked in directly.
  it('checks in a Scheduled appointment directly (v1.5), with the same side effects as a confirmed one', async () => {
    useDay(7);
    const appt = await book();
    expect(appt.status).toBe('scheduled');
    const checkedIn = await act(appt.id, 'check-in');
    expect(checkedIn.status).toBe(200);
    expect(checkedIn.body.message).toBe(msg('messages.appointment_checked_in'));
    expect(checkedIn.body.data.status).toBe('checked_in');
    expect(checkedIn.body.data.check_in_time).toBeTruthy();
    expect((await act(appt.id, 'start')).body.data.status).toBe('in_progress');
  });

  it('still refuses check-in from cancelled, no_show and checked_in (v1.5)', async () => {
    day = DAYS[7]; // same day as the previous case, next free slots
    const cancelled = await book();
    await request(app).delete(`/api/v1/appointments/${cancelled.id}`).set(bearer(token)).send({ cancellation_reason: 'x' });
    const fromCancelled = await act(cancelled.id, 'check-in');
    expect(fromCancelled.status).toBe(409);
    expect(fromCancelled.body.message).toBe(msgWith('errors.invalid_transition', { from: 'cancelled', to: 'checked_in' }));

    const noShow = await book();
    expect((await act(noShow.id, 'no-show')).status).toBe(200);
    expect((await act(noShow.id, 'check-in')).status).toBe(409);

    const twice = await book();
    expect((await act(twice.id, 'check-in')).status).toBe(200);
    const again = await act(twice.id, 'check-in');
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(msgWith('errors.invalid_transition', { from: 'checked_in', to: 'checked_in' }));
  });

  // 039 (MVP v1.35 §8 rule 22): Awaiting payment sits between the arrival and the waiting room.
  it('has Awaiting payment in the Valid Transitions table (v1.35)', () => {
    expect(TRANSITIONS.scheduled).toEqual(expect.arrayContaining(['checked_in', 'awaiting_payment']));
    expect(TRANSITIONS.confirmed).toEqual(expect.arrayContaining(['checked_in', 'awaiting_payment']));
    expect([...TRANSITIONS.awaiting_payment].sort()).toEqual(['cancelled', 'checked_in', 'no_show']);
    expect(TRANSITIONS.checked_in).not.toContain('awaiting_payment');
    expect(BLOCKING_STATUSES).toContain('awaiting_payment');
  });

  it('keeps an Awaiting-payment appointment\'s slot taken; a no-show or a cancellation frees it (v1.35)', async () => {
    day = DAYS[7];
    const waitingToPay = await book();
    await prisma.appointment.update({ where: { id: waitingToPay.id }, data: { status: 'awaiting_payment', check_in_time: new Date() } });
    const clash = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: day, start_time: waitingToPay.start_time });
    expect(clash.status).toBe(409);
    // The PUT check-in shortcut is not a way out of the desk: only confirmed / scheduled are settable there.
    expect((await putFresh(app, `/api/v1/appointments/${waitingToPay.id}`, token, { status: 'confirmed' })).status).toBe(409);
    const noShow = await act(waitingToPay.id, 'no-show');
    expect(noShow.status).toBe(200);
    expect(noShow.body.data.status).toBe('no_show');
    const reuse = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: day, start_time: waitingToPay.start_time });
    expect(reuse.status).toBe(201);
  });
});
