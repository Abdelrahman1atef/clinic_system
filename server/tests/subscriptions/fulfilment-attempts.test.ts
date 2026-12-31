import { prisma, resetDb, disconnectDb } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { fulfil } from '../../src/modules/billing-webhook/fulfilment.service';

/**
 * 079 WP-07 T069-01 (COMM-06, COMM-11): one fulfilment, once - and the second call answers with what the first one did.
 *
 * The cases are the task's own sentences, and the third is the one that decides the design: the attempt row is written before the work, so a crash
 * between the row and the grant leaves something a retry can resume instead of a second payment.
 *
 * **`fulfil` is called without a context on purpose.** The attempt rows are tenant-scoped by row-level security and the caller that matters - the payment
 * callback - is platform-level, so `fulfil` takes the clinic's context itself from the organisation the input names. Wrapping these calls in
 * `runAsOrganization` would certify a context production never sets: that is how this file's first version passed while every callback answered 500. The
 * test's own fixtures and reads do take the context, because they are direct table access rather than the code under test.
 */
const seedOrg = async (email: string): Promise<string> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Fulfil ${email}`, email, phone: '+966500000009' } });
  return organization.id;
};

describe('fulfilment attempts (T069-01)', () => {
  let organizationId: string;
  beforeAll(async () => {
    await resetDb();
    organizationId = await seedOrg('fulfil@test.local');
  });
  afterAll(disconnectDb);

  const attempt = async (key: string, organization = organizationId) =>
    runAsOrganization(organization, () =>
      prisma.fulfilmentAttempt.findUnique({ where: { organization_id_idempotency_key: { organization_id: organization, idempotency_key: key } } })
    );

  it('grants once, and answers the second call with what the first one did', async () => {
    let ran = 0;
    const work = async () => {
      ran += 1;
      return { granted: 'core.inventory', charge: 'ch_1' };
    };
    const input = { organization_id: organizationId, idempotency_key: 'payment:test:first', kind: 'gateway_payment' };

    const first = await fulfil(input, work);
    expect(first.outcome).toBe('granted');
    expect(ran).toBe(1);

    const second = await fulfil(input, work);
    expect(second.outcome).toBe('replayed');
    if (second.outcome !== 'replayed') throw new Error(`expected a replay, got ${second.outcome}`);
    expect(second.result).toEqual({ granted: 'core.inventory', charge: 'ch_1' });
    // The work did not run a second time: that is the whole point, and the count is what proves it rather than the row's state alone.
    expect(ran).toBe(1);

    expect(await attempt('payment:test:first')).toMatchObject({ outcome: 'granted', attempt_no: 1 });
  });

  it('resumes a partial failure on the same row instead of starting a second fulfilment', async () => {
    const input = { organization_id: organizationId, idempotency_key: 'payment:test:partial', kind: 'gateway_payment' };
    let charged = 0;
    const fails = async () => {
      charged += 1;
      throw new Error('grant write failed');
    };

    await expect(fulfil(input, fails)).rejects.toThrow('grant write failed');
    const failedRow = await attempt('payment:test:partial');
    expect(failedRow).toMatchObject({ outcome: 'failed', attempt_no: 1 });
    expect(failedRow?.error).toContain('grant write failed');
    expect(failedRow?.taken_at).toBeInstanceOf(Date);

    // Age the row's take by a minute, so "the reopen wrote a new `taken_at`" is a fact the assertion can see: two takes a few milliseconds apart would
    // pass an `>=` whether or not the reopen wrote anything at all, which is exactly the case this assertion exists to catch.
    const aged = new Date(failedRow!.taken_at!.getTime() - 60_000);
    await runAsOrganization(organizationId, () => prisma.fulfilmentAttempt.update({ where: { id: failedRow!.id }, data: { taken_at: aged } }));

    // The retry completes it, on the same row, and says so: attempt 2 of the same fulfilment, not a second one.
    const retried = await fulfil(input, async () => ({ granted: 'core.inventory' }));
    expect(retried.outcome).toBe('granted');
    const resumed = await attempt('payment:test:partial');
    expect(resumed).toMatchObject({ id: failedRow?.id, outcome: 'granted', attempt_no: 2 });
    // The reopen takes the row again, so `taken_at` moves with it - the window the staleness rule reads is the last take, not the first.
    expect(resumed!.taken_at!.getTime()).toBeGreaterThan(aged.getTime());
    expect(charged).toBe(1);
  });

  it('answers two concurrent calls on one key with one grant and no error', async () => {
    // The sequential cases above pass on an implementation that reads, opens and works one call at a time. Two callers at the same instant both find
    // nothing and both try to open the attempt; the unique index lets one win, and the loser has to answer rather than raise - a constraint error
    // escaping here reaches the webhook's catch and answers the provider a 500 for a duplicate callback.
    const input = { organization_id: organizationId, idempotency_key: 'payment:test:race', kind: 'gateway_payment' };
    let ran = 0;
    const work = async () => {
      ran += 1;
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { granted: 'core.inventory' };
    };
    const [first, second] = await Promise.all([fulfil(input, work), fulfil(input, work)]);

    expect(ran).toBe(1);
    expect([first.outcome, second.outcome].filter((answer) => answer === 'granted')).toHaveLength(1);
    expect([first.outcome, second.outcome].every((answer) => answer === 'granted' || answer === 'in_progress' || answer === 'replayed')).toBe(true);
    expect(await attempt('payment:test:race')).toMatchObject({ outcome: 'granted', attempt_no: 1 });
  });

  it('resumes a failed row once when two callers retry it together', async () => {
    // `attempt_no` is meant to say how many times recovery happened. An unconditional reopen would let both callers take the row, run the work twice and
    // move the counter twice - money-safe because of the guards below this layer, but the number would be lying.
    const input = { organization_id: organizationId, idempotency_key: 'payment:test:two-resumes', kind: 'gateway_payment' };
    await expect(fulfil(input, async () => { throw new Error('first failure'); })).rejects.toThrow('first failure');

    let ran = 0;
    const work = async () => {
      ran += 1;
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { granted: 'core.inventory' };
    };
    const [first, second] = await Promise.all([fulfil(input, work), fulfil(input, work)]);

    expect(ran).toBe(1);
    expect([first.outcome, second.outcome].filter((answer) => answer === 'granted')).toHaveLength(1);
    expect(await attempt('payment:test:two-resumes')).toMatchObject({ outcome: 'granted', attempt_no: 2 });
  });

  it('resumes an attempt a crash left pending between the row and the grant', async () => {
    // The crash this record exists for: the row was written, the grant never was, and nothing else knows the fulfilment started. Taken long enough ago
    // that nobody is still working on it - the same window the webhook allows an unfinished event.
    const input = { organization_id: organizationId, idempotency_key: 'payment:test:crashed', kind: 'gateway_payment' };
    const crashed = await runAsOrganization(organizationId, () =>
      prisma.fulfilmentAttempt.create({
        data: { organization_id: organizationId, idempotency_key: input.idempotency_key, kind: input.kind, outcome: 'pending', taken_at: new Date(Date.now() - 11 * 60 * 1000) },
      })
    );

    const resumed = await fulfil(input, async () => ({ granted: 'core.inventory' }));
    expect(resumed.outcome).toBe('granted');
    expect(await attempt(input.idempotency_key)).toMatchObject({ id: crashed.id, outcome: 'granted', attempt_no: 2 });
  });

  it('answers in_progress, and runs nothing, for an attempt another caller has just taken', async () => {
    // The boundary the staleness rule closes: a `pending` row is either somebody's work in flight or a crash, and the two are the same row. Taken
    // moments ago it is in flight, so a second caller answers instead of running the work a second time.
    const input = { organization_id: organizationId, idempotency_key: 'payment:test:in-flight', kind: 'gateway_payment' };
    await runAsOrganization(organizationId, () =>
      prisma.fulfilmentAttempt.create({
        data: { organization_id: organizationId, idempotency_key: input.idempotency_key, kind: input.kind, outcome: 'pending', taken_at: new Date() },
      })
    );

    let ran = 0;
    const answer = await fulfil(input, async () => {
      ran += 1;
      return { granted: 'core.inventory' };
    });
    expect(answer.outcome).toBe('in_progress');
    expect(ran).toBe(0);
    expect(await attempt('payment:test:in-flight')).toMatchObject({ outcome: 'pending', attempt_no: 1 });
  });

  it('keeps one clinic to its own attempts', async () => {
    const other = await seedOrg('other-fulfil@test.local');
    const input = { organization_id: organizationId, idempotency_key: 'payment:test:scoped', kind: 'gateway_payment' };
    await fulfil(input, async () => ({ granted: 'core.inventory' }));

    // The other clinic's identical key is a different fulfilment: the key is scoped by organisation, not global.
    const theirs = await fulfil({ ...input, organization_id: other }, async () => ({ granted: 'core.billing' }));
    expect(theirs.outcome).toBe('granted');
    // Each clinic sees its own row and no other: the key is scoped by organisation, and the tenant policy is what keeps the two apart.
    expect(await attempt('payment:test:scoped', organizationId)).not.toBeNull();
    expect(await attempt('payment:test:scoped', other)).not.toBeNull();
  });
});
