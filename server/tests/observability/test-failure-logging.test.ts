import type { Request, Response } from 'express';
import Transport from 'winston-transport';
import { logger } from '../../src/config/logger';
import { errorHandler } from '../../src/middleware/error.middleware';
import { logEvent } from '../../src/shared/log/events';

/**
 * #19: a server test that hits an unexpected 500 has to name its own cause in the job output. The logger used to be
 * silenced under test (`silent: isTest`), so the one line the error handler writes - event, method, route, error class,
 * message and stack frames - was dropped, and diagnosing a bare 500 meant re-reading the service by hand.
 *
 * The guard is the transport, not the config: it proves a line reaches the logger under test, and that ordinary request
 * lines do not, so nobody restores the silence (a 500 with nothing to read) or raises the level (every request line in
 * every suite) without this failing.
 */
const MESSAGE = Symbol.for('message');

// The 5xx counter is a Redis increment and is not what this test is about; mocking it keeps the case independent of
// infrastructure and stops an unreachable Redis from holding the process open.
jest.mock('../../src/shared/platform-errors', () => ({ countServerError: jest.fn(), errorsLastHour: jest.fn() }));

class Memory extends Transport {
  raw: string[] = [];
  lines(): Record<string, unknown>[] {
    return this.raw.map((line) => JSON.parse(line) as Record<string, unknown>);
  }
  log(info: Record<string | symbol, unknown>, next: () => void) {
    this.raw.push(String(info[MESSAGE]));
    next();
  }
}

const fakeExchange = () => {
  const res = { locals: {}, status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), setHeader: jest.fn() } as unknown as Response;
  const req = {
    method: 'POST',
    originalUrl: '/api/v1/invoices/8d487816-70b8-4ade-a618-9d620b73814a/issue?dry=1',
    url: '/api/v1/invoices/8d487816-70b8-4ade-a618-9d620b73814a/issue?dry=1',
    params: {},
    headers: {},
  } as unknown as Request;
  return { req, res };
};

describe('a failing server test can read what broke (#19)', () => {
  let memory: Memory;
  beforeAll(() => {
    memory = new Memory();
    logger.add(memory);
  });
  afterAll(() => {
    logger.remove(memory);
  });
  beforeEach(() => {
    memory.raw.length = 0;
  });

  it('writes the class, the route pattern and the stack of an unexpected 500 through the real logger', () => {
    const { req, res } = fakeExchange();
    errorHandler(new TypeError('invoice issue blew up'), req, res, jest.fn());

    const line = memory.lines().find((entry) => entry.event === 'http.error');
    expect(line).toMatchObject({
      level: 'error',
      method: 'POST',
      route: '/api/v1/invoices/:id/issue',
      status: 500,
      error_class: 'TypeError',
      error_message: 'invoice issue blew up',
    });
    // The stack frames are what names the failing code; the first line of the message would only repeat it.
    expect(String(line?.stack)).toContain('test-failure-logging.test.ts');
    expect(String(line?.stack)).not.toContain('invoice issue blew up');
  });

  it('stays quiet for ordinary request lines, so a suite prints only what broke', () => {
    logEvent('http.request', { method: 'GET', route: '/api/v1/patients', status: 200, ms: 3, bytes: 120, ip: '127.0.0.1' });
    expect(memory.raw).toEqual([]);
  });
});
