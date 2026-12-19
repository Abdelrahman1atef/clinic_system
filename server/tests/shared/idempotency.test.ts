import { storeDb } from '../../src/config/session-store-db';
import { rememberOncePostgres, IdempotencyInFlight } from '../../src/shared/idempotency';

/**
 * 079 (#286): the sandbox payment idempotency record, in the database a clinic install already has.
 *
 * The property is money: a repeat call returns the recorded answer and does **not** run the operation again, and a call that
 * cannot read the record refuses rather than charging a second time. These cases run against the real store role
 * (`app_session_store`), not a mock - the grant is part of what makes the module correct.
 */
const PREFIX = 'test:idem:';
const key = (name: string) => `${PREFIX}${name}`;

const clear = () => storeDb().$executeRaw`DELETE FROM idempotency_records WHERE "key" LIKE ${PREFIX + '%'}`;

describe('the idempotency record (079 #286)', () => {
  beforeEach(clear);
  afterAll(clear);

  it('runs the operation once and replays its answer', async () => {
    let runs = 0;
    const work = async () => ({ chargeId: 'ch_1', n: ++runs });
    const first = await rememberOncePostgres(key('repeat'), 60, work);
    const second = await rememberOncePostgres(key('repeat'), 60, work);
    expect(runs).toBe(1);
    expect(second).toEqual(first);
  });

  it('runs once when two callers race, and both get the same answer', async () => {
    let runs = 0;
    const work = async () => {
      runs += 1;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { chargeId: 'ch_race' };
    };
    const [a, b] = await Promise.all([rememberOncePostgres(key('race'), 60, work), rememberOncePostgres(key('race'), 60, work)]);
    expect(runs).toBe(1);
    expect(a).toEqual(b);
  });

  it('takes over a record whose retention has passed, so the table stays bounded', async () => {
    await storeDb().$executeRaw`
      INSERT INTO idempotency_records ("key", "result", "expires_at")
      VALUES (${key('expired')}, ${JSON.stringify({ chargeId: 'old' })}::jsonb, now() - interval '1 second')`;
    let runs = 0;
    const fresh = await rememberOncePostgres(key('expired'), 60, async () => ({ chargeId: 'new', n: ++runs }));
    expect(runs).toBe(1);
    expect(fresh).toEqual({ chargeId: 'new', n: 1 });
  });

  it('refuses while another caller holds the key, rather than running the operation twice', async () => {
    await storeDb().$executeRaw`
      INSERT INTO idempotency_records ("key", "expires_at")
      VALUES (${key('inflight')}, now() + interval '60 seconds')`;
    let runs = 0;
    await expect(rememberOncePostgres(key('inflight'), 60, async () => ({ n: ++runs }))).rejects.toBeInstanceOf(IdempotencyInFlight);
    expect(runs).toBe(0);
  });

  it('keeps a charge and a refund with the same provider key apart', async () => {
    const charge = await rememberOncePostgres(key('op:charge:k1'), 60, async () => ({ kind: 'charge' }));
    const refund = await rememberOncePostgres(key('op:refund:k1'), 60, async () => ({ kind: 'refund' }));
    expect(charge).toEqual({ kind: 'charge' });
    expect(refund).toEqual({ kind: 'refund' });
  });
});
