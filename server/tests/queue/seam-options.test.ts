/**
 * 079 WP-02 (#612): the worker seam must not pass an option it does not have.
 *
 * `WorkerOptions.concurrency` is optional here, and BullMQ merges its defaults with `Object.assign({ concurrency: 1, ... }, opts)` - so an explicit
 * `undefined` OVERWRITES the default, and the constructor's setter throws "concurrency must be a finite number greater than 0". All twelve modules
 * pass a concurrency, which is why nobody saw it; `tests/queue/installation-isolation.test.ts` built a worker without one on its first execution and
 * found it. The database driver never had the defect (`queue.pg.ts` uses `Math.max(1, options.concurrency ?? 1)`), and the two drivers have to answer
 * the same way for the same seam.
 *
 * This case runs without Redis, so the defect it caught cannot come back through a shard that happens not to have one: it asserts the options object
 * the seam hands BullMQ, which is the thing that was wrong.
 */
const workerOptions: unknown[] = [];

jest.mock('bullmq', () => ({
  // `queue-errors.ts` extends BullMQ's own class, so the mock has to provide it or the seam cannot be imported at all.
  UnrecoverableError: class UnrecoverableError extends Error {},
  DelayedError: class DelayedError extends Error {},
  Queue: jest.fn().mockImplementation(() => ({ on: jest.fn(), close: jest.fn() })),
  Worker: jest.fn().mockImplementation((_name: string, _processor: unknown, options: unknown) => {
    workerOptions.push(options);
    return { on: jest.fn(), close: jest.fn().mockResolvedValue(undefined) };
  }),
}));

// eslint-disable-next-line import/first
import { bullWorker } from '../../src/shared/queue.bullmq';

describe('the BullMQ worker seam (079 #612)', () => {
  beforeEach(() => {
    workerOptions.length = 0;
  });

  it('omits concurrency entirely when the caller did not set one, so BullMQ keeps its own default', () => {
    bullWorker('audit', async () => undefined);
    const options = workerOptions[0] as Record<string, unknown>;
    expect(options).toBeDefined();
    // `'concurrency' in options` is the assertion, not `options.concurrency === undefined`: an own property holding undefined is exactly what
    // BullMQ's Object.assign copies over its default, so the key's presence is the defect.
    expect(Object.prototype.hasOwnProperty.call(options, 'concurrency')).toBe(false);
  });

  it('passes concurrency through when the caller set one', () => {
    bullWorker('audit', async () => undefined, { concurrency: 4 });
    const options = workerOptions[0] as Record<string, unknown>;
    expect(options.concurrency).toBe(4);
  });

  it('omits the rate limiter the same way when it is not set', () => {
    bullWorker('audit', async () => undefined);
    const options = workerOptions[0] as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(options, 'limiter')).toBe(false);
  });
});
