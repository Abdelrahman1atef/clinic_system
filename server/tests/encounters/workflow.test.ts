import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { msg } from '../setup/i18n';

/** Spec §9 rules 2, 4, 8, 9 + §21 edge cases (US1 completion, US3 walk-ins/reassignment/cancel/reopen). */
describe('encounters: workflow', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  const day = nextDate(2, 5);

  const book = async (start_time: string) => {
    const res = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: day, start_time });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; status: string };
  };

  const checkedIn = async (start_time: string) => {
    const appt = await book(start_time);
    await request(app).put(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true, confirm_second_arrival: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today; 067 (rule 33): one patient, so each later arrival is confirmed
    return appt;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { slot: 30 });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
  });
  afterAll(disconnectDb);

  it('updates notes and follow-up while open, refuses once completed', async () => {
    const appt = await checkedIn('09:00');
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id, chief_complaint: 'Cavity' });
    const id = created.body.data.id;

    const updated = await request(app).put(`/api/v1/encounters/${id}`).set(bearer(provider.token)).send({ clinical_notes: 'Filled cavity #14', follow_up_needed: false });
    expect(updated.status).toBe(200);
    expect(updated.body.data.clinical_notes).toBe('Filled cavity #14');

    const done = await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('completed');
    expect(done.body.data.end_time).toBeTruthy();

    const blocked = await request(app).put(`/api/v1/encounters/${id}`).set(bearer(provider.token)).send({ clinical_notes: 'too late' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(msg('errors.encounter_not_editable'));
  });

  it('completing sets the appointment completed and the patient last_visit_date; refuses when empty', async () => {
    const appt = await checkedIn('09:30');
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    const id = created.body.data.id;

    const empty = await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();
    expect(empty.status).toBe(400);
    // #538: the refusal names the field so the client can ask for the reason and retry with it.
    expect(empty.body.error).toEqual([{ field: 'reason', message: msg('errors.encounter_empty') }]);

    await request(app).put(`/api/v1/encounters/${id}`).set(bearer(provider.token)).send({ chief_complaint: 'Checkup' });
    const done = await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();
    expect(done.status).toBe(200);

    const apptReloaded = await request(app).get(`/api/v1/appointments/${appt.id}`).set(bearer(token));
    expect(apptReloaded.body.data.status).toBe('completed');

    const patient = await prisma.patient.findUnique({ where: { id: patientId } });
    expect(patient?.last_visit_date).toBeTruthy();

    const twice = await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();
    expect(twice.status).toBe(409);
  });

  it('warns instead of failing when the linked appointment was cancelled meanwhile', async () => {
    const appt = await checkedIn('10:00');
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id, chief_complaint: 'Cleaning' });
    const id = created.body.data.id;

    // Force the appointment into a state the completion path cannot move on from (simulated no-show).
    await prisma.appointment.update({ where: { id: appt.id }, data: { status: 'no_show' } });

    const done = await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();
    expect(done.status).toBe(200);
    expect(done.body.data.warnings).toEqual(['appointment_not_updated']);
  });

  it('cancels an open encounter with a reason, sending the appointment back to checked_in (MVP v1.16 §8 rule 15)', async () => {
    const appt = await checkedIn('10:30');
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    const id = created.body.data.id;
    await request(app).post(`/api/v1/appointments/${appt.id}/start`).set(bearer(token));

    const noReason = await request(app).post(`/api/v1/encounters/${id}/cancel`).set(bearer(provider.token)).send({});
    expect(noReason.status).toBe(400);

    const cancelled = await request(app).post(`/api/v1/encounters/${id}/cancel`).set(bearer(provider.token)).send({ reason: 'Patient left' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('cancelled');

    const apptAfter = await request(app).get(`/api/v1/appointments/${appt.id}`).set(bearer(token));
    expect(apptAfter.body.data.status).toBe('checked_in');

    // A fresh encounter can be opened from the checked-in appointment.
    const again = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    expect(again.status).toBe(201);
  });

  // 059 (MVP v1.55-next, §9 rules 9 / 25): a doctor reopens their OWN finished visit, at any time; this replaces the old
  // "a doctor with own scope gets 403" assertion of 013.
  it('reopen: Owner/Admin any visit, a doctor their own (always), another doctor 404, an assistant 403, a cancelled visit 409', async () => {
    const walkIn = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Consult' });
    const id = walkIn.body.data.id;

    const tooEarly = await request(app).post(`/api/v1/encounters/${id}/reopen`).set(bearer(token)).send({ reason: 'Reopened for the test' });
    expect(tooEarly.status).toBe(409);

    await request(app).put(`/api/v1/encounters/${id}`).set(bearer(provider.token)).send({ clinical_notes: 'done' });
    await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();

    const otherDoctor = await seedProvider(app, ctx, { schedule: false, email: 'reopen-other-doc@test.clinic' });
    const foreign = await request(app).post(`/api/v1/encounters/${id}/reopen`).set(bearer(otherDoctor.token)).send({ reason: 'Reopened for the test' });
    expect(foreign.status).toBe(404);

    const assistant = await createUserWithRoles(app, ctx, ['assistant'], 'reopen-assistant@test.clinic');
    const denied = await request(app).post(`/api/v1/encounters/${id}/reopen`).set(bearer(assistant.token)).send({ reason: 'Reopened for the test' });
    expect(denied.status).toBe(403);

    const own = await request(app).post(`/api/v1/encounters/${id}/reopen`).set(bearer(provider.token)).send({ reason: 'Reopened for the test' });
    expect(own.status).toBe(200);
    expect(own.body.data.status).toBe('in_progress');
    expect(own.body.data.end_time).toBeNull();
    expect(own.body.data.reopened_by).toBe(provider.id);

    await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();
    const byOwner = await request(app).post(`/api/v1/encounters/${id}/reopen`).set(bearer(token)).send({ reason: 'Reopened for the test' });
    expect(byOwner.status).toBe(200);
    expect(byOwner.body.data.reopened_by).toBe(ctx.userId);

    const second = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    await request(app).post(`/api/v1/encounters/${second.body.data.id}/cancel`).set(bearer(provider.token)).send({ reason: 'Patient left' });
    const cancelled = await request(app).post(`/api/v1/encounters/${second.body.data.id}/reopen`).set(bearer(provider.token)).send({ reason: 'Reopened for the test' });
    expect(cancelled.status).toBe(409);
  });

  it('reassigns the provider to another provider only, refusing a non-provider target', async () => {
    const walkIn = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    const id = walkIn.body.data.id;
    const otherProvider = await seedProvider(app, ctx, { schedule: false, email: 'reassign-doc@test.clinic' });
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist'], 'reassign-recept@test.clinic');

    const toNonProvider = await request(app).put(`/api/v1/encounters/${id}`).set(bearer(provider.token)).send({ provider_id: receptionist.userId });
    expect(toNonProvider.status).toBe(400);
    expect((toNonProvider.body.error as { field: string }[])[0].field).toBe('provider_id');

    const reassigned = await request(app).put(`/api/v1/encounters/${id}`).set(bearer(provider.token)).send({ provider_id: otherProvider.id });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.data.provider.id).toBe(otherProvider.id);
  });

  it('allows a second encounter for the same patient on the same day (walk-in twice)', async () => {
    const first = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Morning visit' });
    expect(first.status).toBe(201);
    const second = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Afternoon visit' });
    expect(second.status).toBe(201);
    expect(second.body.data.id).not.toBe(first.body.data.id);
  });

  it('assigns ten distinct sequential encounter numbers under concurrent creation', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Concurrent' }))
    );
    const numbers = new Set(results.map((r) => r.body.data.encounter_number));
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(numbers.size).toBe(10);
  });

  it('renders Arabic error bodies when Accept-Language: ar is sent', async () => {
    const appt = await checkedIn('11:00');
    const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).set('Accept-Language', 'ar').send({ appointment_id: appt.id, patient_id: patientId, });
    // A conflicting scenario to force an Arabic error body: reuse the same appointment twice.
    const dup = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).set('Accept-Language', 'ar').send({ appointment_id: appt.id });
    expect(res.status).toBe(201);
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe(msg('errors.encounter_exists', 'ar'));
  });
});
