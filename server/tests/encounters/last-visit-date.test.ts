import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { asOrg, seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import * as repo from '../../src/modules/encounter/encounter.repository';

/**
 * Audit G12 (MVP §14, `last_visit_date` filters): the patient's last visit moved to the completed visit's date even when that date was OLDER - reopen an
 * earlier visit, complete it again, and a newer last visit was overwritten (the patient search and the segments then read it wrong). The date now only
 * moves forward, in one conditional write.
 */
describe('the patient\'s last visit date only moves forward (audit G12)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let provider: { id: string; token: string };
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const lastVisit = async () => (await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).last_visit_date;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    provider = await seedProvider(app, ctx, { slot: 30 });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
  });
  afterAll(disconnectDb);

  it('sets the date when there is none, moves it to a newer visit, and leaves it alone for an older one', async () => {
    // The repository runs under the clinic's row-level security, as in a request: the organisation is the caller's context.
    const setLast = (date: Date) => asOrg(ctx.organizationId, () => repo.setPatientLastVisit(patientId, date));
    await prisma.patient.update({ where: { id: patientId }, data: { last_visit_date: null } });
    await setLast(day('2026-03-10'));
    expect(await lastVisit()).toEqual(day('2026-03-10'));
    await setLast(day('2026-05-02'));
    expect(await lastVisit()).toEqual(day('2026-05-02'));
    await setLast(day('2026-04-01')); // an older visit, completed again
    expect(await lastVisit()).toEqual(day('2026-05-02'));
    await setLast(day('2026-05-02')); // the same day: nothing to change
    expect(await lastVisit()).toEqual(day('2026-05-02'));
  });

  it('keeps a newer last visit when an earlier visit is reopened and completed again', async () => {
    const booked = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: nextDate(2, 5), start_time: '09:00' });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;
    await putFresh(app, `/api/v1/appointments/${appointmentId}`, token, { status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appointmentId}/check-in`).set(bearer(token)).send({ early: true });
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appointmentId, chief_complaint: 'Checkup' });
    const encounterId = created.body.data.id as string;
    expect((await request(app).post(`/api/v1/encounters/${encounterId}/complete`).set(bearer(provider.token)).send()).status).toBe(200);
    const visitDay = (await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } })).encounter_date;
    expect(await lastVisit()).toEqual(visitDay);

    // A later visit exists (its date is the patient's last visit now); this earlier one is reopened and completed again.
    const later = new Date(visitDay.getTime() + 5 * 86_400_000);
    await prisma.patient.update({ where: { id: patientId }, data: { last_visit_date: later } });
    const reopened = await request(app).post(`/api/v1/encounters/${encounterId}/reopen`).set(bearer(token)).send({ reason: 'Added a note afterwards' });
    expect(reopened.status).toBe(200);
    expect((await request(app).post(`/api/v1/encounters/${encounterId}/complete`).set(bearer(provider.token)).send()).status).toBe(200);
    expect(await lastVisit()).toEqual(later);
  });
});
