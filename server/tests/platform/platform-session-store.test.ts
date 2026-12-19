import { storeDb } from '../../src/config/session-store-db';
import { postgresPlatformSessions } from '../../src/modules/platform-auth/session-store.pg';
import { BASE_LOCK_SECONDS, FAIL_KEY, LOCK_KEY, LOCK_LEVEL_KEY, MAX_LOCK_SECONDS, type PlatformSession } from '../../src/modules/platform-auth/platform-auth.constants';

/**
 * 079 (#267): the platform realm's state in the database, and - the part that matters - the escalation, proven rather than assumed.
 *
 * The issue says what the port has to show: that five failures lock for the base duration, that the next burst locks for longer, that the level survives the
 * lock's expiry, and that a concurrent burst cannot slip past the reservation. Those are properties of the escalation, not of the store, so they are what this
 * file asserts; a suite that only checked "a row was written" would pass on an implementation that never escalates at all.
 *
 * Everything runs against the real store role (`app_session_store`) on the same table the clinic realm uses, because the grant is part of what makes the port
 * correct.
 */
/**
 * How far a lock's **remaining** time can read from the duration it was set for.
 *
 * `lockRemainingSeconds` and the refusal path read `expires_at - now()`, and `now()` is the **transaction's** start: a burst that begins together has transactions
 * that started before the first of them set the lock, so the remaining time can read slightly *past* the base. The slack itself is a small constant, not a derived
 * quantity - what is derived is the base, which comes from `BASE_LOCK_SECONDS` instead of a literal, so changing the base moves the bound with it.
 *
 * Ten seconds, because the bound only has to discriminate against a **second** escalation step: that reads twice the base, and ten seconds is three orders of
 * magnitude below it. Two was enough for the +1 that failed on master (#314) and would have been back in the flake column on a runner three seconds slow.
 */
const CLOCK_SLACK_SECONDS = 10;

const store = postgresPlatformSessions();
const PREFIX = 'test:267:';
const admin = (name: string) => `${PREFIX}${name}`;
const sid = (name: string) => `${PREFIX}sid:${name}`;

const session = (adminId: string, sessionId: string): PlatformSession => ({
  admin_id: adminId,
  sid: sessionId,
  issued_at: new Date().toISOString(),
  user_agent: null,
});

const clear = async () => {
  await storeDb().$executeRaw`DELETE FROM auth_sessions WHERE key LIKE ${PREFIX + '%'} OR user_id LIKE ${PREFIX + '%'}`;
};

/** Expire a row now, which is how a lock running out is modelled without waiting fifteen minutes. */
const expire = (key: string) => storeDb().$executeRaw`UPDATE auth_sessions SET expires_at = now() - interval '1 second' WHERE key = ${key}`;

