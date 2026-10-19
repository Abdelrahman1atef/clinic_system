import request from 'supertest';
import express from 'express';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { env } from '../../src/config/env';
import { publicAddressLimit, requirePow } from '../../src/middleware/public.middleware';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { errorHandler } from '../../src/middleware/error.middleware';
import { solve } from '../setup/pow';

/** 031 (G15, G16, G25; research R6): the public router's CORS, challenge, bot check and address limit. */
describe('/api/public router', () => {
  afterAll(() => redis.quit().catch(() => undefined));

  it('answers the public site origin without credentials', async () => {
    const res = await request(app).get('/api/public/challenge').set('Origin', new URL(env.PUBLIC_SITE_URL).origin);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(new URL(env.PUBLIC_SITE_URL).origin);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    expect(res.body.data).toMatchObject({ algorithm: 'SHA-256', max_number: env.POW_MAX_NUMBER });
  });

  it('gives no CORS grant to another origin', async () => {
    const res = await request(app).get('/api/public/challenge').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers a preflight from the site', async () => {
    const res = await request(app).options('/api/public/specialty-requests').set('Origin', new URL(env.PUBLIC_SITE_URL).origin).set('Access-Control-Request-Method', 'POST');
    expect(res.status).toBe(204);
  });

  describe('bot check and address limit', () => {
    const probe = express();
    probe.use(express.json());
    probe.post('/write', publicAddressLimit, requirePow, (_req, res) => res.json({ ok: true }));
    probe.use(errorHandler);

    afterEach(() => setLimitOverride('public-address', undefined));

    it('passes a solved puzzle once and refuses it the second time', async () => {
      const pow = solve((await request(app).get('/api/public/challenge')).body.data);
      expect((await request(probe).post('/write').send({ pow })).status).toBe(200);
      const again = await request(probe).post('/write').send({ pow });
      expect(again.status).toBe(400);
      expect(again.body.error).toEqual([expect.objectContaining({ field: 'pow' })]);
    });

    it('refuses a write without a puzzle', async () => {
      expect((await request(probe).post('/write').send({})).status).toBe(400);
    });

    it('refuses past the address limit with the waiting time', async () => {
      setLimitOverride('public-address', 1);
      await request(probe).post('/write').send({});
      const res = await request(probe).post('/write').send({});
      expect(res.status).toBe(429);
      expect(res.headers['retry-after']).toBeDefined();
    });
  });
});
