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
      .send({ branch_id: ctx.branchId, first_name: 'X', last_name: 'Y', date_of_birth: '1990-01-01', gender: 'male' });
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

  // 013 B008-2 / B001-2: the edit screen can send empty or null values — they must be refused on the field.
  it('hardens patient updates: required fields, null phone, clearing optional fields, minors (013 B008-2)', async () => {
    const put = (body: Record<string, unknown>, id = patientId) => request(app).put(`/api/v1/patients/${id}`).set(bearer(token)).send(body);

    const emptyName = await put({ first_name: '' });
    expect(emptyName.status).toBe(400);
    expect(emptyName.body.error).toEqual([{ field: 'first_name', message: msgWith('validation.required', { field: field('first_name') }) }]);

    const nullPhone = await put({ phone: null });
    expect(nullPhone.status).toBe(400);
    expect((nullPhone.body.error as { field: string }[]).map((e) => e.field)).toEqual(['phone']);

    expect((await put({ email: 'sara@example.com', allergies: ['penicillin', 'latex'] })).status).toBe(200);
    const cleared = await put({ email: null, allergies: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.email).toBeNull();
    expect(cleared.body.data.allergies).toEqual([]);
    expect(cleared.body.data).not.toHaveProperty('phone_normalized');
    // 021 hub_cycle: the secondary and WhatsApp canonical forms are matching-only too.
    expect(cleared.body.data).not.toHaveProperty('phone_secondary_normalized');
    expect(cleared.body.data).not.toHaveProperty('whatsapp_normalized');

    const spaced = await put({ phone: '+966 51 234 5679' });
    expect(spaced.status).toBe(200);
    expect(spaced.body.data.phone).toBe('+966 51 234 5679');
    const found = await request(app).get('/api/v1/patients/search?q=0512345679').set(bearer(token));
    expect(found.body.data.map((p: { id: string }) => p.id)).toContain(patientId);

    const minor = await request(app).post('/api/v1/patients').set(bearer(token)).send({
      branch_id: ctx.branchId, first_name: 'Kid', last_name: 'Young', phone: '+966500000900', date_of_birth: '2020-01-01', gender: 'male',
      emergency_contact_name: 'Parent', emergency_contact_phone: '+966500000901',
    });
    expect(minor.status).toBe(201);
    const noContact = await put({ emergency_contact_name: null }, minor.body.data.id);
    expect(noContact.status).toBe(400);
    expect((noContact.body.error as { field: string }[]).map((e) => e.field)).toEqual(['emergency_contact_name']);
  });

  it('requires a gender to register a patient, and never lets an update blank it (MVP v1.14)', async () => {
    const base = { branch_id: ctx.branchId, first_name: 'No', last_name: 'Gender', phone: '+966500000910', date_of_birth: '1990-01-01' };
    const missing = await request(app).post('/api/v1/patients').set(bearer(token)).send(base);
    expect(missing.status).toBe(400);
    expect((missing.body.error as { field: string }[]).map((e) => e.field)).toEqual(['gender']);
    const created = await request(app).post('/api/v1/patients').set(bearer(token)).send({ ...base, gender: 'female' });
    expect(created.status).toBe(201);
    const blank = await request(app).put(`/api/v1/patients/${created.body.data.id}`).set(bearer(token)).send({ gender: null });
    expect(blank.status).toBe(400);
    const untouched = await request(app).put(`/api/v1/patients/${created.body.data.id}`).set(bearer(token)).send({ city: 'Riyadh' });
    expect(untouched.status).toBe(200);
  });

  it('soft-deletes the patient', async () => {
    const res = await request(app).delete(`/api/v1/patients/${patientId}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('inactive');
    const list = await request(app).get('/api/v1/patients').set(bearer(token));
    expect(list.body.data.map((p: { id: string }) => p.id)).not.toContain(patientId);
  });

  it('returns 404 for an unknown patient and for an unknown route', async () => {
    const missing = await request(app).get('/api/v1/patients/00000000-0000-4000-8000-000000000000').set(bearer(token));
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe(msg('errors.patient_not_found'));

    const route = await request(app).get('/api/v1/nope').set(bearer(token));
    expect(route.status).toBe(404);
    expect(route.body).toMatchObject({ status: 'error', message: msg('errors.route_not_found') });
  });

  it('serves the health check through the envelope', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data.status).toBe('ok');
    expect(typeof res.body.data.timestamp).toBe('string');
  });

  it('requires the date of birth to register a patient, and never lets an update blank it', async () => {
    const missing = await request(app).post('/api/v1/patients').set(bearer(token)).send({ branch_id: ctx.branchId, first_name: 'No', last_name: 'Dob', phone: '+966500000920' });
    expect(missing.status).toBe(400);
    expect((missing.body.error as { field: string }[]).map((e) => e.field)).toContain('date_of_birth');
    const created = await request(app).post('/api/v1/patients').set(bearer(token)).send({ branch_id: ctx.branchId, first_name: 'Has', last_name: 'Dob', phone: '+966500000921', date_of_birth: '1990-01-01', gender: 'male' });
    expect(created.status).toBe(201);
    const blank = await request(app).put(`/api/v1/patients/${created.body.data.id}`).set(bearer(token)).send({ date_of_birth: null });
    expect(blank.status).toBe(400);
    const untouched = await request(app).put(`/api/v1/patients/${created.body.data.id}`).set(bearer(token)).send({ city: 'Riyadh' });
    expect(untouched.status).toBe(200);
  });

  it('keeps an optional second name, in both languages', async () => {
    const created = await request(app).post('/api/v1/patients').set(bearer(token)).send({
      branch_id: ctx.branchId, first_name: 'Omar', middle_name: 'Khaled', last_name: 'Nasser', middle_name_ar: 'خالد', phone: '+966500000930', date_of_birth: '1985-03-04', gender: 'male',
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ middle_name: 'Khaled', middle_name_ar: 'خالد' });
    const updated = await request(app).put(`/api/v1/patients/${created.body.data.id}`).set(bearer(token)).send({ middle_name: 'Khalid' });
    expect(updated.body.data.middle_name).toBe('Khalid');
  });

  // 044 (found by the e2e reception journey): the front desk types a full name — "first last", in either order or with the
  // Arabic name — into the walk-in, booking and waitlist pickers; every word must be found in one of the name fields.
  it('finds a patient by a full name in the quick and the full search', async () => {
    const created = await request(app).post('/api/v1/patients').set(bearer(token)).send({
      branch_id: ctx.branchId, first_name: 'Lina', last_name: 'Saleh', first_name_ar: 'لينا', last_name_ar: 'صالح', phone: '+966500000931', date_of_birth: '1992-05-04', gender: 'female',
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    const quick = async (q: string) => (await request(app).get('/api/v1/patients/search').query({ q }).set(bearer(token))).body.data.map((p: { id: string }) => p.id);
    expect(await quick('Lina Saleh')).toContain(id);
    expect(await quick('saleh  lina')).toContain(id);
    expect(await quick('لينا صالح')).toContain(id);
    expect(await quick('Lina Nasser')).not.toContain(id);
    const full = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ q: 'Lina Saleh' });
    expect(full.status).toBe(200);
    expect((full.body.data.items ?? full.body.data).map((p: { id: string }) => p.id)).toContain(id);
  });
});