describe('the platform realm in the database (079 #267)', () => {
  beforeEach(clear);
  afterAll(clear);

  it('consumes a refresh session once: a second caller gets nothing', async () => {
    const a = admin('consume');
    await store.saveSession('token-consume', session(a, sid('consume')), true);
    expect(await store.peekSession('token-consume')).not.toBeNull();
    expect(await store.consumeSession('token-consume')).not.toBeNull();
    expect(await store.consumeSession('token-consume')).toBeNull();
  });

  it('answers the idle question with the marker, not with a guess', async () => {
    const s = sid('idle');
    await store.setIdle(s);
    expect(await store.hasIdle(s)).toBe(true);
    expect(await store.touchIdle(s)).toBe(true);
    await expire(`platform:idle:${s}`);
    expect(await store.hasIdle(s)).toBe(false);
    // `EXPIRE` on a key that is gone answers 0; the update that matches nothing is the same answer.
    expect(await store.touchIdle(s)).toBe(false);
  });

  it('locks for the base duration at the fifth failure', async () => {
    const a = admin('lock');
    const results = [];
    for (let i = 0; i < 5; i += 1) results.push(await store.recordFailure(a, 5));
    expect(results.slice(0, 4).map((r) => r.lockedForSeconds)).toEqual([0, 0, 0, 0]);
    expect(results[4].lockedForSeconds).toBe(BASE_LOCK_SECONDS);
    const remainingAfterLock = await store.lockRemainingSeconds(a);
    expect(remainingAfterLock).toBeGreaterThan(BASE_LOCK_SECONDS - CLOCK_SLACK_SECONDS);
    expect(remainingAfterLock).toBeLessThanOrEqual(BASE_LOCK_SECONDS + CLOCK_SLACK_SECONDS);
  });

  it('locks for longer on the next burst, and the level survives the lock expiring', async () => {
    const a = admin('escalate');
    for (let i = 0; i < 5; i += 1) await store.recordFailure(a, 5);
    // The lock runs out; the level does not - it lives for a week, and that is the escalation.
    await expire(LOCK_KEY(a));
    expect(await store.lockRemainingSeconds(a)).toBe(0);
    const second = [];
    for (let i = 0; i < 5; i += 1) second.push(await store.recordFailure(a, 5));
    expect(second[4].lockedForSeconds).toBe(BASE_LOCK_SECONDS * 2);
    // ...and a third is four times the base, which is where "doubling per further lock" shows it is a level and not a flag.
    await expire(LOCK_KEY(a));
    const third = [];
    for (let i = 0; i < 5; i += 1) third.push(await store.recordFailure(a, 5));
    expect(third[4].lockedForSeconds).toBe(BASE_LOCK_SECONDS * 4);
  });

  it('caps the escalation at a day', async () => {
    const a = admin('cap');
    for (let round = 0; round < 9; round += 1) {
      await storeDb().$executeRaw`
        INSERT INTO auth_sessions (key, kind, value, expires_at) VALUES (${LOCK_LEVEL_KEY(a)}, 'platform_lock_level', '512'::jsonb, now() + interval '7 days')
        ON CONFLICT (key) DO UPDATE SET value = '512'::jsonb, expires_at = now() + interval '7 days'`;
      const locked = await store.recordFailure(a, 5);
      expect(locked.lockedForSeconds).toBeLessThanOrEqual(MAX_LOCK_SECONDS);
      if (locked.lockedForSeconds === MAX_LOCK_SECONDS) break;
      await expire(LOCK_KEY(a));
      await storeDb().$executeRaw`DELETE FROM auth_sessions WHERE key = ${FAIL_KEY(a)}`;
    }
    expect(await store.lockRemainingSeconds(a)).toBeLessThanOrEqual(MAX_LOCK_SECONDS + CLOCK_SLACK_SECONDS);
  });

  it('lets no more than the limit of a concurrent burst reach the comparison, and takes one lock step', async () => {
    // The property C2-06 bought in the Redis path, and the reason the reservation exists: ten parallel guesses must not all pass the check before the first
    // failure is written. Exactly `max` get a slot; the rest are refused, and the account is locked once.
    const a = admin('burst');
    const results = await Promise.all(Array.from({ length: 10 }, () => store.reserveAttempt(a, 5)));
    const admitted = results.filter((r) => r.lockedForSeconds === 0);
    expect(admitted).toHaveLength(5);
    // Every refused caller sees the lock's **remaining** time, which is the base duration minus however long ago the first caller set it. Asserting exactly the
    // base passed on a quiet machine and failed on a loaded runner - the kind of assertion that teaches nothing. What matters is that they all see one and the
    // same lock: positive, and within a few seconds of the base rather than the base doubled.
    const refused = results.filter((r) => r.lockedForSeconds > 0);
    expect(refused).toHaveLength(5);
    for (const r of refused) {
      // Positive, and the one lock's duration to within the clock's slack: not the base squared, which is what a second escalation step per refused caller would
      // have produced. The exact one-escalation-step claim is the level assertion below, not this bound.
      expect(r.lockedForSeconds).toBeGreaterThan(0);
      expect(r.lockedForSeconds).toBeLessThanOrEqual(BASE_LOCK_SECONDS + CLOCK_SLACK_SECONDS);
    }
    // One escalation step, not one per refused guess: the level is 1, so the next lock is twice the base rather than 32 times it.
    await expire(LOCK_KEY(a));
    for (let i = 0; i < 5; i += 1) await store.recordFailure(a, 5);
    const [level] = await storeDb().$queryRaw<{ n: number }[]>`
      SELECT (value#>>'{}')::int AS n FROM auth_sessions WHERE key = ${LOCK_LEVEL_KEY(a)}`;
    expect(Number(level.n)).toBe(2);
  });

  it('gives a reserved attempt back, and clears everything on a successful sign-in', async () => {
    const a = admin('release');
    await store.reserveAttempt(a, 5);
    await store.reserveAttempt(a, 5);
    await store.releaseAttempt(a);
    const [row] = await storeDb().$queryRaw<{ n: number }[]>`SELECT (value#>>'{}')::int AS n FROM auth_sessions WHERE key = ${FAIL_KEY(a)}`;
    expect(Number(row.n)).toBe(1);
    await store.releaseAttempt(a);
    const left = await storeDb().$queryRaw`SELECT 1 FROM auth_sessions WHERE key = ${FAIL_KEY(a)}`;
    expect(left).toHaveLength(0);

    for (let i = 0; i < 5; i += 1) await store.recordFailure(a, 5);
    await store.clearFailures(a);
    expect(await store.lockRemainingSeconds(a)).toBe(0);
    const rows = await storeDb().$queryRaw`SELECT 1 FROM auth_sessions WHERE key IN (${FAIL_KEY(a)}, ${LOCK_KEY(a)}, ${LOCK_LEVEL_KEY(a)})`;
    expect(rows).toHaveLength(0);
  });

  it('round-trips the epoch-ms it writes, which is a value an int cannot hold', async () => {
    // The case that would have caught the first version: `markRevokedBefore` writes `Date.now()` - epoch milliseconds - and the read cast it to `integer`, so
    // it threw `22003 out of range` on the real table. The middleware asks this on every authenticated platform request, so the failure was a 500 on the
    // administrator's next request after any revoke-all, for the length of the access token's TTL, with the revoke itself having succeeded.
    const a = admin('revoked');
    const before = Date.now();
    await store.markRevokedBefore(a);
    const read = await store.revokedBefore(a);
    expect(read).not.toBeNull();
    expect(typeof read).toBe('number');
    expect(read as number).toBeGreaterThanOrEqual(before);
    expect(read as number).toBeLessThanOrEqual(Date.now());
    // And it is the value in the row, not a rounded one: epoch-ms is ~13 digits, three orders of magnitude past `integer`.
    expect(String(read)).toHaveLength(13);
  });

  it('revokes every session of an administrator except the one it is told to keep', async () => {
    const a = admin('revoke');
    await store.saveSession('t1', session(a, sid('r1')), true);
    await store.saveSession('t2', session(a, sid('r2')), true);
    expect(await store.revokeAdminSessions(a, sid('r1'))).toBe(1);
    expect(await store.peekSession('t1')).not.toBeNull();
    expect(await store.peekSession('t2')).toBeNull();
    // The kept session's markers are untouched; the revoked one's are gone.
    expect(await store.hasIdle(sid('r1'))).toBe(true);
    expect(await store.hasIdle(sid('r2'))).toBe(false);
  });

  it('honours expiry without waiting for anything to sweep it', async () => {
    await store.saveSession('t-expired', session(admin('expired'), sid('expired')), false);
    await storeDb().$executeRaw`UPDATE auth_sessions SET expires_at = now() - interval '1 second' WHERE key = ${'platform:refresh:' + require('crypto').createHash('sha256').update('t-expired').digest('hex')}`;
    expect(await store.peekSession('t-expired')).toBeNull();
    expect(await store.consumeSession('t-expired')).toBeNull();
  });
});
