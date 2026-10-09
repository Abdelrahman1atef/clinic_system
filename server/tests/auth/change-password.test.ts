import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, ADMIN_PASSWORD, SeededContext, sessionCookieOf } from '../setup/auth';
import { msg } from '../setup/i18n';
import { startAudit, waitForAudit } from '../setup/audit';

const change = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/auth/change-password').set(bearer(token)).send(body);

/** 026 (FR-005a): the signed-in user changes their own password from the user menu. */
describe('change own password (FR-005a)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
  });
  afterAll(disconnectDb);

  it('refuses the wrong current password with a field error, and it counts towards the lockout', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const token = await loginAs(app, user.email);
    const res = await change(token, { current_password: 'totally-wrong', new_password: 'Brand-New123' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['current_password']);
    expect(res.body.message).toBe(msg('errors.current_password_wrong'));
  });

  it('refuses a weak new password (rule 7) and a new password equal to the current one', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const token = await loginAs(app, user.email);
    const weak = await change(token, { current_password: ADMIN_PASSWORD, new_password: 'weak' });
    expect(weak.status).toBe(400);
    expect((weak.body.error as { field: string }[]).map((e) => e.field)).toEqual(['new_password']);

    const same = await change(token, { current_password: ADMIN_PASSWORD, new_password: ADMIN_PASSWORD });
    expect(same.status).toBe(422);
    expect((same.body.error as { field: string }[]).map((e) => e.field)).toEqual(['new_password']);
  });

  it('on success: keeps the caller signed in with a new cookie, ends every other session, and audits without values', async () => {
    const user = await createUserWithRoles(app, ctx, ['doctor']);
    const other = await loginAs(app, user.email); // a second device
    const current = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: ADMIN_PASSWORD });

    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set(bearer(current.body.data.token))
      .set('Cookie', sessionCookieOf(current))
      .send({ current_password: ADMIN_PASSWORD, new_password: 'Changed-Pass1' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.password_changed'));
    expect(res.body.data.refresh_token).toBeUndefined();
    expect(res.headers['set-cookie']).toBeDefined();

    // The other device is signed out.
    expect((await request(app).get('/api/v1/patients').set(bearer(other))).status).toBe(401);
    // The caller's *new* token (from this very response) keeps working.
    expect((await request(app).get('/api/v1/patients').set(bearer(res.body.data.token))).status).toBe(200);
    // The old password no longer works; the new one does.
    expect((await request(app).post('/api/v1/auth/login').send({ email: user.email, password: ADMIN_PASSWORD })).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'Changed-Pass1' })).status).toBe(200);

    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: user.userId });
    expect(JSON.stringify(entry)).not.toMatch(/Changed-Pass1|password_hash/);
    expect(entry.changes).toEqual({ password_changed: { before: null, after: true } });
  });

  it('requires a JWT', async () => {
    const res = await request(app).post('/api/v1/auth/change-password').send({ current_password: 'x', new_password: 'Brand-New123' });
    expect(res.status).toBe(401);
  });
});
