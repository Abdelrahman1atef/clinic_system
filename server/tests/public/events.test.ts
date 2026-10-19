import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import * as siteEventService from '../../src/modules/site-event/site-event.service';

/** 031 (MVP v1.26 §26 G20; contracts/public-api.md *POST /events*): privacy-first site statistics. */
const API = '/api/public/events';
const SESSION = '3f2c9a1e-7b4d-4c2a-9e1f-5a6b7c8d9e0f';
const event = (over: Record<string, unknown> = {}) => ({ name: 'landing_view', session_id: SESSION, language: 'en', path: '/en/', ...over });

describe('POST /api/public/events', () => {
  beforeAll(resetDb);
  afterEach(() => setLimitOverride('public-events', undefined));
  afterAll(disconnectDb);

  it('stores allowed events with allowed keys only, and no address or user agent', async () => {
    const res = await request(app)
      .post(API)
      .set('User-Agent', 'Mozilla/5.0 test')
      .send({ events: [event({ props: { specialty: 'dentistry', email: 'x@y.test', via: 'journey' }, path: '/en/?utm_source=ad&email=x@y.test' }), event({ name: 'not_an_event' }), event({ session_id: 'bad id' })] });
    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ status: 'accepted', stored: 1 });
    const rows = await prisma.siteEvent.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'landing_view', props: { specialty: 'dentistry', via: 'journey' }, path: '/en/', language: 'en' });
    expect(JSON.stringify(rows[0])).not.toMatch(/x@y\.test|Mozilla|127\.0\.0\.1|::1/);
  });

  it('refuses an empty batch or more than 20 events', async () => {
    expect((await request(app).post(API).send({ events: [] })).status).toBe(400);
    expect((await request(app).post(API).send({ events: Array.from({ length: 21 }, () => event()) })).status).toBe(400);
  });

  it('needs no bot check but has an address limit', async () => {
    const keys = await redis.keys('rl:public-events:*');
    if (keys.length) await redis.del(...keys);
    setLimitOverride('public-events', 1);
    expect((await request(app).post(API).send({ events: [event()] })).status).toBe(202);
    const limited = await request(app).post(API).send({ events: [event()] });
    expect(limited.status).toBe(429);
  });

  it('counts distinct sessions per funnel step and forgets rows after 13 months', async () => {
    await prisma.siteEvent.deleteMany();
    const other = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    await siteEventService.record([event(), event({ session_id: other }), event({ name: 'specialty_selected' }), event({ name: 'journey_started' }), event({ name: 'journey_skipped', session_id: other })]);
    const today = new Date();
    const steps = await siteEventService.visitorSteps(new Date(today.getTime() - 86400000), new Date(today.getTime() + 86400000), null);
    expect(steps.find((s) => s.step === 'visit')?.sessions).toBe(2);
    expect(steps.find((s) => s.step === 'engaged')?.sessions).toBeGreaterThanOrEqual(1);
    expect(steps.find((s) => s.step === 'specialty_chosen')?.sessions).toBe(1);

    const later = new Date(today);
    later.setUTCMonth(later.getUTCMonth() + 14);
    await siteEventService.cleanup(later);
    expect(await prisma.siteEvent.count()).toBe(0);
  });
});
