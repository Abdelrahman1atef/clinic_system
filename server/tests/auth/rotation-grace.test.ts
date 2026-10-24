import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, sameSite, sessionCookieOf, loginWithCookie } from '../setup/auth';
import { msg } from '../setup/i18n';
import * as authRepository from '../../src/modules/auth/auth.repository';

const refreshWith = (cookie: string) => request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(sameSite());

/**
 * 026 (R3, R4, FR-004): two tabs refreshing at once never sign the user out (the grace window); a replay well
 * after rotation is treated as theft and revokes every session.
 */
describe('refresh rotation: grace window and reuse detection (R3, R4)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('answers a second refresh of the same (just-rotated) cookie within the grace window without a new Set-Cookie', async () => {
    const { cookie } = await loginWithCookie(app);
    const winner = await refreshWith(cookie);
    expect(winner.status).toBe(200);
    expect(winner.headers['set-cookie']).toBeDefined();

    // Another tab, within the grace window, presents the same old cookie the winner just rotated away.
    const loser = await refreshWith(cookie);
    expect(loser.status).toBe(200);
    expect(loser.body.message).toBe(msg('messages.token_refreshed'));
    expect(typeof loser.body.data.token).toBe('string');
    // No new cookie — the browser already holds the winning tab's.
    expect(loser.headers['set-cookie']).toBeUndefined();
  });

  it('answers two refreshes of the same cookie sent at the same moment — neither signs the user out (final walk 2026-10-23)', async () => {
    const { cookie } = await loginWithCookie(app);
    const answers = await Promise.all([refreshWith(cookie), refreshWith(cookie), refreshWith(cookie)]);
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200]);
    // Exactly one rotated the cookie; the others answered from the grace record.
    expect(answers.filter((res) => res.headers['set-cookie']).length).toBe(1);
  });

  it('treats a replay after the grace window as theft: revokes every session and refuses with session_reused', async () => {
    const { cookie } = await loginWithCookie(app);
    await refreshWith(cookie); // rotates; `cookie` is now spent and (briefly) in grace

    // Wait past the 20 s grace window.
    await new Promise((resolve) => setTimeout(resolve, 21_000));

    const replay = await refreshWith(cookie);
    expect(replay.status).toBe(401);
    expect(replay.body.message).toBe(msg('errors.session_reused'));
    expect(replay.headers['set-cookie']?.[0] ?? replay.headers['set-cookie']).toMatch(/Max-Age=0/);

    // Every session of the user is gone.
    expect(await authRepository.countRefreshTokens(ctx.userId)).toBe(0);
  }, 30_000);
});
