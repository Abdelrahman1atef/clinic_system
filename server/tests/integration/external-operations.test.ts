import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import * as ops from '../../src/shared/external-operations';

/**
 * 079 WP-21 T041 (G16, OPS-08): durable tracking of an operation the clinic hands to something outside it.
 *
 * The cases that matter are the ones a boolean cannot express: a retry after a timeout must find the operation it already opened rather than cause a
 * second side effect, and "we do not know" must be a state the machine can hold until evidence arrives - not a failure a retry then papers over.
 */
let ctx: Awaited<ReturnType<typeof seedOrgBranchAdmin>>;
const as = <T,>(work: () => Promise<T>) => runAsOrganization(ctx.organizationId, work);

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
});
afterAll(disconnectDb);

describe('external operation tracking (T041)', () => {
  it('opens once per idempotency key: a retry finds the row instead of a second side effect', async () => {
    const first = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'message', idempotency_key: 'msg-1', provider: 'whatsapp' }));
    const second = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'message', idempotency_key: 'msg-1', provider: 'whatsapp' }));

    expect({ created: first.created, secondCreated: second.created, sameId: first.operation.id === second.operation.id })
      .toEqual({ created: true, secondCreated: false, sameId: true });
    expect(await prisma.externalOperation.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
  });

  it('a timeout leaves it uncertain, and a late callback resolves it - not a retry', async () => {
    const { operation } = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'einvoice', idempotency_key: 'inv-1', provider: 'eta' }));
    await as(() => ops.attempted(operation.id, ctx.organizationId));
    const afterTimeout = await as(() => ops.uncertain(operation.id, ctx.organizationId, { reason: 'read timeout after the request left' }));
    expect(afterTimeout.state).toBe('uncertain');

    const retry = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'einvoice', idempotency_key: 'inv-1', provider: 'eta' }));
    expect({ created: retry.created, state: retry.operation.state }).toEqual({ created: false, state: 'uncertain' });

    const resolved = await as(() => ops.succeeded(operation.id, ctx.organizationId, { external_id: 'ETA-9931', evidence: 'callback' }));
    expect({ state: resolved.state, external_id: resolved.external_id }).toEqual({ state: 'succeeded', external_id: 'ETA-9931' });
  });

  it('refuses to move an operation out of a state it cannot leave', async () => {
    const { operation } = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'payment', idempotency_key: 'pay-1', provider: 'gateway' }));
    await as(() => ops.uncertain(operation.id, ctx.organizationId, { reason: 'gateway timeout' }));

    const refusal = await as(() => ops.uncertain(operation.id, ctx.organizationId, { reason: 'again' })).then(() => null, (e: Error) => e);
    expect(refusal?.name).toBe('IllegalTransition');
    const { operation: done } = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'other', idempotency_key: 'done-1', provider: 'x' }));
    await as(() => ops.failed(done.id, ctx.organizationId, { reason: 'refused by the provider' }));
    const reopen = await as(() => ops.succeeded(done.id, ctx.organizationId, {})).then(() => null, (e: Error) => e);
    expect(reopen?.name).toBe('IllegalTransition');
  });

  it('records the sequence, which is what an incident is read from', async () => {
    const { operation } = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'webhook', idempotency_key: 'wh-1', provider: 'gateway' }));
    await as(() => ops.attempted(operation.id, ctx.organizationId));
    await as(() => ops.uncertain(operation.id, ctx.organizationId, { reason: 'no response' }));
    await as(() => ops.abandoned(operation.id, ctx.organizationId, { reason: 'operator confirmed the provider never received it', actor_id: null }));

    const trail = await as(() => ops.history(operation.id, ctx.organizationId));
    expect(trail.map((e) => `${e.from_state ?? 'none'}->${e.to_state}`)).toEqual(['none->pending', 'pending->uncertain', 'uncertain->abandoned']);
    expect(trail[2].reason).toContain('never received it');
  });

  it('lists what is unsettled, and another clinic sees none of it', async () => {
    // What is unsettled after the cases above: `msg-1` never left pending, `pay-1` is uncertain. `inv-1` was resolved by the callback, `wh-1` was
    // abandoned and `done-1` failed - all three settled, so none of them belongs on a list an operator works through.
    const mine = await as(() => ops.unresolved(ctx.organizationId));
    expect(mine.map((o) => o.idempotency_key).sort()).toEqual(['msg-1', 'pay-1']);

    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other clinic', email: 'ops-other@test.clinic', phone: '+201000000077' } });
    const theirs = await runAsOrganization(other.id, () => ops.unresolved(other.id));
    expect(theirs).toEqual([]);
  });
});
