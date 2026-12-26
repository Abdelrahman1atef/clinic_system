import express from 'express';
import request from 'supertest';
import { successResponse, createdResponse, errorResponse } from '../../src/utils/response';

/**
 * 079 (#888, #857): a `BigInt` in a response body.
 *
 * Prisma returns a `BigInt` column as a JavaScript `BigInt`, and `JSON.stringify` refuses one - so the route answers 500 with an empty body, which reads
 * like a missing row. It bit twice: the procurement request detail and quote comparison (#857), then an invoice detail whose spread row carried a money
 * column (#888). The envelope now serialises through a replacer, so no route can leak one.
 *
 * What these cases prove, and what they do not: they prove the **envelope** cannot throw on a `BigInt` at any depth, in a success or an error body. They
 * do not prove that every route's payload is free of a `BigInt` that should have been a number - it cannot be, JSON has no such number - and they do not
 * enumerate routes. `tests/architecture/envelope.test.ts` is what keeps every response going through this one door.
 */
const app = express();
app.get('/bigint', (_req, res) => successResponse(res, { total_minor: 12345n, nested: { lines: [{ unit_cost_minor: 900n }] } }));
app.post('/bigint', (_req, res) => createdResponse(res, { invoice: { total_minor: 10n } }));
app.get('/refused', (_req, res) => errorResponse(res, 422, 'errors.validation_error', { attempted: 7n }));

describe('a BigInt in a response body (#888, #857)', () => {
  it('answers 200 and sends it as a decimal string rather than throwing', async () => {
    const response = await request(app).get('/bigint').expect(200);
    expect(response.body.data.total_minor).toBe('12345');
    // At any depth: a BigInt inside an array inside an object is the shape that bit the invoice detail.
    expect(response.body.data.nested.lines[0].unit_cost_minor).toBe('900');
  });

  it('does the same on a created answer, so a write path cannot be the one that throws', async () => {
    const response = await request(app).post('/bigint').expect(201);
    expect(response.body.data.invoice.total_minor).toBe('10');
  });

  it('serialises a refusal that carries one, instead of turning the refusal into a 500', async () => {
    const response = await request(app).get('/refused').expect(422);
    expect(response.body.status).toBe('error');
    expect(response.body.error.attempted).toBe('7');
  });

  it('still sends JSON, with the content type a client expects', async () => {
    // The envelope writes the body itself now, so it also owns the header: a screen that got text/plain would parse nothing.
    const response = await request(app).get('/bigint').expect(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.body).toEqual({ status: 'success', data: { total_minor: '12345', nested: { lines: [{ unit_cost_minor: '900' }] } } });
  });
});
