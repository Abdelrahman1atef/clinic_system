import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';

/** 026 US5 (T049, D21, FR-048a): `details_incomplete` in the profile, list, search and the appointment's patient. */
describe('patient details_incomplete (FR-048a)', () => {
  let ctx: SeededContext;
  let token: string;
  let incompleteId: string;
  let completeId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const incomplete = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-INC-1', first_name: 'No', last_name: 'Dob', phone: '+966500040001' },
    });
    incompleteId = incomplete.id;
    const complete = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-INC-2', first_name: 'Has', last_name: 'Both', phone: '+966500040002',
        gender: 'female', date_of_birth: new Date('1990-01-01'),
      },
    });
    completeId = complete.id;
  });
  afterAll(disconnectDb);

  it('marks the profile incomplete without a date of birth or gender', async () => {
    const res = await request(app).get(`/api/v1/patients/${incompleteId}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.details_incomplete).toBe(true);

    const completeRes = await request(app).get(`/api/v1/patients/${completeId}`).set(bearer(token));
    expect(completeRes.body.data.details_incomplete).toBe(false);
  });

  it('marks the list row incomplete', async () => {
    const res = await request(app).get('/api/v1/patients').set(bearer(token)).query({ branch_id: ctx.branchId });
    expect(res.status).toBe(200);
    const row = res.body.data.find((p: { id: string }) => p.id === incompleteId);
    expect(row.details_incomplete).toBe(true);
  });

  it('marks the search result incomplete', async () => {
    const res = await request(app).get('/api/v1/patients/search').set(bearer(token)).query({ q: 'Dob' });
    expect(res.status).toBe(200);
    expect(res.body.data[0].details_incomplete).toBe(true);
  });

  it('marks the appointment patient incomplete', async () => {
    const appt = await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: incompleteId, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'APT-INC-1',
        date: new Date('2030-01-01'), start_time: '09:00', end_time: '09:30', duration: 30,
      },
    });
    const res = await request(app).get(`/api/v1/appointments/${appt.id}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.patient.details_incomplete).toBe(true);
  });

  it('PUT /patients/:id without date of birth or gender still succeeds for an incomplete patient', async () => {
    const res = await putFresh(app, `/api/v1/patients/${incompleteId}`, token, { city: 'Riyadh' });
    expect(res.status).toBe(200);
    expect(res.body.data.details_incomplete).toBe(true);
    expect(res.body.data.city).toBe('Riyadh');
  });

  it('the mark disappears once both fields are filled', async () => {
    const res = await putFresh(app, `/api/v1/patients/${incompleteId}`, token, { date_of_birth: '1995-06-01', gender: 'male' });
    expect(res.status).toBe(200);
    expect(res.body.data.details_incomplete).toBe(false);
  });

  it('POST /patients still requires both date of birth and gender', async () => {
    const res = await request(app).post('/api/v1/patients').set(bearer(token)).send({ branch_id: ctx.branchId, first_name: 'Needs', last_name: 'Both', phone: '+966500040003' });
    expect(res.status).toBe(400);
    const fields = (res.body.error as { field: string }[]).map((e) => e.field);
    expect(fields).toContain('date_of_birth');
    expect(fields).toContain('gender');
  });
});
