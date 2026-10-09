import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_EMAIL, ADMIN_PASSWORD, sessionCookieOf } from '../setup/auth';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { hashToken } from '../../src/modules/auth/auth.constants';

const tokenFromMail = (text: string) => /reset-password\?token=([A-Za-z0-9_-]+)/.exec(text)![1];

const allRedisValues = async (): Promise<string[]> => {
  const keys = await redis.keys('*');
  if (keys.length === 0) return [];
  const values = await Promise.all(
    keys.map(async (key) => {
      const type = await redis.type(key);
      if (type === 'string') return redis.get(key);
      if (type === 'set') return (await redis.smembers(key)).join(',');
      return '';
    })
  );
  return [...keys, ...values.filter((v): v is string => v !== null)];
};

/** 026 (R3): Redis never holds a raw refresh or reset token — only sha256 hashes, as key suffixes. */
describe('hashed tokens in Redis (R3)', () => {
  beforeAll(async () => {
    await resetDb();
    await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);
  beforeEach(() => resetOutbox());

  it('never stores the raw refresh token as a key or a value', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const cookie = sessionCookieOf(res);
    const rawToken = decodeURIComponent(cookie.split('=')[1]);
    expect(rawToken.length).toBeGreaterThanOrEqual(64);

    const everything = await allRedisValues();
    expect(everything.join('\n')).not.toContain(rawToken);
    // The hash of the token IS present (as part of a key) — proving the session really was stored.
    expect(everything.some((v) => v.includes(hashToken(rawToken)))).toBe(true);
  });

  it('never stores the raw password-reset token as a key or a value', async () => {
    await request(app).post('/api/v1/auth/forgot-password').send({ email: ADMIN_EMAIL });
    const rawToken = tokenFromMail(outbox[outbox.length - 1].text);

    const everything = await allRedisValues();
    expect(everything.join('\n')).not.toContain(rawToken);
    expect(everything.some((v) => v.includes(hashToken(rawToken)))).toBe(true);
  });
});
