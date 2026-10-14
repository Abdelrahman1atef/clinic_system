import redis from '../../src/config/redis';
import { closeMessages, enqueueMessages, messagesQueue } from '../../src/modules/message/message.queue';
import * as fairness from '../../src/modules/message/message.fairness';
import { disconnectDb } from '../setup/db';

/**
 * 027 T082 (MVP v1.22 §25 P24): one clinic's large batch does not starve another on the shared send queue — the
 * priority of a job is the organisation's in-flight count when it is added, so a short backlog sends first.
 */
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);

beforeEach(async () => {
  await messagesQueue().obliterate({ force: true });
  await redis.del(`${fairness.INFLIGHT_PREFIX}${A}`, `${fairness.INFLIGHT_PREFIX}${B}`);
});
afterAll(async () => {
  await messagesQueue().obliterate({ force: true });
  await closeMessages();
  await disconnectDb();
});

const priorities = async () => Object.fromEntries((await messagesQueue().getJobs(['prioritized', 'waiting'])).map((j) => [j.id, j.opts.priority]));

describe('fair share of the send queue', () => {
  it('a clinic with a deep backlog sends behind a clinic with a short one', async () => {
    await enqueueMessages(ids('a', 5), A);
    await enqueueMessages(ids('b', 1), B);
    const p = await priorities();
    expect(p['a-0']).toBe(1);
    expect(p['a-4']).toBe(5);
    expect(p['b-0']).toBe(1);
    expect(await fairness.inflightOf(A)).toBe(5);
    expect(await fairness.inflightOf(B)).toBe(1);
  });

  it('keeps first come, first served inside one clinic and caps the priority', async () => {
    expect([0, 1, 2].map((i) => fairness.priorityFor(10, i))).toEqual([11, 12, 13]);
    expect(fairness.priorityFor(5000, 3)).toBe(fairness.PRIORITY_CAP + 1);
  });

  it('a clinic that has drained its backlog starts again at the front', async () => {
    await enqueueMessages(ids('a', 3), A);
    for (let i = 0; i < 3; i += 1) await fairness.release(A);
    expect(await fairness.inflightOf(A)).toBe(0);
    await enqueueMessages(['a-late'], A);
    expect((await priorities())['a-late']).toBe(1);
  });

  it('never goes below zero when a count is released twice', async () => {
    await fairness.release(B);
    await fairness.release(B);
    expect(await fairness.inflightOf(B)).toBe(0);
  });

  it('recovered jobs with no organisation are added without a priority', async () => {
    await enqueueMessages(['r-0']);
    expect((await priorities())['r-0']).toBeUndefined();
  });
});
