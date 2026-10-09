import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext, ADMIN_EMAIL } from '../setup/auth';
import { msg, msgWith, field } from '../setup/i18n';

describe('user module (FR-011, FR-006)', () => {
  let ctx: SeededContext;
  let token: string;

  const base = () => ({
    organization_id: ctx.organizationId,
    branch_id: ctx.branchId,
    first_name: 'Dina',
    last_name: 'Ahmed',
    role_ids: [ctx.roles.doctor],
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('rejects a weak password with the password_weak message', async () => {
    const res = await request(app)
      .post('/api/v1/users')
      .set(bearer(token))
      .send({ ...base(), email: 'dina@test.clinic', password: 'alllowercase1' });
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual([{ field: 'password', message: msgWith('validation.password_weak', { field: field('password') }) }]);
  });

  it('creates a user without exposing the password hash', async () => {
    const res = await request(app)
      .post('/api/v1/users')
      .set(bearer(token))
      .send({ ...base(), email: 'dina@test.clinic', password: 'Strong123', is_provider: true, specialty: 'Dentistry' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe(msg('messages.user_created'));
    expect(res.body.data.email).toBe('dina@test.clinic');
    expect(res.body.data.is_provider).toBe(true);
    expect(res.body.data.roles).toEqual([{ id: ctx.roles.doctor, name: 'Doctor', slug: 'doctor' }]);
    expect(res.body.data.password_hash).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('password_hash');
  });

  it('returns 409 for a duplicate email', async () => {
    const res = await request(app)
      .post('/api/v1/users')
      .set(bearer(token))
      .send({ ...base(), email: ADMIN_EMAIL, password: 'Strong123' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.email_taken') });
  });

  it('lists and reads users without password hashes', async () => {
    const list = await request(app).get('/api/v1/users').set(bearer(token));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain('password_hash');
    const one = await request(app).get(`/api/v1/users/${ctx.userId}`).set(bearer(token));
    expect(one.status).toBe(200);
    expect(one.body.data.email).toBe(ADMIN_EMAIL);
  });

  it('updates a user and can rotate the password only when it is strong', async () => {
    const weak = await request(app).put(`/api/v1/users/${ctx.userId}`).set(bearer(token)).send({ password: 'weak' });
    expect(weak.status).toBe(400);
    const ok = await request(app)
      .put(`/api/v1/users/${ctx.userId}`)
      .set(bearer(token))
      .send({ phone: '+966511111111', status: 'active' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.phone).toBe('+966511111111');
  });

  it('soft-deletes a user', async () => {
    const created = await request(app)
      .post('/api/v1/users')
      .set(bearer(token))
      .send({ ...base(), email: 'gone@test.clinic', password: 'Strong123' });
    const res = await request(app).delete(`/api/v1/users/${created.body.data.id}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('inactive');
    expect(res.body.message).toBe(msg('messages.user_deleted'));
  });

  it('returns 404 for an unknown user', async () => {
    const res = await request(app).get('/api/v1/users/00000000-0000-4000-8000-000000000000').set(bearer(token));
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.user_not_found'));
  });
});
