import { hashToken, REFRESH_KEY, type RefreshSession } from '../../src/modules/auth/auth.constants';
import { postgresSessionStore } from '../../src/modules/auth/session-store.pg';
import { prisma, resetDb, disconnectDb } from '../setup/db';

/**
 * 079: the local profile's session store, measured through its own interface against a real database. Each case names the value it expects rather than a ceiling,
 * and the two that matter most are the pair that only a store can get right - a token consumed twice at the same instant, and a row refused after its expiry while
 * it is still in the table.
 *
 * The store runs on the bypass client, so it does not need an organisation in context; `prisma` here is the harness client, used only to age a row.
 */
const store = postgresSessionStore();

const session = (overrides: Partial<RefreshSession> = {}): RefreshSession => ({
  user_id: 'user-sessions',
  organization_id: 'org-sessions',
  branch_id: 'branch-sessions',
  user_agent: 'jest',
  issued_at: new Date().toISOString(),
  sid: 'sid-sessions',
  started_ms: Date.now(),
  ...overrides,
});

beforeEach(async () => {
  await resetDb();
});
afterAll(async () => {
  await disconnectDb();
});

describe('the session store in the database', () => {
  it('issues a session that can be read back, and arms the idle marker on a sign-in only', async () => {
    await store.saveRefreshToken('token-issue', session(), true);
    expect((await store.peekRefreshToken('token-issue'))?.user_id).toBe('user-sessions');
    expect(await store.countRefreshTokens('user-sessions')).toBe(1);
    expect(await store.hasIdle('sid-sessions')).toBe(true);
  });

  it('rotates: the token is gone, the grace record and the spent mark are written, and a second consume is refused', async () => {
    await store.saveRefreshToken('token-rotate', session(), true);
    expect((await store.consumeRefreshToken('token-rotate'))?.user_id).toBe('user-sessions');
    expect(await store.peekRefreshToken('token-rotate')).toBeNull();
    expect((await store.findGrace('token-rotate'))?.user_id).toBe('user-sessions');
    expect(await store.findUsedBy('token-rotate')).toBe('user-sessions');
    expect(await store.consumeRefreshToken('token-rotate')).toBeNull();
  });

  it('hands a token to exactly one caller when two consume it at the same instant', async () => {
    await store.saveRefreshToken('token-race', session(), true);
    const [first, second] = await Promise.all([store.consumeRefreshToken('token-race'), store.consumeRefreshToken('token-race')]);
    expect([first, second].filter((value) => value !== null)).toHaveLength(1);
  });

  it('refuses a row past its expiry while the row is still in the table', async () => {
    await store.saveRefreshToken('token-expired', session(), true);
    await prisma.$executeRawUnsafe(`UPDATE auth_session_store SET expires_at = now() - interval '1 second' WHERE key = $1`, REFRESH_KEY(hashToken('token-expired')));
    const remaining = await prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM auth_session_store WHERE key = $1`,
      REFRESH_KEY(hashToken('token-expired')),
    );
    // The row is there: the refusal below is the read filter, not a sweep that happened to run.
    expect(remaining[0].n).toBe(1);
    expect(await store.peekRefreshToken('token-expired')).toBeNull();
    expect(await store.consumeRefreshToken('token-expired')).toBeNull();
  });

  it('ends one session without touching the other, and ends all of them on request', async () => {
    await store.saveRefreshToken('token-a', session(), true);
    await store.saveRefreshToken('token-b', session(), true);
    expect(await store.revokeRefreshToken('token-a')).toBe(true);
    expect((await store.peekRefreshToken('token-b'))?.user_id).toBe('user-sessions');
    expect(await store.revokeAllRefreshTokens('user-sessions')).toBe(1);
    expect(await store.countRefreshTokens('user-sessions')).toBe(0);
  });

  it('treats a real request as activity and a rotation as not', async () => {
    await store.saveRefreshToken('token-idle', session(), true);
    await store.consumeRefreshToken('token-idle');
    expect(await store.touchIdle('sid-sessions')).toBe(true);
    await store.endIdle('sid-sessions');
    expect(await store.touchIdle('sid-sessions')).toBe(false);
  });

  it('slides the lockout window: five failures count 1..5, and a released slot puts the next one back at 5', async () => {
    const counts: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) counts.push(await store.recordLoginFailure('user-lock'));
    expect(counts).toEqual([1, 2, 3, 4, 5]);
    await store.releaseLoginAttempt('user-lock');
    expect(await store.recordLoginFailure('user-lock')).toBe(5);
    await store.lockAccount('user-lock');
    expect(await store.lockRemainingSeconds('user-lock')).toBeGreaterThan(0);
    await store.clearLoginFailures('user-lock');
    expect(await store.lockRemainingSeconds('user-lock')).toBe(0);
  });

  it('resets the count when the window has passed, so a lockout cannot become permanent', async () => {
    await store.recordLoginFailure('user-window');
    await prisma.$executeRawUnsafe(
      `UPDATE auth_session_store SET expires_at = now() - interval '1 second' WHERE key = $1`,
      'login:fail:user-window',
    );
    // A row that outlived its window must count from one again, not from six.
    expect(await store.recordLoginFailure('user-window')).toBe(1);
  });

  it('uses a reset token once', async () => {
    await store.saveResetToken('reset-token', 'user-sessions');
    expect(await store.consumeResetToken('reset-token')).toBe('user-sessions');
    expect(await store.consumeResetToken('reset-token')).toBeNull();
  });

  it('reads back the revocation boundary it was given', async () => {
    const before = Date.now();
    await store.markRevokedBefore('user-sessions');
    const boundary = await store.revokedBefore('user-sessions');
    expect(boundary).not.toBeNull();
    expect(Number(boundary)).toBeGreaterThanOrEqual(before);
  });

  it('sweeps only what has expired, and reports how many rows went', async () => {
    await store.saveRefreshToken('token-live', session(), true);
    await store.saveRefreshToken('token-dead', session(), true);
    await prisma.$executeRawUnsafe(`UPDATE auth_session_store SET expires_at = now() - interval '1 second' WHERE key = $1`, REFRESH_KEY(hashToken('token-dead')));
    expect(await store.sweepExpired(100)).toBe(1);
    expect((await store.peekRefreshToken('token-live'))?.user_id).toBe('user-sessions');
  });
});
