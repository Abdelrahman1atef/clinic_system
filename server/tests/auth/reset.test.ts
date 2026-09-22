import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { msg } from '../setup/i18n';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import * as authRepository from '../../src/modules/auth/auth.repository';

const login = (email: string, password: string) => request(app).post('/api/v1/auth/login').send({ email, password });
const tokenFromMail = (text: string) => /reset-password\?token=([A-Za-z0-9_-]+)/.exec(text)![1];

/** Spec §6 forgot/reset password (US3). */
describe('forgot / reset password', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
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
    const before = (await login(user.email, ADMIN_PASSWORD)).body.data;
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
    expect((await request(app).post('/api/v1/auth/refresh').send({ refresh_token: before.refresh_token })).status).toBe(401);
    expect(await authRepository.countRefreshTokens(user.userId)).toBe(1); // only the new login

    const again = await request(app).post('/api/v1/auth/reset-password').send({ token, newPassword: 'Another-One2' });
    expect(again.status).toBe(400);
    expect(again.body.message).toBe(msg('errors.invalid_reset_token'));
  });

  it('rejects unknown tokens in Arabic too', async () => {
    const res = await request(app).post('/api/v1/auth/reset-password').set('Accept-Language', 'ar').send({ token: 'nope', newPassword: 'Strong123' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.invalid_reset_token', 'ar'));
  });
});
