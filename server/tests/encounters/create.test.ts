import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import { nowInZone } from '../../src/shared/time';

/** Spec §9 rule 1 create paths + §21 edge cases (US1, SC-001). */
describe('encounters: create', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  const day = nextDate(1, 5);

  const book = async (overrides: Record<string, unknown> = {}) => {
    const res = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: day, start_time: '09:00', ...overrides });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; status: string; patient_id: string };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { slot: 30 });
    // Owner must be a provider to open encounters through the token above.
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
  });
  afterAll(disconnectDb);

  it('refuses to open a visit from a scheduled appointment (not checked in yet)', async () => {
    const appt = await book({ start_time: '09:30' });
    const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.appointment_not_ready'));
  });

  it('#721: names the desk-payment gate when the patient is waiting to pay, and does not call them unchecked-in', async () => {
    // 039 (§8 rule 22): a check-in waits at the desk while the consultation is due. An arrival on another day is checked in
    // today and pays first, which is how a test gets an awaiting-payment appointment without inventing a slot later today.
    const setPaymentAtDesk = (on: boolean) =>
      prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required: on } });
    await setPaymentAtDesk(true);
    try {
      const appt = await book({ start_time: '11:00' });
      const early = await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true });
      expect(early.status).toBe(200);
      expect(early.body.data.status).toBe('awaiting_payment');

      const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('errors.appointment_awaiting_payment'));
      // The old message would have said "must be checked in or in progress", which is false: the patient is here.
      expect(res.body.message).not.toBe(msg('errors.appointment_not_ready'));
    } finally {
      // A thrown assertion must not leave the clinic asking for payment at the desk for every case after this one.
      await setPaymentAtDesk(false);
    }
  });

  it('opens a visit from a checked-in appointment, moving it to in_progress', async () => {
    const appt = await book({ start_time: '10:00' });
    await request(app).put(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true, confirm_second_arrival: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today; 067 (rule 33): one patient, so each later arrival is confirmed

    const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id, chief_complaint: 'Toothache' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('in_progress');
    expect(res.body.data.encounter_number).toMatch(/^ENC-\d{5}$/);
    expect(res.body.data.patient.id).toBe(patientId);

    const reloaded = await request(app).get(`/api/v1/appointments/${appt.id}`).set(bearer(token));
    expect(reloaded.body.data.status).toBe('in_progress');
  });

  // 021 smoke walk 1: the visit page's patient strip names the patient in Arabic in the Arabic interface.
  it('names the visit\'s patient in both languages', async () => {
    await prisma.patient.update({ where: { id: patientId }, data: { first_name_ar: 'سارة', last_name_ar: 'علي' } });
    const appt = await book({ date: nextDate(1, 12), start_time: '09:00' });
    await request(app).put(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true, confirm_second_arrival: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today; 067 (rule 33): one patient, so each later arrival is confirmed
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    expect(created.status).toBe(201);
    const res = await request(app).get(`/api/v1/encounters/${created.body.data.id}`).set(bearer(provider.token));
    expect(res.status).toBe(200);
    expect(res.body.data.patient).toMatchObject({ id: patientId, first_name_ar: 'سارة', last_name_ar: 'علي' });
  });

  it('carries the patient\'s medical notes as an alert of the visit\'s patient strip (MVP v1.41 §7 rule 7, audit CLN-01)', async () => {
    const noted = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-MN-1', first_name: 'Mona', last_name: 'Notes', phone: '+966500009101', medical_notes: 'On warfarin; pacemaker' },
    });
    const appt = await book({ patient_id: noted.id, date: nextDate(1, 20), start_time: '09:00' });
    await request(app).put(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true, confirm_second_arrival: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today; 067 (rule 33): one patient, so each later arrival is confirmed
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    expect(created.status).toBe(201);
    const res = await request(app).get(`/api/v1/encounters/${created.body.data.id}`).set(bearer(provider.token));
    expect(res.body.data.patient.alerts.medical_notes).toBe('On warfarin; pacemaker');

    await prisma.patient.update({ where: { id: noted.id }, data: { medical_notes: '   ' } });
    const again = await request(app).get(`/api/v1/encounters/${created.body.data.id}`).set(bearer(provider.token));
    expect(again.body.data.patient.alerts.medical_notes).toBeNull();
  });

  it('opens a visit from an already in_progress appointment', async () => {
    const appt = await book({ start_time: '10:30' });
    await request(app).put(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true, confirm_second_arrival: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today; 067 (rule 33): one patient, so each later arrival is confirmed
    await request(app).post(`/api/v1/appointments/${appt.id}/start`).set(bearer(token));

    const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    expect(res.status).toBe(201);
  });

  it('refuses a second active encounter for the same appointment', async () => {
    const appt = await book({ start_time: '11:00' });
    await request(app).put(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true, confirm_second_arrival: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today; 067 (rule 33): one patient, so each later arrival is confirmed
    const first = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    expect(first.status).toBe(201);

    const again = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(msg('errors.encounter_exists'));
    expect(again.body.error.encounter_id).toBe(first.body.data.id);
  });

  it('refuses when the given patient does not match the appointment', async () => {
    const appt = await book({ start_time: '11:30' });
    await request(app).put(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true, confirm_second_arrival: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today; 067 (rule 33): one patient, so each later arrival is confirmed
    const other = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-OTHER-1', first_name: 'Other', last_name: 'P', phone: '+966500002000' } });

    const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.id, patient_id: other.id });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.appointment_patient_mismatch'));
  });

  it('refuses an inactive patient', async () => {
    const inactive = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-INACTIVE-1', first_name: 'In', last_name: 'Active', phone: '+966500003000', status: 'inactive' } });
    const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: inactive.id });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.patient_inactive'));
  });

  it('rejects a non-provider holder of encounters:create with 403 providers_only', async () => {
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist'], 'recept-create@test.clinic');
    // Receptionist has no encounters:create grant at all — expect the RBAC 403, not providers_only,
    // but a doctor without is_provider must see providers_only specifically.
    const nonProviderDoctor = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'no-provider-doc@test.clinic',
        password_hash: (await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } })).password_hash,
        first_name: 'Doc', last_name: 'NoFlag', is_provider: false,
        user_roles: { create: [{ role_id: ctx.roles.doctor }] },
      },
    });
    const npToken = await loginAs(app, nonProviderDoctor.email, ADMIN_PASSWORD);
    const res = await request(app).post('/api/v1/encounters').set(bearer(npToken)).send({ patient_id: patientId });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.providers_only'));

    const reject = await request(app).post('/api/v1/encounters').set(bearer(receptionist.token)).send({ patient_id: patientId });
    expect(reject.status).toBe(403);
  });

  it('404s when a doctor with own-scope tries to open a colleague\'s appointment, but the owner may', async () => {
    const appt = await book({ start_time: '09:00' });
    await request(app).put(`/api/v1/appointments/${appt.id}`).set(bearer(token)).send({ status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.id}/check-in`).set(bearer(token)).send({ early: true, confirm_second_arrival: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today; 067 (rule 33): one patient, so each later arrival is confirmed

    const otherDoctor = await seedProvider(app, ctx, { schedule: false, email: 'other-doc@test.clinic' });
    const foreign = await request(app).post('/api/v1/encounters').set(bearer(otherDoctor.token)).send({ appointment_id: appt.id });
    expect(foreign.status).toBe(404);

    const owner = await request(app).post('/api/v1/encounters').set(bearer(token)).send({ appointment_id: appt.id });
    expect(owner.status).toBe(201);
  });

  it('creates a walk-in encounter for the provider actor with today\'s date and its walk-in appointment (MVP v1.16 §9 rule 1)', async () => {
    const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Walk-in' });
    expect(res.status).toBe(201);
    expect(res.body.data.appointment).toMatchObject({ id: res.body.data.appointment_id, status: 'in_progress' });
    expect(res.body.data.provider.id).toBe(provider.id);
    // 025 (spec I37): the organisation's local day (Asia/Riyadh by default), not the UTC day — the same as its appointment.
    expect(res.body.data.encounter_date.slice(0, 10)).toBe(nowInZone('Asia/Riyadh').date);
    expect(res.body.data.encounter_date.slice(0, 10)).toBe(res.body.data.appointment.date.slice(0, 10));
  });
});
