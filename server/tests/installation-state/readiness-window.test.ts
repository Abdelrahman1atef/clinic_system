import { PrismaClient } from '@prisma/client';
import request from 'supertest';

import app from '../../src/app';
import { env } from '../../src/config/env';
import { forgetCache, readState } from '../../src/shared/installation-state/installation-state.repository';

/**
 * #1098: `/health/ready` answered ready while writes were still refused, for up to 30 seconds after a restore.
 *
 * Two things made that window, and this case is built to fail if either one comes back:
 *
 *  - the route did not consult the installation state at all, so it answered from the database, Redis and the documents folder; and
 *  - `readState()` caches for 30 seconds **per process**, while the CLI that arms a recovery is another process. Its `forgetCache()` cannot reach
 *    the API, so the API could hold `live` for half a minute after the row said `recovered`.
 *
 * The case therefore warms this process's cache with `live`, changes the row the way the CLI does - no `forgetCache()` here, on purpose, because that
 * call belongs to the other process - and then asks the route. With the cached read wired in, the route answers from `live` and this fails; with the
 * uncached read, it answers from the row.
 *
 * The control is the first assertion: the same environment, with the row `live`, reports `live` and does not name `installation_state` among its
 * reasons. Without it, a 503 from an unrelated dependency would look like a pass.
 */

// The row is written through the owner connection, not the application's: `db-roles.ts` takes INSERT, UPDATE and DELETE on `installation_states` away
// from both application roles, which is why the CLIs that arm and activate a recovery connect as the owner. A test that wrote it as the application
// would fail with `permission denied for table installation_states` - the guard doing its job, in the test rather than in the product.
const owner = new PrismaClient({ datasources: { db: { url: env.DATABASE_MIGRATION_URL } } });

const setMode = async (mode: 'live' | 'recovered'): Promise<void> => {
  await owner.$executeRaw`
    INSERT INTO "installation_states" ("id", "mode", "updated_at")
    VALUES ('installation', ${mode}, now())
    ON CONFLICT ("id") DO UPDATE SET "mode" = ${mode}, "updated_at" = now()
  `;
};

/** The 200 and the 503 carry their payload in different places, and this reads either. */
const payloadOf = (res: { body: { data?: unknown; error?: unknown } }): Record<string, unknown> =>
  (res.body.data ?? res.body.error ?? {}) as Record<string, unknown>;

describe('/health/ready while a restore has been armed in another process (#1098)', () => {
  afterAll(async () => {
    await setMode('live');
    forgetCache();
    await owner.$disconnect();
  });

  it('answers not-ready for a recovered installation, even with a warm cache that still says live', async () => {
    await setMode('live');
    forgetCache();

    const before = await request(app).get('/health/ready');
    const beforePayload = payloadOf(before);
    // The control: the state is live, so it is not one of the reasons the machine is unready - whatever else this environment answers.
    expect(beforePayload.installation_state).toBe('live');
    expect((beforePayload.failing as string[] | undefined) ?? []).not.toContain('installation_state');

    // Warm the 30-second cache with `live`, as any earlier request in this process would have.
    expect((await readState()).mode).toBe('live');

    // Arm the recovery the way the CLI does: the row changes, this process's cache does not. No forgetCache() - that is the other process's call.
    await setMode('recovered');

    const after = await request(app).get('/health/ready');
    const afterPayload = payloadOf(after);
    expect(after.status).toBe(503);
    expect(afterPayload.installation_state).toBe('recovered');
    expect(afterPayload.failing).toContain('installation_state');
  });
});
