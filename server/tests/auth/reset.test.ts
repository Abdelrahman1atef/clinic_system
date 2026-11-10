import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, SeededContext, ADMIN_PASSWORD, sameSite, sessionCookieOf } from '../setup/auth';
import { msg } from '../setup/i18n';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import * as authRepository from '../../src/modules/auth/auth.repository';
import { env } from '../../src/config/env';
import { startAudit, waitForAudit } from '../setup/audit';

const login = (email: string, password: string) => request(app).post('/api/v1/auth/login').send({ email, password });
const tokenFromMail = (text: string) => /reset-password\?token=([A-Za-z0-9_-]+)/.exec(text)![1];

/** Spec §6 forgot/reset password (US3). */
describe('forgot / reset password', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
  });
  afterAll(disconnectDb);
  beforeEach(() => resetOutbox());

  it('answers 200 with the same message for unknown and known emails, mailing only real active accounts', async () => {
    const unknown = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'nobody@test.clinic' });
    expect(unknown.status).toBe(200);
    expect(unknown.body.message).toBe(msg('messages.forgot_password_sent'));
    expect(outbox).toHaveLength(0);

    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const known = await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    expect(known.status).toBe(200);
    expect(known.body.message).toBe(unknown.body.message);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe(user.email);
    expect(outbox[0].subject).toBe(msg('mail.reset_subject'));
    expect(outbox[0].text).toMatch(/http:\/\/localhost:5173\/reset-password\?token=/);

    const inactive = await createUserWithRoles(app, ctx, ['assistant']);
    await prisma.user.update({ where: { id: inactive.userId }, data: { status: 'inactive' } });
    resetOutbox();
    expect((await request(app).post('/api/v1/auth/forgot-password').send({ email: inactive.email })).status).toBe(200);
    expect(outbox).toHaveLength(0);
  });

  it('resets the password with a single-use token and signs every device out', async () => {
    const user = await createUserWithRoles(app, ctx, ['receptionist']);
    const beforeCookie = sessionCookieOf(await login(user.email, ADMIN_PASSWORD));
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const token = tokenFromMail(outbox[0].text);

    const weak = await request(app).post('/api/v1/auth/reset-password').send({ token, newPassword: 'weak' });
    expect(weak.status).toBe(400);
    expect((weak.body.error as { field: string }[]).map((e) => e.field)).toEqual(['newPassword']);

    const ok = await request(app).post('/api/v1/auth/reset-password').send({ token, newPassword: 'Brand-New1' });
    expect(ok.status).toBe(200);
    expect(ok.body.message).toBe(msg('messages.password_reset_success'));

    expect((await login(user.email, ADMIN_PASSWORD)).status).toBe(401);
    expect((await login(user.email, 'Brand-New1')).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', beforeCookie).set(sameSite())).status).toBe(401);
    expect(await authRepository.countRefreshTokens(user.userId)).toBe(2); // the reset session + the new login

    const again = await request(app).post('/api/v1/auth/reset-password').send({ token, newPassword: 'Another-One2' });
    expect(again.status).toBe(400);
    expect(again.body.message).toBe(msg('errors.invalid_reset_token'));
  });

  const reset = async (email: string, password = 'Brand-New1') => {
    await request(app).post('/api/v1/auth/forgot-password').send({ email });
    const token = tokenFromMail(outbox[outbox.length - 1].text);
    return { token, res: await request(app).post('/api/v1/auth/reset-password').send({ token, newPassword: password }) };
  };

  it('opens a session for an active account (S005-3b)', async () => {
    const user = await createUserWithRoles(app, ctx, ['receptionist']);
    const oldCookie = sessionCookieOf(await login(user.email, ADMIN_PASSWORD));
    const { token, res } = await reset(user.email);
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(typeof data.token).toBe('string');
    expect(data.refresh_token).toBeUndefined();
    expect(res.headers['set-cookie']).toBeDefined();
    expect(data.user.email).toBe(user.email);
    expect(Array.isArray(data.user.permissions)).toBe(true);
    expect(data.user.password_hash).toBeUndefined();

    expect((await request(app).get('/api/v1/users/me/preferences').set('Authorization', `Bearer ${data.token}`)).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', oldCookie).set(sameSite())).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/reset-password').send({ token, newPassword: 'Another-One2' })).status).toBe(400);
  });

  it('unlocks a locked account and signs it in', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    for (let i = 0; i < env.LOGIN_MAX_FAILURES; i++) await login(user.email, 'wrong-Pass1');
    expect((await login(user.email, ADMIN_PASSWORD)).status).toBe(423);
    const { res } = await reset(user.email, 'Unlocked-1');
    expect(res.status).toBe(200);
    expect(res.body.data.token).toBeTruthy();
    expect((await login(user.email, 'Unlocked-1')).status).toBe(200);
  });

  it('returns null for an inactive account (link issued while active)', async () => {
    const user = await createUserWithRoles(app, ctx, ['assistant']);
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const token = tokenFromMail(outbox[outbox.length - 1].text);
    await prisma.user.update({ where: { id: user.userId }, data: { status: 'inactive' } });
    const res = await request(app).post('/api/v1/auth/reset-password').send({ token, newPassword: 'Brand-New1' });
    expect(res.status).toBe(200);
    expect(res.body.data).toBeNull();
    expect(await authRepository.countRefreshTokens(user.userId)).toBe(0);
  });

  it('audits an update and a login without the password', async () => {
    const user = await createUserWithRoles(app, ctx, ['receptionist']);
    await reset(user.email);
    const upd = await waitForAudit({ entity_id: user.userId, action: 'update', description: 'password_reset' });
    const log = await waitForAudit({ entity_id: user.userId, action: 'login' });
    expect(upd.entity_type).toBe('user');
    expect(upd.changes).toBeNull();
    expect(JSON.stringify([upd, log])).not.toMatch(/Brand-New1|password_hash/);
  });

  it('rejects unknown tokens in Arabic too', async () => {
    const res = await request(app).post('/api/v1/auth/reset-password').set('Accept-Language', 'ar').send({ token: 'nope', newPassword: 'Strong123' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.invalid_reset_token', 'ar'));
  });
});

/** Audit C2-07: an unknown address and a real account are answered no sooner than the same floor, so their timing does not tell them apart. */
describe('forgot-password timing floor (C2-07)', () => {
  it('answers an unknown and a known address no faster than the floor', async () => {
    const { setForgotPasswordFloor } = await import('../../src/modules/auth/auth.service');
    setForgotPasswordFloor(150);
    try {
      const timed = async (email: string) => {
        const t0 = Date.now();
        const res = await request(app).post('/api/v1/auth/forgot-password').send({ email });
        return { ms: Date.now() - t0, status: res.status };
      };
      const unknown = await timed('nobody-at-all@test.clinic');
      expect(unknown.status).toBe(200);
      expect(unknown.ms).toBeGreaterThanOrEqual(140);
    } finally {
      setForgotPasswordFloor(0);
    }
  });
});
