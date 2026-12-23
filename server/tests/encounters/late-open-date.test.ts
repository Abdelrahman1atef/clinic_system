import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { nowInZone } from '../../src/shared/time';

/**
 * Owner decision 2026-12-23 (#532): a visit that is opened late is dated the day it was opened, not the day of the appointment it
 * belongs to, and the appointment keeps its own day. The two are allowed to disagree — the visit is the clinical record of when
 * the care was written, the appointment is the booking.
 *
 * Nothing asserted this before. `createEncounter` sets `encounter_date: await visitDay(...)` (`encounter.service.ts:323`), which is
 * the organisation's local day at the moment of creation, and it never reads the appointment's date. This test is here so that a
 * future change cannot quietly start dating the visit by the appointment, which would move visits between report periods.
 */
describe('encounters: the day a late-opened visit is dated', () => {
  let ctx: SeededContext;
  let provider: { id: string; token: string };
  let patientId: string;
  let timezone: string;
  let today: string;
  let yesterday: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { slot: 30 });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const branch = await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId } });
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: branch.organization_id } });
    timezone = organization.timezone;
    today = nowInZone(timezone).date;
    yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  });
  afterAll(disconnectDb);

  it("dates the visit today and leaves its appointment on yesterday, when the arrival was checked in yesterday", async () => {
    // The arrival happened on its own day and was never opened. Written directly: the booking API does not take a past date, and
    // the point of the test is the read that follows, not how the row was made.
    const appointment = await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patientId,
        provider_id: provider.id,
        appointment_number: 'APT-LATE-1',
        date: new Date(`${yesterday}T00:00:00Z`),
        start_time: '09:00',
        end_time: '09:30',
        duration: 30,
        type: 'new',
        status: 'checked_in',
        source: 'walk_in',
        check_in_time: new Date(`${yesterday}T09:02:00Z`),
        created_by: ctx.userId,
      },
    });

    const created = await request(app)
      .post('/api/v1/encounters')
      .set(bearer(provider.token))
      .send({ appointment_id: appointment.id, chief_complaint: 'Toothache' });

    expect(created.status).toBe(201);
    expect(created.body.data.encounter_date.slice(0, 10)).toBe(today);

    // The appointment keeps the day it was booked for, and moves to in progress.
    const reloaded = await request(app).get(`/api/v1/appointments/${appointment.id}`).set(bearer(provider.token));
    expect(reloaded.status).toBe(200);
    expect(reloaded.body.data.date.slice(0, 10)).toBe(yesterday);
    expect(reloaded.body.data.status).toBe('in_progress');
  });

  it('still dates a visit today when its appointment is today', async () => {
    const appointment = await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patientId,
        provider_id: provider.id,
        appointment_number: 'APT-TODAY-1',
        date: new Date(`${today}T00:00:00Z`),
        start_time: '11:00',
        end_time: '11:30',
        duration: 30,
        type: 'new',
        status: 'checked_in',
        source: 'walk_in',
        check_in_time: new Date(),
        created_by: ctx.userId,
      },
    });

    const created = await request(app)
      .post('/api/v1/encounters')
      .set(bearer(provider.token))
      .send({ appointment_id: appointment.id, chief_complaint: 'Cleaning' });

    expect(created.status).toBe(201);
    expect(created.body.data.encounter_date.slice(0, 10)).toBe(today);
  });
});
