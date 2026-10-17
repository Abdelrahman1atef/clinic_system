import redis from '../../src/config/redis';
import * as challenge from '../../src/shared/challenge';

describe('sign-in challenges (028 T014)', () => {
  beforeEach(() => redis.flushdb());
  afterAll(() => redis.quit().catch(() => undefined));

  it('stores the payload under the hash of the token, never the token itself', async () => {
    const token = await challenge.issueChallenge('clinic', { user_id: 'u1', purpose: 'code' });
    expect(await redis.exists(`clinic:challenge:${token}`)).toBe(0);
    const keys = await redis.keys('clinic:challenge:*');
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^clinic:challenge:[0-9a-f]{64}$/);
    expect(await challenge.findChallenge('clinic', token)).toEqual({ user_id: 'u1', purpose: 'code' });
  });

  it('lives five minutes', async () => {
    const token = await challenge.issueChallenge('clinic', { purpose: 'passkey' });
    const [key] = await redis.keys('clinic:challenge:*');
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(290);
    expect(ttl).toBeLessThanOrEqual(300);
    expect(token.length).toBeGreaterThanOrEqual(40);
  });

  it('is single use through consume', async () => {
    const token = await challenge.issueChallenge('clinic', { n: 1 });
    expect(await challenge.consumeChallenge('clinic', token)).toEqual({ n: 1 });
    expect(await challenge.consumeChallenge('clinic', token)).toBeNull();
    expect(await challenge.findChallenge('clinic', token)).toBeNull();
  });

  it('keeps the remaining lifetime when updated, and ignores an update after expiry', async () => {
    const token = challenge.newChallengeToken();
    await challenge.storeChallenge('platform', token, { a: 1 }, 100);
    await challenge.updateChallenge('platform', token, { a: 2 });
    const [key] = await redis.keys('platform:challenge:*');
    expect(await redis.ttl(key)).toBeLessThanOrEqual(100);
    expect(await challenge.findChallenge('platform', token)).toEqual({ a: 2 });
    await challenge.deleteChallenge('platform', token);
    await challenge.updateChallenge('platform', token, { a: 3 });
    expect(await challenge.findChallenge('platform', token)).toBeNull();
  });

  it('keeps namespaces apart', async () => {
    const token = await challenge.issueChallenge('clinic', { x: 1 });
    expect(await challenge.findChallenge('platform', token)).toBeNull();
  });
});
