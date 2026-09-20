import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg, msgWith, field } from '../setup/i18n';

describe('patient module (FR-006, FR-007, FR-011, FR-025)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('registers a patient with a generated patient number and spec enum literals', async () => {
    const res = await request(app)
      .post('/api/v1/patients')
      .set(bearer(token))
      .send({
        branch_id: ctx.branchId,
        first_name: 'Sara',
        last_name: 'Ali',
        phone: '+966512345678',
        gender: 'female',
        blood_type: 'O-',
        referral_source: 'social_media',
        date_of_birth: '1990-05-01',
        allergies: ['penicillin'],
      });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe(msg('messages.patient_created'));
    expect(res.body.data.patient_number).toBe('P-00001');
    expect(res.body.data.gender).toBe('female');
    expect(res.body.data.blood_type).toBe('O-');
    expect(res.body.data.status).toBe('active');
    patientId = res.body.data.id;
  });

  it('reports a missing phone in Arabic when requested', async () => {
    const res = await request(app)
      .post('/api/v1/patients')
      .set(bearer(token))
      .set('Accept-Language', 'ar')
      .send({ branch_id: ctx.branchId, first_name: 'X', last_name: 'Y' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.validation_error', 'ar'));
    expect(res.body.error).toEqual([{ field: 'phone', message: msgWith('validation.required', { field: field('phone', 'ar') }, 'ar') }]);
  });

  it('rejects enum values outside the spec set and a future birth date — all fields reported', async () => {
    const res = await request(app)
      .post('/api/v1/patients')
      .set(bearer(token))
      .send({
        branch_id: ctx.branchId,
        first_name: 'X',
        last_name: 'Y',
        phone: '+966512345679',
        gender: 'Male',
        blood_type: 'A',
        referral_source: 'tv',
        date_of_birth: '2999-01-01',
      });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field).sort()).toEqual(['blood_type', 'date_of_birth', 'gender', 'referral_source']);
  });

  it('lists, searches, reads and updates the patient', async () => {
    const list = await request(app).get('/api/v1/patients?take=10').set(bearer(token));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const badPage = await request(app).get('/api/v1/patients?take=500').set(bearer(token));
    expect(badPage.status).toBe(400);

    const search = await request(app).get('/api/v1/patients/search?q=sara').set(bearer(token));
    expect(search.status).toBe(200);
    expect(search.body.data[0].id).toBe(patientId);

    const emptySearch = await request(app).get('/api/v1/patients/search').set(bearer(token));
    expect(emptySearch.status).toBe(400);
    expect((emptySearch.body.error as { field: string }[]).map((e) => e.field)).toEqual(['q']);

    const one = await request(app).get(`/api/v1/patients/${patientId}`).set(bearer(token));
    expect(one.status).toBe(200);
    expect(one.body.data.blood_type).toBe('O-');
    expect(Array.isArray(one.body.data.appointments)).toBe(true);

    const updated = await request(app).put(`/api/v1/patients/${patientId}`).set(bearer(token)).send({ city: 'Riyadh', blood_type: 'AB+' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.city).toBe('Riyadh');
    expect(updated.body.data.blood_type).toBe('AB+');
  });

  it('soft-deletes the patient', async () => {
    const res = await request(app).delete(`/api/v1/patients/${patientId}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('inactive');
    const list = await request(app).get('/api/v1/patients').set(bearer(token));
    expect(list.body.data).toHaveLength(0);
  });

  it('returns 404 for an unknown patient and for an unknown route', async () => {
    const missing = await request(app).get('/api/v1/patients/00000000-0000-4000-8000-000000000000').set(bearer(token));
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe(msg('errors.patient_not_found'));

    const route = await request(app).get('/api/v1/nope').set(bearer(token));
    expect(route.status).toBe(404);
    expect(route.body).toEqual({ status: 'error', message: msg('errors.route_not_found') });
  });

  it('serves the health check through the envelope', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data.status).toBe('ok');
    expect(typeof res.body.data.timestamp).toBe('string');
  });
});
