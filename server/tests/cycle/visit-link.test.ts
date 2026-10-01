import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { cancelVisit, createAppointment, getAppointment, seedCycleContext, startVisit, today, type CycleContext } from './fixtures';

/**
 * 021 US3 (FR-016; MVP v1.16 §8 rule 14, research R7): an appointment read carries its visit — the encounter that is
 * not cancelled — only for callers who may read encounters, and the appointment it was rebooked from.
 */
describe('appointment reads: the visit link and rebooked_from', () => {
  let ctx: CycleContext;
  let appointmentId: string;
  let encounter: { id: string; encounter_number: string };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: '08:00' });
    appointmentId = appointment.id;
    encounter = await startVisit(app, ctx.doctor.token, { appointment_id: appointmentId });
  });
  afterAll(disconnectDb);

  it('GET /appointments/:id carries the open visit for a caller with encounters:read', async () => {
    const res = await getAppointment(app, ctx.ownerToken, appointmentId);
    expect(res.status).toBe(200);
    expect(res.body.data.encounter).toMatchObject({ id: encounter.id, encounter_number: encounter.encounter_number, status: 'in_progress' });
    expect(res.body.data.rebooked_from).toBeNull();
    expect(res.body.data).not.toHaveProperty('encounters');
  });

  it('shows the doctor their own appointment\'s visit (own scope)', async () => {
    const res = await getAppointment(app, ctx.doctor.token, appointmentId);
    expect(res.status).toBe(200);
    expect(res.body.data.encounter).toMatchObject({ id: encounter.id, status: 'in_progress' });
  });

  it('leaves the visit out for a caller without encounters:read (receptionist) — single, list and calendar reads', async () => {
    const single = await getAppointment(app, ctx.receptionist.token, appointmentId);
    expect(single.status).toBe(200);
    expect(single.body.data).not.toHaveProperty('encounter');
    expect(single.body.data).not.toHaveProperty('encounters');

    // The owner's read fills the day-list cache with the full rows; the receptionist's read of the same list must still hide the visit.
    const ownerList = await request(app).get(`/api/v1/appointments?date=${today()}`).set(bearer(ctx.ownerToken));
    expect(ownerList.body.data.items.find((a: { id: string }) => a.id === appointmentId).encounter).toMatchObject({ id: encounter.id });
    const deskList = await request(app).get(`/api/v1/appointments?date=${today()}`).set(bearer(ctx.receptionist.token));
    expect(deskList.status).toBe(200);
    for (const item of deskList.body.data.items) expect(item).not.toHaveProperty('encounter');

    const calendar = await request(app).get(`/api/v1/appointments/calendar?view=day&date=${today()}`).set(bearer(ctx.receptionist.token));
    expect(calendar.status).toBe(200);
    const items = calendar.body.data.groups.flatMap((g: { items: unknown[] }) => g.items) as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(item).not.toHaveProperty('encounter');

    const ownerCalendar = await request(app).get(`/api/v1/appointments/calendar?view=day&date=${today()}`).set(bearer(ctx.ownerToken));
    const shown = ownerCalendar.body.data.groups.flatMap((g: { items: { id: string }[] }) => g.items).find((a: { id: string }) => a.id === appointmentId);
    expect(shown.encounter).toMatchObject({ id: encounter.id });
  });

  it('answers encounter: null when the appointment has no visit or only a cancelled one', async () => {
    const plain = await createAppointment(ctx, { status: 'scheduled', startTime: '15:00' });
    expect((await getAppointment(app, ctx.ownerToken, plain.id)).body.data.encounter).toBeNull();

    const other = await createAppointment(ctx, { status: 'checked_in', startTime: '16:00' });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: other.id });
    expect((await cancelVisit(app, ctx.doctor.token, visit.id)).status).toBe(200);
    const res = await getAppointment(app, ctx.ownerToken, other.id);
    expect(res.body.data.encounter).toBeNull();
    expect(res.body.data.status).toBe('checked_in');
  });

  it('returns rebooked_from on every read', async () => {
    const missed = await createAppointment(ctx, { status: 'no_show', date: '2026-01-04' });
    const rebooked = await createAppointment(ctx, { status: 'scheduled', startTime: '17:00', rebookedFrom: missed.id });
    const res = await getAppointment(app, ctx.ownerToken, rebooked.id);
    expect(res.body.data.rebooked_from).toBe(missed.id);
    const list = await request(app).get(`/api/v1/appointments?date=${today()}&patient_id=${ctx.patientId}`).set(bearer(ctx.receptionist.token));
    expect(list.body.data.items.find((a: { id: string }) => a.id === rebooked.id).rebooked_from).toBe(missed.id);
    expect(await prisma.appointment.count({ where: { rebooked_from: missed.id } })).toBe(1);
  });
});
