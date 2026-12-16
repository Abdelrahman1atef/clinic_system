import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { errorHandler } from '../../src/middleware/error.middleware';

/**
 * #20: the Prisma mapping in `error.middleware.ts` covers three codes and everything else falls through to a bare 500.
 * Two concurrent transactions that deadlock (P2034), or one that outlives its budget (P2028), used to arrive as
 * `errors.internal_server_error` with no key a client could branch on and nothing to retry.
 *
 * The fallthrough case is here on purpose: a table whose default was never seen to fail is a comment. An unmapped code
 * must still be a 500, and the body must not carry Prisma's own text.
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

const answer = (err: unknown) => {
  const { req, res } = fakeExchange();
  errorHandler(err, req, res, jest.fn());
  const calls = (res.status as jest.Mock).mock.calls;
  const bodies = (res.json as jest.Mock).mock.calls;
  return { status: calls[0]?.[0] as number, body: bodies[0]?.[0] as { message?: string; reference?: string } };
};

describe('Prisma errors become answers a client can act on (#20)', () => {
  it('answers a write conflict with a retryable 409 and its own key', () => {
    const { status, body } = answer(prismaError('P2034'));
    expect(status).toBe(409);
    expect(body.message).toBe('errors.write_conflict');
  });

  it('answers a transaction timeout with 503 and its own key, not the conflict key', () => {
    const { status, body } = answer(prismaError('P2028'));
    expect(status).toBe(503);
    expect(body.message).toBe('errors.transaction_timeout');
  });

  it('keeps the three codes it already mapped', () => {
    expect(answer(prismaError('P2002'))).toMatchObject({ status: 409, body: { message: 'errors.conflict' } });
    expect(answer(prismaError('P2025'))).toMatchObject({ status: 404, body: { message: 'errors.not_found' } });
    expect(answer(prismaError('P2003'))).toMatchObject({ status: 400, body: { message: 'errors.invalid_reference' } });
  });

  it('leaves a code the table does not name as a plain 500, with no Prisma text in the body', () => {
    // P2021 (the table does not exist) is deliberately not in the table: it is a broken deployment, not a client's move.
    const { status, body } = answer(prismaError('P2021', 'The table `public.patient` does not exist in the current database.'));
    expect(status).toBe(500);
    expect(body.message).toBe('errors.internal_server_error');
    expect(JSON.stringify(body)).not.toContain('does not exist in the current database');
    expect(JSON.stringify(body)).not.toContain('P2021');
  });
});
