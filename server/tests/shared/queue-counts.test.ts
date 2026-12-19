/**
 * 079 (#280): the heartbeat reports what `queueCounts` gives it, so the message has to say which queue failed. Before this
 * the postgres profile rethrew the driver's own error ("connection terminated"), and `app.heartbeat` carried it with
 * nothing to attribute it to - the same class of unhelpful as `queues: {}` was.
 *
 * The driver is mocked here on purpose: the property is the wrapping, not pg-boss, and the real driver has its own job
 * (`queue-driver` in CI).
 */
// `env` is read once at module load, so the profile is pinned by mocking it rather than by setting process.env after import.
jest.mock('../../src/config/env', () => ({ env: { QUEUE_DRIVER: 'postgres' } }));

// The other backend is mocked too: importing it opens a Redis connection, and this file is about the postgres profile's
// error wrapping, not about a Redis being present.
jest.mock('../../src/shared/queue.bullmq', () => ({ bullQueue: jest.fn(), bullWorker: jest.fn() }));
jest.mock('../../src/shared/queue-connection', () => ({ queueName: (base: string) => base, queueConnection: jest.fn() }));

jest.mock('../../src/shared/queue.pg', () => ({
  pgQueue: jest.fn(() => ({
    getJobCounts: jest.fn().mockRejectedValue(new Error('connection terminated')),
    close: jest.fn().mockResolvedValue(undefined),
  })),
  pgWorker: jest.fn(),
  trimDeadLetter: jest.fn(),
}));

import { queueCounts, REGISTERED_QUEUES } from '../../src/shared/queue';

describe('queueCounts names the queue it failed on (079 #280)', () => {
  it('reports the queue name with the driver error in the postgres profile', async () => {
    await expect(queueCounts()).rejects.toThrow(new RegExp(`^queue ${REGISTERED_QUEUES[0]}: connection terminated$`));
  });

  it('bites: a bare rethrow loses the queue name', async () => {
    const { pgQueue } = jest.requireMock('../../src/shared/queue.pg') as { pgQueue: jest.Mock };
    pgQueue.mockImplementationOnce(() => ({
      getJobCounts: jest.fn().mockRejectedValue(new Error('connection terminated')),
      close: jest.fn().mockResolvedValue(undefined),
    }));
    // The same failure, wrapped the way the code under test wraps it: the name is what the assertion above is buying.
    await expect(queueCounts()).rejects.toThrow(/^queue /);
    await expect(Promise.reject(new Error('connection terminated'))).rejects.not.toThrow(/^queue /);
  });
});
