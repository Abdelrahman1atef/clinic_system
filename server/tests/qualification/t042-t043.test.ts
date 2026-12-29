import { TEST_DATABASE_NAME } from '../setup/env';
import { disconnectDb, resetDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import * as ops from '../../src/shared/external-operations';
import { renderRecord, writeRecord, type Build } from './record';
import { row, rowsToRun, type Row } from './rows';

/**
 * 079 (WP-21, T042/T043): the reconciliation scenarios, driven against a real database, and the record they write.
 *
 * OPS-08 asks for one thing of every external operation: that a timeout, a late callback, a consent expiry or a regulatory refusal reconciles **with no
 * duplicate effects**. So each scenario below asserts the absence as explicitly as the presence - one operation, one event, one attempt - because "the
 * right thing happened" is also true of a run that happened twice.
 *
 * What this suite drives today is the reconciliation core the other rows rest on (`external-operations`, T041's state machine). The rows that need a
 * patient fixture, a real provider or the owner's credentials are recorded blocked with what each needs, and they are the same eleven rows
 * `rowsToRun()` names - a row that was not run is in the record, not missing from it.
 *
 * Needs a database: `TEST_DATABASE_URL`, the same as `tests/integration`. Its first execution is in CI, where that database exists.
 */

let ctx: Awaited<ReturnType<typeof seedOrgBranchAdmin>>;
const as = <T,>(work: () => Promise<T>) => runAsOrganization(ctx.organizationId, work);

/**
 * The build the rows belong to. The database is its **name**, not `TEST_DATABASE_URL`: that value carries the role's password in CI, and a record is a
 * document that gets quoted and handed back. `tests/setup/env.ts` already parses the name out of the URL for exactly this reason.
 */
const build = (): Build => ({
  version: process.env.npm_package_version ?? 'not determined: no package version in this run',
  commit: process.env.GITHUB_SHA ?? process.env.QUALIFICATION_COMMIT ?? 'not determined: no commit was given to this run',
  database: TEST_DATABASE_NAME,
});

/** The rows this suite drives, keyed by id, so `rowsToRun()` stays the single list of what the tasks are made of. */
const driven = new Map<string, Row>();

const record = (one: Row): void => {
  driven.set(one.id, one);
};

/** What the suite ends with: every row, with the driven ones replaced by what they actually saw. */
const rowsWithResults = (): Row[] => rowsToRun().map((one) => driven.get(one.id) ?? one);

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
});
afterAll(async () => {
  // The record is written whatever happened above, so a suite that failed still leaves a record of which rows were driven and which were not.
  const target = writeRecord({ build: build(), rows: rowsWithResults(), ranAt: new Date().toISOString(), ranBy: process.env.GITHUB_ACTOR ?? process.env.USER ?? 'unknown' });
  // Printed rather than only written: the record is the point of the run, and a path nobody sees is a file nobody sends back.
  console.log(`the qualification record is at ${target}`);
  await disconnectDb();
});

