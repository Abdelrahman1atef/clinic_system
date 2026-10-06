import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { fromMinutes, isoDate, toMinutes } from '../../src/shared/time';
import { clinicNow, createAppointment, seedCycleContext, startVisit, today, type CycleContext } from './fixtures';

/** `HH:mm` is the expected minute of day or the next one (the request may straddle a minute change). */
const minutesClose = (actual: string, expected: number) => Math.abs(toMinutes(actual) - expected) <= 1;

/**
 * 021 US3 (FR-022; MVP v1.16 §9 rule 1, research R8): a visit started without an appointment creates, in the same
 * transaction, a walk-in appointment — in progress, checked in now, for the provider's slot length — and an overlap is
 * a warning, never a refusal.
 */
describe('POST /encounters without an appointment (walk-in)', () => {
  let ctx: CycleContext;
  const walkIns = (patientId: string) => prisma.appointment.findMany({ where: { patient_id: patientId, source: 'walk_in' }, orderBy: { created_at: 'asc' } });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // A 20-minute slot every day of the week, so the slot length is the provider's whatever today is.
    for (const day of [0, 1, 2, 3, 4, 5, 6]) {
      await prisma.providerSchedule.create({ data: { user_id: ctx.doctor.id, branch_id: ctx.branchId, day_of_week: day, start_time: '00:00', end_time: '23:59', slot_duration: 20 } });
    }
  });
  afterAll(disconnectDb);

  it('creates an in-progress walk-in appointment for the doctor, now, for the provider\'s slot length — linked to the visit', async () => {
    const before = clinicNow();
    const res = await request(app).post('/api/v1/encounters').set(bearer(ctx.doctor.token)).send({ patient_id: ctx.patientId, chief_complaint: 'Swelling' });
    expect(res.status).toBe(201);
    expect(res.body.data).not.toHaveProperty('warnings');
    const appointmentId = res.body.data.appointment_id as string;
    expect(appointmentId).toBeTruthy();
    expect(res.body.data.appointment).toMatchObject({ id: appointmentId, status: 'in_progress' });

    const row = await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
    expect(row).toMatchObject({
      patient_id: ctx.patientId, provider_id: ctx.doctor.id, branch_id: ctx.branchId, room_id: null, source: 'walk_in', type: 'emergency',
      status: 'in_progress', created_by: ctx.doctor.id, service_id: null,
    });
    expect(isoDate(row.date)).toBe(before.date);
    expect(minutesClose(row.start_time, before.minutes)).toBe(true);
    // The provider's 20-minute slot — cut at 23:59 late in the evening (times are minutes of one day).
    const end = Math.min(toMinutes(row.start_time) + 20, 23 * 60 + 59);
    expect(row.end_time).toBe(fromMinutes(end));
    expect(row.duration).toBe(end - toMinutes(row.start_time));
    expect(row.check_in_time).not.toBeNull();
    expect(Math.abs((row.check_in_time as Date).getTime() - Date.now())).toBeLessThan(60_000);
    expect(row.appointment_number).toMatch(/^APT-\d{5,}$/);

    // The appointment reads back with its visit.
    const read = await request(app).get(`/api/v1/appointments/${appointmentId}`).set(bearer(ctx.ownerToken));
    expect(read.body.data.encounter).toMatchObject({ id: res.body.data.id, status: 'in_progress' });

    // Audits: the encounter create (middleware) and the appointment create (recorded by the service).
    await waitForAudit({ action: 'create', entity_type: 'encounter', entity_id: res.body.data.id });
    const entry = await waitForAudit({ action: 'create', entity_type: 'appointment', entity_id: appointmentId });
    expect(entry.user_id).toBe(ctx.doctor.id);
  });

  it('takes the appointment type from the request (default emergency) and refuses an unknown one', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.otherPatientId, appointment_type: 'new' });
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: visit.appointment_id as string } })).type).toBe('new');

    const bad = await request(app).post('/api/v1/encounters').set(bearer(ctx.doctor.token)).send({ patient_id: ctx.otherPatientId, appointment_type: 'surgery' });
    expect(bad.status).toBe(400);
    expect((bad.body.error as { field: string }[]).map((e) => e.field)).toContain('appointment_type');
  });

  it('warns about an overlap with the provider\'s booking instead of refusing, and still creates the walk-in', async () => {
    const now = clinicNow();
    const start = Math.max(0, now.minutes - 10);
    await createAppointment(ctx, { providerId: ctx.doctor.id, patientId: ctx.otherPatientId, status: 'confirmed', startTime: fromMinutes(start), duration: 60 });
    const count = (await walkIns(ctx.patientId)).length;

    const res = await request(app).post('/api/v1/encounters').set(bearer(ctx.doctor.token)).send({ patient_id: ctx.patientId });
    expect(res.status).toBe(201);
    expect(res.body.data.warnings).toEqual(['appointment.walk_in_overlap']);
    expect((await walkIns(ctx.patientId)).length).toBe(count + 1);
    expect(msg('appointment.walk_in_overlap')).toBeTruthy();
  });

  it('leaves no appointment behind when the visit cannot be created (same transaction)', async () => {
    // Take the visit number the next walk-in will draw, so its insert fails on the unique number.
    const counter = await prisma.sequenceCounter.findUnique({ where: { organization_id_name: { organization_id: ctx.organizationId, name: 'encounters' } } });
    const taken = `ENC-${String((counter?.value ?? 0) + 1).padStart(5, '0')}`;
    await prisma.encounter.create({
      data: { branch_id: ctx.branchId, patient_id: ctx.otherPatientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: taken, encounter_date: new Date() },
    });
    const appointmentsBefore = await prisma.appointment.count();

    const res = await request(app).post('/api/v1/encounters').set(bearer(ctx.doctor.token)).send({ patient_id: ctx.patientId });
    expect(res.status).toBe(409);
    expect(await prisma.appointment.count()).toBe(appointmentsBefore);
  });

  it('creates nothing for an inactive patient', async () => {
    const inactive = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-CYC-9', first_name: 'Gone', last_name: 'Away', phone: '+966500004009', status: 'inactive' } });
    const res = await request(app).post('/api/v1/encounters').set(bearer(ctx.doctor.token)).send({ patient_id: inactive.id });
    expect(res.status).toBe(409);
    expect(await prisma.appointment.count({ where: { patient_id: inactive.id } })).toBe(0);
  });

  it('invalidates the cached day list, so the walk-in shows on the calendar at once', async () => {
    const list = () => request(app).get(`/api/v1/appointments?date=${today()}`).set(bearer(ctx.ownerToken));
    const first = await list();
    expect(first.status).toBe(200);
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.otherPatientId });
    const second = await list();
    expect(second.body.data.total).toBe(first.body.data.total + 1);
    expect(second.body.data.items.map((a: { id: string }) => a.id)).toContain(visit.appointment_id);
  });

  it('creates no appointment when the visit starts from one', async () => {
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: '07:00' });
    const before = await prisma.appointment.count();
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id, appointment_type: 'new' });
    expect(visit.appointment_id).toBe(appointment.id);
    expect(await prisma.appointment.count()).toBe(before);
  });
});
