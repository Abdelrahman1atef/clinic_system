import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate, pastDate } from '../setup/scheduling';
import { msg, msgWith } from '../setup/i18n';

const fieldsOf = (res: request.Response) => (res.body.error as { field: string; message: string }[]).map((e) => e.field);
const errorOf = (res: request.Response, field: string) => (res.body.error as { field: string; message: string }[]).find((e) => e.field === field)?.message;

/** Spec §8 rules 1–3, slots, §21 cases 1–3, 7 (US1). */
describe('appointments: slots and booking', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let room1Id: string;
  let room2Id: string;
  const sunday = nextDate(0);
  const friday = nextDate(5);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    room1Id = seeded.room1.id;
    room2Id = seeded.room2.id;
    provider = await seedProvider(app, ctx);
  });
  afterAll(disconnectDb);

  const book = (body: Record<string, unknown>, asToken = token) =>
    request(app).post('/api/v1/appointments').set(bearer(asToken)).send({ patient_id: patientId, provider_id: provider.id, date: sunday, ...body });

  it('lists the free 30-minute slots of a provider (branch hours ∩ schedule, minus bookings)', async () => {
    const res = await request(app).get(`/api/v1/appointments/slots?provider_id=${provider.id}&date=${sunday}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.duration).toBe(30);
    expect(res.body.data.holiday).toBe(false);
    expect(res.body.data.slots.map((s: { start_time: string }) => s.start_time)).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '11:30']);
    expect(res.body.data.slots[0]).toEqual({ start_time: '09:00', end_time: '09:30' });

    const long = await request(app).get(`/api/v1/appointments/slots?provider_id=${provider.id}&date=${sunday}&duration=60`).set(bearer(token));
    expect(long.body.data.slots.map((s: { start_time: string }) => s.start_time)).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00']);
  });

  it('books a slot with a sequence number and computed end time, then hides that slot', async () => {
    const res = await book({ start_time: '10:00', type: 'consultation', chief_complaint: 'Toothache' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe(msg('messages.appointment_created'));
    expect(res.body.data).toMatchObject({ appointment_number: expect.stringMatching(/^APT-\d{5}$/), start_time: '10:00', end_time: '10:30', duration: 30, status: 'scheduled', type: 'consultation', source: 'walk_in' });
    expect(res.body.data.patient).toMatchObject({ first_name: 'Sara', no_show_flag: false });
    expect(res.body.data.provider.first_name).toBe('Dina');

    const slots = await request(app).get(`/api/v1/appointments/slots?provider_id=${provider.id}&date=${sunday}`).set(bearer(token));
    expect(slots.body.data.slots.map((s: { start_time: string }) => s.start_time)).toEqual(['09:00', '09:30', '10:30', '11:00', '11:30']);
  });

  it('refuses double booking of the provider unless an owner/admin overrides', async () => {
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
    const clash = await book({ start_time: '10:00' }, receptionist.token);
    expect(clash.status).toBe(409);
    expect(clash.body.message).toBe(msg('errors.provider_double_booked'));

    const partial = await book({ start_time: '09:45' }, receptionist.token); // 09:45–10:15 overlaps 10:00–10:30
    expect(partial.status).toBe(409);

    const forbidden = await book({ start_time: '10:00', override_conflicts: true }, receptionist.token);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.message).toBe(msg('errors.override_not_allowed'));

    const overridden = await book({ start_time: '10:00', override_conflicts: true });
    expect(overridden.status).toBe(201);
  });

  it('respects room capacity', async () => {
    const first = await book({ start_time: '11:00', room_id: room1Id });
    expect(first.status).toBe(201);
    const second = await book({ start_time: '11:00', room_id: room1Id, override_conflicts: true });
    expect(second.status).toBe(409);
    expect(second.body.message).toBe(msg('errors.room_occupied'));

    const s1 = await book({ start_time: '11:30', room_id: room2Id });
    const s2 = await book({ start_time: '11:30', room_id: room2Id, override_conflicts: true });
    const s3 = await book({ start_time: '11:30', room_id: room2Id, override_conflicts: true });
    expect([s1.status, s2.status, s3.status]).toEqual([201, 201, 409]);
  });

  it('refuses past dates, closed days, hours outside the branch or the provider schedule, and holidays', async () => {
    const past = await book({ start_time: '09:00', date: pastDate() });
    expect(past.status).toBe(400);
    expect(errorOf(past, 'start_time')).toBe(msg('errors.booking_in_past'));

    const closed = await book({ start_time: '10:00', date: friday });
    expect(closed.status).toBe(400);
    expect(errorOf(closed, 'start_time')).toBe(msg('errors.booking_outside_hours'));

    const tooEarly = await book({ start_time: '08:30' });
    expect(errorOf(tooEarly, 'start_time')).toBe(msg('errors.booking_outside_hours'));

    const afternoon = await book({ start_time: '15:00' }); // branch open, provider schedule ends 12:00
    expect(afternoon.status).toBe(400);
    expect(errorOf(afternoon, 'start_time')).toBe(msg('errors.booking_outside_schedule'));

    await prisma.holiday.create({ data: { branch_id: ctx.branchId, name: 'Closed', date: new Date(`${nextDate(1)}T00:00:00.000Z`) } });
    const holiday = await book({ start_time: '09:00', date: nextDate(1) });
    expect(holiday.status).toBe(400);
    expect(errorOf(holiday, 'date')).toBe(msg('errors.booking_on_holiday'));
    const holidaySlots = await request(app).get(`/api/v1/appointments/slots?provider_id=${provider.id}&date=${nextDate(1)}`).set(bearer(token));
    expect(holidaySlots.body.data).toMatchObject({ holiday: true, slots: [] });

    // recurring holiday stored on a past year still blocks the same month/day
    const tuesday = nextDate(2);
    await prisma.holiday.create({ data: { branch_id: ctx.branchId, name: 'Founding day', date: new Date(`2020-${tuesday.slice(5)}T00:00:00.000Z`), is_recurring: true } });
    expect((await book({ start_time: '09:00', date: tuesday })).status).toBe(400);
  });

  it('falls back to branch hours for a provider without a schedule and to the service duration', async () => {
    const free = await seedProvider(app, ctx, { schedule: false });
    const slots = await request(app).get(`/api/v1/appointments/slots?provider_id=${free.id}&date=${sunday}`).set(bearer(token));
    const starts = slots.body.data.slots.map((s: { start_time: string }) => s.start_time);
    expect(starts[0]).toBe('09:00');
    expect(starts).toContain('16:30');
    expect(starts).not.toContain('13:00'); // break
    expect(starts).not.toContain('13:30');

    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Cleaning', duration: 45, default_price: 100 } });
    const res = await book({ provider_id: free.id, start_time: '14:00', service_id: service.id });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ duration: 45, end_time: '14:45', service: { name: 'Cleaning' } });
  });

  it('validates the payload and rejects foreign or inactive references', async () => {
    const invalid = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: 'x', date: '2026/01/01', start_time: '9am', type: 'party' });
    expect(invalid.status).toBe(400);
    expect(fieldsOf(invalid).sort()).toEqual(['date', 'patient_id', 'provider_id', 'start_time', 'type']);

    const nonProvider = await createUserWithRoles(app, ctx, ['receptionist']);
    const res = await book({ start_time: '09:00', provider_id: nonProvider.userId });
    expect(res.status).toBe(400);
    expect(errorOf(res, 'provider_id')).toBe(msg('errors.provider_not_found'));

    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Elsewhere' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'X', code: 'X' } });
    const stranger = await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'P-X', first_name: 'X', last_name: 'Y', phone: '+966500009000' } });
    expect((await book({ start_time: '09:00', patient_id: stranger.id })).status).toBe(404);

    const arabic = await request(app).post('/api/v1/appointments').set(bearer(token)).set('Accept-Language', 'ar').send({ patient_id: patientId, provider_id: provider.id, date: sunday, start_time: '10:00' });
    expect(arabic.status).toBe(409);
    expect(arabic.body.message).toBe(msg('errors.provider_double_booked', 'ar'));
  });

  it('serialises the slot response through the cache without changing it', async () => {
    const a = await request(app).get(`/api/v1/appointments/slots?provider_id=${provider.id}&date=${sunday}`).set(bearer(token));
    const b = await request(app).get(`/api/v1/appointments/slots?provider_id=${provider.id}&date=${sunday}`).set(bearer(token));
    expect(b.body).toEqual(a.body);
    // A new booking invalidates the cached slots.
    await book({ start_time: '09:00' });
    const c = await request(app).get(`/api/v1/appointments/slots?provider_id=${provider.id}&date=${sunday}`).set(bearer(token));
    expect(c.body.data.slots.map((s: { start_time: string }) => s.start_time)).not.toContain('09:00');
    expect(msgWith('errors.invalid_transition', { from: 'a', to: 'b' })).toContain('a');
  });

  it("carries the patient's medical alerts in appointment payloads (014 S008-5)", async () => {
    await prisma.patient.update({ where: { id: patientId }, data: { allergies: ['Penicillin'], chronic_conditions: ['Diabetes'], current_medications: [] } });
    const booked = await book({ start_time: '09:00', override_conflicts: true });
    expect(booked.status).toBe(201);
    expect(booked.body.data.patient).toMatchObject({ allergies: ['Penicillin'], chronic_conditions: ['Diabetes'], current_medications: [] });
    const detail = await request(app).get(`/api/v1/appointments/${booked.body.data.id}`).set(bearer(token));
    expect(detail.body.data.patient.allergies).toEqual(['Penicillin']);
    const list = await request(app).get(`/api/v1/appointments?date=${sunday}`).set(bearer(token));
    const row = list.body.data.items.find((a: { id: string }) => a.id === booked.body.data.id);
    expect(row.patient.chronic_conditions).toEqual(['Diabetes']);
  });
});
