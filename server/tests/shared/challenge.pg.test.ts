import { postgresChallenges } from '../../src/shared/challenge.pg';
import { prisma, resetDb, disconnectDb } from '../setup/db';

/**
 * 079 (#360): the challenge store in the database, and the two properties a sign-in depends on.
 *
 * The first case is the one the reviewer asked for, and it is about **binding, not formatting**: a payload whose secret is a SQL fragment is stored and read back
 * byte-identical. `$executeRawUnsafe`/`$queryRawUnsafe` are Prisma's "you did the binding" calls, so the guarantee is a convention the next edit has to keep -
 * and a test that fails when it is broken is the only thing that keeps it. A bound parameter cannot break out of its statement; an interpolated one cannot
 * survive this case.
 *
 * The second is the pair of operations that must be atomic: `storeIfAbsent` is `SET NX`, and `consume` is `GETDEL`. A read followed by a write lets two callers
 * both win, and in a sign-in that is two factor enrolments from one challenge.
 */
const store = postgresChallenges();

beforeEach(async () => {
  await resetDb();
});
afterAll(async () => {
  await disconnectDb();
});

describe('the challenge store in the database', () => {
  it('stores a payload whose secret is SQL and reads it back unchanged', async () => {
    const hostile = "'; DROP TABLE challenges; -- $1 $$ \\ \" '";
    await store.store('clinic:challenge:binding', { pending_secret: hostile, purpose: 'factor_setup' }, 60);
    const read = (await store.find('clinic:challenge:binding')) as { pending_secret: string; purpose: string };
    expect(read.pending_secret).toBe(hostile);
    expect(read.purpose).toBe('factor_setup');
    // The table is still there, which is the other half of the claim.
    await expect(prisma.$queryRawUnsafe('SELECT count(*)::int AS n FROM challenges')).resolves.toBeDefined();
  });

  it('claims a slot once and gives the same payload back to the next reader', async () => {
    const first = await store.storeIfAbsent('clinic:challenge:claim', { pending_secret: 'SECRET-A' }, 60);
    const second = await store.storeIfAbsent('clinic:challenge:claim', { pending_secret: 'SECRET-B' }, 60);
    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(await store.find('clinic:challenge:claim')).toEqual({ pending_secret: 'SECRET-A' });
  });

  it('consumes a challenge once: the second caller gets nothing', async () => {
    await store.store('clinic:challenge:once', { pending_secret: 'SECRET-A' }, 60);
    expect(await store.consume('clinic:challenge:once')).toEqual({ pending_secret: 'SECRET-A' });
    expect(await store.consume('clinic:challenge:once')).toBeNull();
  });

  it('treats an expired challenge as absent, without waiting for a sweep', async () => {
    await store.store('clinic:challenge:expired', { pending_secret: 'SECRET-A' }, 0);
    expect(await store.find('clinic:challenge:expired')).toBeNull();
    expect(await store.consume('clinic:challenge:expired')).toBeNull();
  });

  it('replaces a live challenge on store, which is what the sign-in wants and is not Redis SET', async () => {
    await store.store('clinic:challenge:replace', { pending_secret: 'FIRST' }, 60);
    await store.store('clinic:challenge:replace', { pending_secret: 'SECOND' }, 60);
    expect(await store.find('clinic:challenge:replace')).toEqual({ pending_secret: 'SECOND' });
  });
});
