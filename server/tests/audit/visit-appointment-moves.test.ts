import request from 'supertest';
import { putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { prisma } from '../setup/db';

/**
 * Finish plan B4 (audit AUDT-02, spec section 17 rule 14): the appointment moves a visit drives - Checked-in to In-progress when the
 * visit starts, In-progress to Completed when it is completed - are recorded as appointment entries, like the cancellation already was.
 */
describe('audit: appointment moves driven by a visit', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  const day = nextDate(2, 5);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { slot: 30 });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
  });
  afterAll(disconnectDb);

  it('records the start and the completion of a visit on its appointment', async () => {
    const booked = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: day, start_time: '09:00' });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;
    await putFresh(app, `/api/v1/appointments/${appointmentId}`, token, { status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appointmentId}/check-in`).set(bearer(token)).send({ early: true });

    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appointmentId, chief_complaint: 'Cavity' });
    expect(created.status).toBe(201);
    const encounterNumber = created.body.data.encounter_number as string;

    const started = await waitForAudit({ entity_type: 'appointment', entity_id: appointmentId, description: `appointment.encounter_started:${encounterNumber}` });
    expect(started.changes).toMatchObject({ status: { before: 'checked_in', after: 'in_progress' } });

    const done = await request(app).post(`/api/v1/encounters/${created.body.data.id}/complete`).set(bearer(provider.token)).send({});
    expect(done.status).toBe(200);
    const completed = await waitForAudit({ entity_type: 'appointment', entity_id: appointmentId, description: `appointment.encounter_completed:${encounterNumber}` });
    expect(completed.changes).toMatchObject({ status: { before: 'in_progress', after: 'completed' } });
  });
});