describe('T042 - messaging, consent and webhook reconciliation', () => {
  it('T042-W1 a webhook delivered twice reconciles once: one operation, one event, no second effect', async () => {
    const key = 'wa-delivery-1';
    const first = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'message', idempotency_key: key, provider: 'whatsapp' }));
    await as(() => ops.attempted(first.operation.id, ctx.organizationId));
    await as(() => ops.succeeded(first.operation.id, ctx.organizationId, { external_id: 'wamid.1', evidence: 'callback' }));

    // The same delivery report arrives again. It must find the operation it already has, not open a second one and not record a second success.
    const again = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'message', idempotency_key: key, provider: 'whatsapp' }));
    const operations = await prisma.externalOperation.count({ where: { organization_id: ctx.organizationId, idempotency_key: key } });
    const succeededEvents = await prisma.externalOperationEvent.count({ where: { operation_id: first.operation.id, to_state: 'succeeded' } });

    const saw = `second open created ${again.created}; operations with that key ${operations}; succeeded events ${succeededEvents}`;
    record(row({ id: 'T042-W1', task: 'T042', qualifies: 'a webhook delivered twice reconciles once: one operation, one event, no second effect', state: 'failed', ran: `open(${key}) twice, attempted, succeeded`, saw }));
    expect({ created: again.created, operations, succeededEvents, sameId: again.operation.id === first.operation.id })
      .toEqual({ created: false, operations: 1, succeededEvents: 1, sameId: true });
    record(row({ id: 'T042-W1', task: 'T042', qualifies: 'a webhook delivered twice reconciles once: one operation, one event, no second effect', state: 'passed', ran: `open(${key}) twice, attempted, succeeded`, saw }));
  });

  it('T042-W2 a callback after abandonment does not resurrect it, and produces no effect', async () => {
    const key = 'wa-abandoned-1';
    const opened = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'message', idempotency_key: key, provider: 'whatsapp' }));
    await as(() => ops.attempted(opened.operation.id, ctx.organizationId));
    await as(() => ops.uncertain(opened.operation.id, ctx.organizationId, { reason: 'read timeout after the request left' }));
    await as(() => ops.abandoned(opened.operation.id, ctx.organizationId, { reason: 'operator closed it after 24 hours' }));

    // The late callback tries to resolve it as delivered. An abandoned operation has no way forward: "we do not know" is not undone by a retry.
    let refused = '';
    try {
      await as(() => ops.succeeded(opened.operation.id, ctx.organizationId, { external_id: 'wamid.late', evidence: 'late callback' }));
    } catch (error) {
      refused = error instanceof Error ? error.message : String(error);
    }
    const after = await prisma.externalOperation.findUniqueOrThrow({ where: { id: opened.operation.id } });
    const operations = await prisma.externalOperation.count({ where: { organization_id: ctx.organizationId, idempotency_key: key } });

    const saw = `late callback ${refused === '' ? 'was accepted' : `refused: ${refused}`}; state ${after.state}; operations with that key ${operations}`;
    record(row({ id: 'T042-W2', task: 'T042', qualifies: 'a callback that arrives after the operation was abandoned does not resurrect it, and produces no effect', state: 'failed', ran: `open(${key}), attempted, uncertain, abandoned, then succeeded(late callback)`, saw }));
    expect({ state: after.state, operations, refused }).toEqual({ state: 'abandoned', operations: 1, refused: 'external operation cannot move from abandoned to succeeded' });
    record(row({ id: 'T042-W2', task: 'T042', qualifies: 'a callback that arrives after the operation was abandoned does not resurrect it, and produces no effect', state: 'passed', ran: `open(${key}), attempted, uncertain, abandoned, then succeeded(late callback)`, saw }));
  });

  it('T042-W3 a provider timeout leaves the operation uncertain, and the next poll resolves it without a second send', async () => {
    const key = 'wa-timeout-1';
    const opened = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'message', idempotency_key: key, provider: 'whatsapp' }));
    await as(() => ops.attempted(opened.operation.id, ctx.organizationId));
    await as(() => ops.uncertain(opened.operation.id, ctx.organizationId, { reason: 'gateway timeout after the request left' }));

    // The retry that follows a timeout must not send again: it finds the uncertain operation it opened the first time.
    const retry = await as(() => ops.open({ organization_id: ctx.organizationId, kind: 'message', idempotency_key: key, provider: 'whatsapp' }));
    const attemptsBefore = (await prisma.externalOperation.findUniqueOrThrow({ where: { id: opened.operation.id } })).attempts;
    // And the poll is what resolves it - evidence, not a retry that assumes the first attempt failed.
    const resolved = await as(() => ops.succeeded(opened.operation.id, ctx.organizationId, { external_id: 'wamid.polled', evidence: 'provider poll' }));
    const attemptsAfter = (await prisma.externalOperation.findUniqueOrThrow({ where: { id: opened.operation.id } })).attempts;
    const operations = await prisma.externalOperation.count({ where: { organization_id: ctx.organizationId, idempotency_key: key } });

    const saw = `retry created ${retry.created} in state ${retry.operation.state}; resolved ${resolved.state}; attempts ${attemptsBefore} -> ${attemptsAfter}; operations with that key ${operations}`;
    record(row({ id: 'T042-W3', task: 'T042', qualifies: 'a provider timeout leaves the operation uncertain, and the next poll resolves it without a second send', state: 'failed', ran: `open(${key}), attempted, uncertain, open again (retry), succeeded(poll)`, saw }));
    expect({ created: retry.created, stateAtRetry: retry.operation.state, resolved: resolved.state, attemptsBefore, attemptsAfter, operations })
      .toEqual({ created: false, stateAtRetry: 'uncertain', resolved: 'succeeded', attemptsBefore, attemptsAfter: attemptsBefore, operations: 1 });
    record(row({ id: 'T042-W3', task: 'T042', qualifies: 'a provider timeout leaves the operation uncertain, and the next poll resolves it without a second send', state: 'passed', ran: `open(${key}), attempted, uncertain, open again (retry), succeeded(poll)`, saw }));
  });
});

describe('the record this suite writes', () => {
  it('has a row for every one the tasks name, driven or blocked', () => {
    const rows = rowsWithResults();
    expect(rows.map((one) => one.id)).toEqual(rowsToRun().map((one) => one.id));
    // Nothing claims to have passed before it ran: a row the suite did not drive is still the blocked row it started as.
    expect(rows.filter((one) => one.state === 'passed').map((one) => one.id)).toEqual(['T042-W1', 'T042-W2', 'T042-W3']);
    const text = renderRecord({ build: build(), rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' });
    expect(text).toContain('| T042-W1 |');
    expect(text).toContain('| T043-P1 |');
  });
});
