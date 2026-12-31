import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_EMAIL, ADMIN_PASSWORD, bearer, sameSite, sessionCookieOf } from '../setup/auth';
import { msg, msgWith, field } from '../setup/i18n';

describe('auth module — envelope, credentials and token handling (FR-006..FR-008)', () => {
  beforeAll(async () => {
    await resetDb();
    await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('logs in and returns the success envelope with a token and no password hash', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.message).toBe(msg('messages.login_success'));
    expect(typeof res.body.data.token).toBe('string');
    expect(res.body.data.user.email).toBe(ADMIN_EMAIL);
    expect(res.body.data.user.password_hash).toBeUndefined();
  });

  it('rejects wrong credentials with 401 and a localised message', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: 'Wrong1234' });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.invalid_credentials') });
  });

  // 079 (#153): the Owner typed an address with no account and the clinic answered 500 with a reference, which reads as a broken product. This is the
  // path that has to be identical to a wrong password: the same status and the same message, or the shape of the failure tells an attacker which
  // addresses exist. It runs here because this suite has a database and answers in a minute.
  it('answers an address with no account exactly as it answers a wrong password', async () => {
    const unknown = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: `nobody-${Date.now()}@example.invalid`, password: 'Wrong1234' });
    expect(unknown.status).toBe(401);
    expect(unknown.body).toMatchObject({ status: 'error', message: msg('errors.invalid_credentials') });
    const wrong = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: 'Wrong1234' });
    expect({ status: unknown.status, message: unknown.body.message }).toEqual({ status: wrong.status, message: wrong.body.message });
  });

  it('rejects an inactive account with 403', async () => {
    await prisma.user.updateMany({ where: { email: ADMIN_EMAIL }, data: { status: 'inactive' } });
    const res = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.account_inactive'));
    await prisma.user.updateMany({ where: { email: ADMIN_EMAIL }, data: { status: 'active' } });
  });

  it('reports every missing field in the validation envelope (English)', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Accept-Language', 'en').send({});
    expect(res.status).toBe(400);
    expect(res.body.status).toBe('error');
    expect(res.body.message).toBe(msg('errors.validation_error'));
    const fields = (res.body.error as { field: string; message: string }[]).map((e) => e.field).sort();
    // 064: the sign-in form names the identifier now (a name, or an address for a person who has none).
    expect(fields).toEqual(['identifier', 'password']);
    const password = (res.body.error as { field: string; message: string }[]).find((e) => e.field === 'password')!;
    expect(password.message).toBe(msgWith('validation.required', { field: field('password') }));
  });

  it('localises validation and error messages to Arabic when requested', async () => {
    // 064: the identifier is the sign-in name — one character is below the shortest a name can be.
    const bad = await request(app).post('/api/v1/auth/login').set('Accept-Language', 'ar').send({ identifier: 'x', password: '' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe(msg('errors.validation_error', 'ar'));
    const identifier = (bad.body.error as { field: string; message: string }[]).find((e) => e.field === 'identifier')!;
    expect(identifier.message).toBe(msgWith('validation.invalid_value', { field: field('identifier', 'ar') }, 'ar'));

    const unauth = await request(app).get('/api/v1/patients').set('Accept-Language', 'ar');
    expect(unauth.status).toBe(401);
    expect(unauth.body.message).toBe(msg('errors.unauthorized', 'ar'));
  });

  it('returns the 401 envelope for missing, malformed, bad-signature and expired tokens', async () => {
    const cases = [
      request(app).get('/api/v1/patients'),
      request(app).get('/api/v1/patients').set('Authorization', 'Basic abc'),
      request(app).get('/api/v1/patients').set('Authorization', 'Bearer not.a.jwt'),
      request(app).get('/api/v1/patients').set(bearer(jwt.sign({ id: 'x' }, 'wrong-secret'))),
      request(app).get('/api/v1/patients').set(bearer(jwt.sign({ id: 'x' }, process.env.JWT_SECRET!, { expiresIn: -10 }))),
    ];
    for (const req of cases) {
      const res = await req;
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ status: 'error', message: msg('errors.unauthorized') });
    }
  });

  it('validates the public auth endpoints and keeps refresh/logout behind the cross-site check (026 R1/R2)', async () => {
    const forgot = await request(app).post('/api/v1/auth/forgot-password').send({});
    expect(forgot.status).toBe(400);
    expect(forgot.body.status).toBe('error');

    // No cookie, no cross-site headers: refused by the cross-site check before any body validation runs.
    const anonRefresh = await request(app).post('/api/v1/auth/refresh').send({});
    expect(anonRefresh.status).toBe(403);
    const anonLogout = await request(app).post('/api/v1/auth/logout').send({});
    expect(anonLogout.status).toBe(403);

    const loginRes = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const cookie = sessionCookieOf(loginRes);
    const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(sameSite());
    expect(refresh.status).toBe(200);
    const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', sessionCookieOf(refresh)).set(sameSite()).send({});
    expect(logout.status).toBe(200);

    const reset = await request(app).post('/api/v1/auth/reset-password').send({ token: 't', newPassword: 'short' });
    expect(reset.status).toBe(400);
    expect((reset.body.error as { field: string }[]).map((e) => e.field)).toEqual(['newPassword']);
  });
});
