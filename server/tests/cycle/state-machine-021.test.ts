import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { expectNoAudit, startAudit, waitForAudit } from '../setup/audit';
import { msgWith } from '../setup/i18n';
import { TRANSITIONS } from '../../src/modules/appointment/appointment.constants';
import { cancelVisit, createAppointment, getAppointment, seedCycleContext, startVisit, type CycleContext } from './fixtures';

/**
 * 021 US3 (FR-020, FR-021, FR-025; MVP v1.16 §8 rules 15–16 and the transition table, research R7): a cancelled visit
 * sends its in-progress appointment back to Checked-in (encounter-driven only, audited with the visit as the cause),
 * and an appointment whose visit is open cannot be completed from the appointment.
 */
describe('appointment ↔ visit state machine (v1.16)', () => {
  let ctx: CycleContext;
  let slot = 0;
  const nextStart = () => `${String(8 + Math.floor(slot / 2)).padStart(2, '0')}:${slot++ % 2 === 0 ? '00' : '30'}`;
  // 046 (§8 rule 29): a no-show before its booked time is confirmed (`early`), so the suite passes at any hour.
  const act = (id: string, action: string, token = ctx.ownerToken, body: Record<string, unknown> = {}) =>
    request(app).post(`/api/v1/appointments/${id}/${action}`).set(bearer(token)).send(action === 'no-show' ? { early: true, ...body } : body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('keeps the user-facing transition table: in_progress may only become completed', () => {
    expect(TRANSITIONS.in_progress).toEqual(['completed']);
  });

  it('moves the in-progress appointment back to checked_in when its visit is cancelled, keeping check_in_time, audited with the visit as the cause', async () => {
    const checkIn = new Date(Date.now() - 15 * 60_000);
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: nextStart(), checkInTime: checkIn });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id });
    expect((await getAppointment(app, ctx.ownerToken, appointment.id)).body.data.status).toBe('in_progress');

    const cancelled = await cancelVisit(app, ctx.doctor.token, visit.id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('cancelled');

    const after = await getAppointment(app, ctx.ownerToken, appointment.id);
    expect(after.body.data.status).toBe('checked_in');
    expect(after.body.data.encounter).toBeNull();
    expect(new Date(after.body.data.check_in_time).getTime()).toBe(checkIn.getTime());

    const entry = await waitForAudit({ action: 'update', entity_type: 'appointment', entity_id: appointment.id, description: { startsWith: 'appointment.encounter_cancelled' } });
    expect(entry.description).toContain(visit.encounter_number);
    expect(entry.changes).toMatchObject({ status: { before: 'in_progress', after: 'checked_in' } });
    expect(entry.user_id).toBe(ctx.doctor.id);

    // The doctor can start again from the same appointment.
    const again = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id });
    expect(again.id).not.toBe(visit.id);
    expect((await getAppointment(app, ctx.ownerToken, appointment.id)).body.data).toMatchObject({ status: 'in_progress', encounter: { id: again.id } });
  });

  it('lets the desk mark a no-show once the cancelled visit sent the appointment back', async () => {
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id });
    await cancelVisit(app, ctx.doctor.token, visit.id);
    const noShow = await act(appointment.id, 'no-show', ctx.receptionist.token);
    expect(noShow.status).toBe(200);
    expect(noShow.body.data.status).toBe('no_show');
  });

  it('never changes a completed appointment when its visit is cancelled', async () => {
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id });
    // The appointment was completed by other means while the visit stayed open (§21 *Appointment cycle* case 2).
    await prisma.appointment.update({ where: { id: appointment.id }, data: { status: 'completed', check_out_time: new Date() } });

    expect((await cancelVisit(app, ctx.doctor.token, visit.id)).status).toBe(200);
    expect((await getAppointment(app, ctx.ownerToken, appointment.id)).body.data.status).toBe('completed');
    expect(await expectNoAudit({ entity_id: appointment.id, description: { startsWith: 'appointment.encounter_cancelled' } })).toBe(0);
  });

  it('refuses POST /appointments/:id/complete with 409 and the visit\'s id while the visit is open', async () => {
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id });

    const refused = await act(appointment.id, 'complete');
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msgWith('appointment.visit_open', { number: visit.encounter_number }));
    expect(refused.body.error).toEqual({ encounter_id: visit.id });
    expect((await getAppointment(app, ctx.ownerToken, appointment.id)).body.data.status).toBe('in_progress');

    const arabic = await request(app).post(`/api/v1/appointments/${appointment.id}/complete`).set(bearer(ctx.ownerToken)).set('Accept-Language', 'ar').send({});
    expect(arabic.body.message).toBe(msgWith('appointment.visit_open', { number: visit.encounter_number }, 'ar'));

    // Completing the visit completes the appointment (§9 rule 4).
    await putFresh(app, `/api/v1/encounters/${visit.id}`, ctx.doctor.token, { chief_complaint: 'Check-up' });
    expect((await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send()).status).toBe(200);
    expect((await getAppointment(app, ctx.ownerToken, appointment.id)).body.data).toMatchObject({ status: 'completed', encounter: { id: visit.id, status: 'completed' } });
  });

  it('an Owner still completes an in-progress appointment that has no visit - with a reason (D9)', async () => {
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: nextStart() });
    expect((await act(appointment.id, 'start')).body.data.status).toBe('in_progress');
    const done = await act(appointment.id, 'complete', ctx.ownerToken, { reason: 'Seen elsewhere, no record needed' });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('completed');
  });

  it('completes an appointment whose only visit was cancelled', async () => {
    const appointment = await createAppointment(ctx, { status: 'in_progress', startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id });
    await cancelVisit(app, ctx.doctor.token, visit.id);
    expect((await act(appointment.id, 'start')).status).toBe(200);
    const done = await act(appointment.id, 'complete', ctx.ownerToken, { reason: 'Seen elsewhere, no record needed' });
    expect(done.status).toBe(200);
  });

  it('offers no user action that moves in_progress back to checked_in', async () => {
    const appointment = await createAppointment(ctx, { status: 'in_progress', startTime: nextStart() });
    const checkIn = await act(appointment.id, 'check-in');
    expect(checkIn.status).toBe(409);
    expect(checkIn.body.message).toBe(msgWith('errors.invalid_transition', { from: 'in_progress', to: 'checked_in' }));
    const viaPut = await putFresh(app, `/api/v1/appointments/${appointment.id}`, ctx.ownerToken, { status: 'checked_in' });
    expect(viaPut.status).toBe(400);
    expect((await getAppointment(app, ctx.ownerToken, appointment.id)).body.data.status).toBe('in_progress');
  });
});
