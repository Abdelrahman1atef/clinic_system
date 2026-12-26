import express from 'express';
import request from 'supertest';
import { successResponse, createdResponse, errorResponse, bigintSafe } from '../../src/utils/response';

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
// The product installs this once in app.ts; the bare app here does the same so the case exercises the real path (`res.json` + replacer).
app.set('json replacer', bigintSafe);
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

  it('leaves the envelope going through res.json, which is what the audit trail wraps', async () => {
    // The defect this case exists for: a first attempt sent a body I had stringified myself, which bypassed the wrapper `audit.middleware.ts` installs on
    // `res.json` - so every audited update recorded `changes: null` while still writing its row. `envelope.test.ts` cannot see that: it proves where a
    // response leaves, not what wraps it on the way out.
    const seen: unknown[] = [];
    const wrapping = express();
    wrapping.set('json replacer', bigintSafe);
    wrapping.use((_req, res, next) => {
      const original = res.json.bind(res);
      res.json = ((body: unknown) => {
        seen.push(body);
        return original(body);
      }) as typeof res.json;
      next();
    });
    wrapping.get('/wrapped', (_req, res) => successResponse(res, { ok: true, total_minor: 5n }));

    const response = await request(wrapping).get('/wrapped').expect(200);
    // The hook sees the envelope itself - a `BigInt` still a `BigInt`, which is what an audit diff compares - and the wire gets the decimal string.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ status: 'success', data: { ok: true, total_minor: 5n } });
    expect(response.body.data.total_minor).toBe('5');
  });

  it('still sends JSON, with the content type a client expects', async () => {
    // The envelope writes the body itself now, so it also owns the header: a screen that got text/plain would parse nothing.
    const response = await request(app).get('/bigint').expect(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.body).toEqual({ status: 'success', data: { total_minor: '12345', nested: { lines: [{ unit_cost_minor: '900' }] } } });
  });
});
