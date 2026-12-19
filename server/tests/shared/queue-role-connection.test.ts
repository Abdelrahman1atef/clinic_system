/**
 * 079 (#279): the queue refuses to start on a wider connection than its own role.
 *
 * `queue.pg.ts` used to connect with `DATABASE_BYPASS_URL ?? DATABASE_URL`. That is the widest connection in the codebase, and the only thing keeping it
 * honest was a test that read the driver's source. The refusal below is what replaced the fallback: without `DATABASE_QUEUE_URL` there is no queue, and the
 * message names the variable instead of quietly serving every clinic's jobs from a connection that can read every clinic's table.
 *
 * `env` is mocked rather than the database: the property is which connection the driver chooses, and the refusal happens before pg-boss is even loaded.
 */
jest.mock('../../src/config/env', () => ({
  env: { QUEUE_DRIVER: 'postgres', DATABASE_QUEUE_URL: undefined, DATABASE_URL: 'postgresql://clinic_app@example/db', DATABASE_BYPASS_URL: 'postgresql://clinic_bypass@example/db' },
}));
jest.mock('../../src/shared/queue.bullmq', () => ({ bullQueue: jest.fn(), bullWorker: jest.fn() }));
jest.mock('../../src/shared/queue-connection', () => ({ queueName: (base: string) => base, queueConnection: jest.fn() }));

import { createQueue, queueDriver } from '../../src/shared/queue';
import { QUEUE_URL_VARIABLE, queueRunsOnOwnRole } from '../../src/shared/queue.pg';

describe('the queue connects as its own role or not at all (079 #279)', () => {
  it('is in the postgres profile, which is the one this refusal is about', () => {
    expect(queueDriver()).toBe('postgres');
    expect(queueRunsOnOwnRole()).toBe(false);
  });

  it('refuses with the variable name, and does not fall back to the bypass connection', async () => {
    await expect(createQueue('audit').getJobCounts()).rejects.toThrow(new RegExp(`${QUEUE_URL_VARIABLE} is not set`));
  });
});
