/**
 * 079 (#153): closing a queue stops it.
 *
 * pg-boss is one process-wide instance with a supervisor, a scheduler and a maintenance pass - all of them timers. `close` was `async () => undefined`, so a
 * command that finished its work never exited: `bootstrap.js` created the clinic, printed it, disconnected Prisma and Redis, and then sat there while
 * pg-boss kept watching a database nobody needed watched. The Windows setup waits on that process, so what a clinic sees is a setup that hangs after it has
 * done the work - found the first time the installer ran bootstrap on a machine with no Redis.
 *
 * pg-boss is mocked: the property under test is whether the instance is stopped, not what it does while it runs.
 */
const mockStop = jest.fn().mockResolvedValue(undefined);
const mockStart = jest.fn().mockResolvedValue(undefined);
const mockSend = jest.fn().mockResolvedValue('job-1');

jest.mock('pg-boss', () => ({
  PgBoss: jest.fn().mockImplementation(() => ({
    start: mockStart,
    stop: mockStop,
    on: jest.fn(),
    createQueue: jest.fn().mockResolvedValue(undefined),
    updateQueue: jest.fn().mockResolvedValue(undefined),
    send: mockSend,
    getDb: () => ({ executeSql: jest.fn().mockResolvedValue({ rows: [] }) }),
  })),
}));

jest.mock('../../src/config/env', () => ({
  env: { QUEUE_DRIVER: 'postgres', DATABASE_QUEUE_URL: 'postgresql://app_queue@example/db' },
}));

import { createQueue } from '../../src/shared/queue';

describe('closing a queue stops it (079 #153)', () => {
  it('stops the pg-boss instance, so a command that has finished its work can exit', async () => {
    const queue = createQueue('audit');
    await queue.add('audit', { action: 'create' });
    expect(mockStart).toHaveBeenCalled();
    await queue.close();
    expect(mockStop).toHaveBeenCalledWith({ graceful: false });
  });
});
