import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { errorHandler } from '../../src/middleware/error.middleware';
import { captureLogs, type LogCapture } from '../setup/log-capture';

/**
 * #20: the Prisma mapping in `error.middleware.ts` covers three codes and everything else falls through to a bare 500.
 * Two concurrent transactions that deadlock (P2034), or one that cannot complete (P2028), used to arrive as
 * `errors.internal_server_error` with no key a client could branch on and nothing to retry.
 *
 * The table's rule is asserted in both directions: a 5xx row must log the cause, a 4xx row must not, and a code the table
 * does not name must still be a 500 with no Prisma text in the body. A mapping whose fallthrough and whose logging were
 * never seen to fail is a comment.
 */
jest.mock('../../src/shared/platform-errors', () => ({ countServerError: jest.fn(), errorsLastHour: jest.fn() }));

const fakeExchange = () => {
  const res = { locals: {}, status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), setHeader: jest.fn() } as unknown as Response;
  const req = { method: 'POST', originalUrl: '/api/v1/invoices', url: '/api/v1/invoices', params: {}, headers: {} } as unknown as Request;
  return { req, res };
};

/** The same class Prisma throws, so `instanceof` in the handler is exercised rather than bypassed. */
const prismaError = (code: string, message = 'Invalid `prisma.$transaction()` invocation') =>
  new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: 'test', meta: { target: ['invoice_number'] } });

describe('Prisma errors become answers a client can act on (#20)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  const answer = (err: unknown) => {
    const { req, res } = fakeExchange();
    errorHandler(err, req, res, jest.fn());
    const calls = (res.status as jest.Mock).mock.calls;
    const bodies = (res.json as jest.Mock).mock.calls;
    return { status: calls[0]?.[0] as number, body: bodies[0]?.[0] as { message?: string; reference?: string } };
  };

  it('answers a write conflict with a retryable 409 and its own key, and logs nothing', () => {
    const { status, body } = answer(prismaError('P2034'));
    expect(status).toBe(409);
    expect(body.message).toBe('errors.write_conflict');
    // A routine refusal is not an error-log entry: the 4xx half of the table's rule.
    expect(capture.events('http.error')).toEqual([]);
  });

  it('answers a transaction that cannot complete with 503, its own key, and a log line naming the Prisma code', () => {
    const { status, body } = answer(prismaError('P2028'));
    expect(status).toBe(503);
    expect(body.message).toBe('errors.transaction_failed');
    // The 5xx half of the rule: the operator must be able to tell P2028's two causes apart from the log, since the key
    // deliberately does not. A quiet 503 here would be a regression from the 500 it replaced (#59).
    const [line] = capture.events('http.error');
    expect(line).toMatchObject({ level: 'error', status: 503, method: 'POST', route: '/api/v1/invoices', error_class: 'PrismaClientKnownRequestError', error_code: 'P2028' });
  });

  it('keeps the three codes it already mapped, and logs none of them', () => {
    expect(answer(prismaError('P2002'))).toMatchObject({ status: 409, body: { message: 'errors.conflict' } });
    expect(answer(prismaError('P2025'))).toMatchObject({ status: 404, body: { message: 'errors.not_found' } });
    expect(answer(prismaError('P2003'))).toMatchObject({ status: 400, body: { message: 'errors.invalid_reference' } });
    expect(capture.events('http.error')).toEqual([]);
  });

  it('leaves a code the table does not name as a plain 500, with no Prisma text in the body', () => {
    // P2021 (the table does not exist) is deliberately not in the table: it is a broken deployment, not a client's move.
    const { status, body } = answer(prismaError('P2021', 'The table `public.patient` does not exist in the current database.'));
    expect(status).toBe(500);
    expect(body.message).toBe('errors.internal_server_error');
    expect(JSON.stringify(body)).not.toContain('does not exist in the current database');
    expect(JSON.stringify(body)).not.toContain('P2021');
    // And the fallthrough still logs its own line, which is where an operator sees a code nobody mapped.
    expect(capture.events('http.error')).toHaveLength(1);
  });
});
