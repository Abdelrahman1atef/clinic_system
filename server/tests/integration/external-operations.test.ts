import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { overlap } from '../setup/overlap';
import db from '../../src/config/db';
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

  // The first insert is held open until the database reports the second one waiting on it, so the race is made and not hoped for.
  const race = (key: string, second: (input: ops.OpenInput) => Promise<Awaited<ReturnType<typeof ops.open>>>, end: 'commit' | 'rollback' = 'commit') => {
    const input = { organization_id: ctx.organizationId, kind: 'message' as const, idempotency_key: key, provider: 'whatsapp' };
    return overlap((tx) => tx.externalOperation.create({ data: input, select: { id: true } }), () => second(input), end);
  };
  const inTransaction = (input: ops.OpenInput) => as(() => db.$transaction(async (tx) => {
    const result = await ops.open(input, tx);
    // The caller's own write after it, which is why a caller passes its transaction at all.
    await tx.branch.update({ where: { id: ctx.branchId }, data: { name: `after ${input.idempotency_key}` } });
    return result;
  }));

  it.each([
    ['on its own', 'race-alone', (input: ops.OpenInput) => as(() => ops.open(input))],
    ['inside the caller\'s transaction (#833)', 'race-in-tx', inTransaction],
  ])('a second open that races an uncommitted insert finds the winner: %s', async (_where, key, second) => {
    const { first, second: loser } = await race(key, second);
    expect({ created: loser.created, id: loser.operation.id }).toEqual({ created: false, id: first!.id });
    expect(await prisma.externalOperation.count({ where: { organization_id: ctx.organizationId, idempotency_key: key } })).toBe(1);
    expect(await as(() => ops.history(loser.operation.id, ctx.organizationId))).toEqual([]);
  });

  it('keeps the caller\'s transaction usable after losing the race (#833)', async () => {
    await race('race-then-write', inTransaction);
    expect((await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId } })).name).toBe('after race-then-write');
  });

  it('opens the operation itself, with its trail, when the insert it waited for is rolled back', async () => {
    const { second } = await race('race-rolled-back', inTransaction, 'rollback');
    expect(second.created).toBe(true);
    expect((await as(() => ops.history(second.operation.id, ctx.organizationId))).map((row) => row.to_state)).toEqual(['pending']);
  });

  it('counts an attempt only against its own clinic\'s operation', async () => {
    const { operation } = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'other', idempotency_key: 'attempt-1', provider: 'x' }));
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Attempt clinic', email: 'ops-attempt@test.clinic', phone: '+201000000078' } });

    // The parameter promises a scope, so it has to be one: under the bypass client an id-only update would write into another clinic's row.
    const refusal = await runAsOrganization(other.id, () => ops.attempted(operation.id, other.id)).then(() => null, (e: Error) => e);
    expect(refusal?.message).toMatch(/external_operation_not_found/);
    const untouched = await prisma.externalOperation.findUnique({ where: { id: operation.id }, select: { attempts: true } });
    expect(untouched?.attempts).toBe(0);
  });

  it('lists what is unsettled, and another clinic sees none of it', async () => {
    // What is unsettled after the cases above: `msg-1` never left pending, `pay-1` is uncertain, the `race-` keys were opened by the race cases and
    // `attempt-1` by the scoping case - none of them finished. `inv-1` was resolved by the callback, `wh-1` was abandoned and `done-1` failed - all settled, so none belongs on a list an operator
    // works through.
    const mine = await as(() => ops.unresolved(ctx.organizationId));
    expect(mine.map((o) => o.idempotency_key).sort()).toEqual(['attempt-1', 'msg-1', 'pay-1', 'race-alone', 'race-in-tx', 'race-rolled-back', 'race-then-write']);

    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other clinic', email: 'ops-other@test.clinic', phone: '+201000000077' } });
    const theirs = await runAsOrganization(other.id, () => ops.unresolved(other.id));
    expect(theirs).toEqual([]);
  });
});
