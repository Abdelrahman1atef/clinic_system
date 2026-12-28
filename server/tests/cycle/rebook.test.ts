import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { nextDate, pastDate, seedBranchCalendar } from '../setup/scheduling';
import { createAppointment, seedCycleContext, type CycleContext } from './fixtures';

const fieldError = (res: request.Response, name: string) =>
  (res.body.error as { field: string; message: string }[] | undefined)?.find((e) => e.field === name)?.message;

/**
 * 021 US3 (FR-023; MVP v1.16 §8 rule 17, research R9): a booking may name the past no-show or cancelled appointment it
 * replaces — same patient and branch — and is otherwise an ordinary booking; the old appointment is left as it was.
 */
describe('POST /appointments with rebooked_from', () => {
  let ctx: CycleContext;
  const day = nextDate(2, 3);
  let slot = 0;
  const nextStart = () => `${String(9 + Math.floor(slot / 2)).padStart(2, '0')}:${slot++ % 2 === 0 ? '00' : '30'}`;
  /** A free slot for a booking that should succeed; refused bookings name `11:30`, which nothing ever takes. */
  const book = (body: Record<string, unknown>, start_time = nextStart()) =>
    request(app).post('/api/v1/appointments').set(bearer(ctx.receptionist.token)).send({ patient_id: ctx.patientId, provider_id: ctx.doctor.id, date: day, start_time, ...body });
  const REFUSED = '11:30';

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await seedBranchCalendar(ctx);
    for (const dow of [0, 1, 2, 3, 4]) {
      await prisma.providerSchedule.create({ data: { user_id: ctx.doctor.id, branch_id: ctx.branchId, day_of_week: dow, start_time: '09:00', end_time: '12:00', slot_duration: 30 } });
    }
  });
  afterAll(disconnectDb);

  it.each(['no_show', 'cancelled'] as const)('books a replacement for a past %s appointment and records the link, leaving the old one untouched', async (status) => {
    const old = await createAppointment(ctx, { status, date: pastDate(), startTime: '10:00' });
    const res = await book({ rebooked_from: old.id, type: 'follow_up' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ rebooked_from: old.id, status: 'scheduled', patient_id: ctx.patientId, type: 'follow_up' });

    const after = await prisma.appointment.findUniqueOrThrow({ where: { id: old.id } });
    expect(after.status).toBe(status);
    expect(after.updated_at.getTime()).toBe(old.updated_at.getTime());
  });

  it('refuses an appointment that is not a no-show or cancelled (422 appointment.rebook_invalid)', async () => {
    const open = await createAppointment(ctx, { status: 'scheduled', date: pastDate(), startTime: '10:30' });
    const res = await book({ rebooked_from: open.id }, REFUSED);
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('appointment.rebook_invalid'));
    expect(fieldError(res, 'rebooked_from')).toBe(msg('appointment.rebook_invalid'));
  });

  it('refuses another patient\'s appointment, another branch\'s appointment and an unknown id', async () => {
    const others = await createAppointment(ctx, { status: 'no_show', date: pastDate(), patientId: ctx.otherPatientId });
    expect((await book({ rebooked_from: others.id }, REFUSED)).status).toBe(422);

    const branch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } });
    const elsewhere = await createAppointment(ctx, { status: 'cancelled', date: pastDate(), branchId: branch.id });
    expect((await book({ rebooked_from: elsewhere.id }, REFUSED)).status).toBe(422);

    const unknown = await book({ rebooked_from: '00000000-0000-4000-8000-000000000000' }, REFUSED);
    expect(unknown.status).toBe(422);
    expect(unknown.body.message).toBe(msg('appointment.rebook_invalid'));
  });

  it('validates the field shape (400)', async () => {
    const res = await book({ rebooked_from: 'not-a-uuid' }, REFUSED);
    expect(res.status).toBe(400);
    expect(fieldError(res, 'rebooked_from')).toBeTruthy();
  });

  it('still applies every booking rule', async () => {
    const old = await createAppointment(ctx, { status: 'no_show', date: pastDate(), startTime: '11:00' });
    const outside = await book({ rebooked_from: old.id }, '15:00');
    expect(outside.status).toBe(400);
    expect(fieldError(outside, 'start_time')).toBe(msg('errors.booking_outside_schedule'));

    const past = await book({ rebooked_from: old.id, date: pastDate() }, REFUSED);
    expect(past.status).toBe(400);
    expect(fieldError(past, 'start_time')).toBe(msg('errors.booking_in_past'));
    expect(await prisma.appointment.count({ where: { rebooked_from: old.id } })).toBe(0);
  });

  it('keeps re-booking a cancelled appointment at its own time working as before (no link)', async () => {
    const cancelled = await book({});
    expect(cancelled.status).toBe(201);
    const id = cancelled.body.data.id as string;
    await request(app).delete(`/api/v1/appointments/${id}`).set(bearer(ctx.receptionist.token)).send({ cancellation_reason: 'Travel' });
    const again = await putFresh(app, `/api/v1/appointments/${id}`, ctx.receptionist.token, { status: 'scheduled' });
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ status: 'scheduled', rebooked_from: null });
  });
});
