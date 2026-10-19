import crypto from 'crypto';
import redis from '../../src/config/redis';
import { issueChallenge, verifySolution, type Challenge } from '../../src/shared/pow';

/** 031 (G15, research R5): the self-hosted proof-of-work bot check. */
const solve = (c: Challenge): number => {
  for (let n = 0; n <= c.max_number; n += 1) {
    if (crypto.createHash('sha256').update(`${c.salt}${n}`).digest('hex') === c.challenge) return n;
  }
  throw new Error('unsolvable');
};

describe('proof-of-work challenge', () => {
  afterAll(() => redis.quit().catch(() => undefined));

  it('issues a signed puzzle within the configured work', () => {
    const c = issueChallenge();
    expect(c).toMatchObject({ algorithm: 'SHA-256', max_number: 50 });
    expect(c.challenge).toMatch(/^[0-9a-f]{64}$/);
    expect(c.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(c.expires_at).toBeGreaterThan(Date.now());
  });

  it('accepts a solved puzzle once', async () => {
    const c = issueChallenge();
    const solution = { ...c, number: solve(c) };
    expect(await verifySolution(solution)).toBe(true);
    expect(await verifySolution(solution)).toBe(false);
  });

  it('refuses a wrong number', async () => {
    const c = issueChallenge({ maxNumber: 20 });
    const right = solve(c);
    expect(await verifySolution({ ...c, number: (right + 1) % 21 })).toBe(false);
  });

  it.each(['salt', 'challenge', 'max_number', 'expires_at'] as const)('refuses a puzzle whose %s was changed', async (field) => {
    const c = issueChallenge();
    const number = solve(c);
    const tampered = {
      salt: { salt: 'ab'.repeat(12) },
      challenge: { challenge: 'f'.repeat(64) },
      max_number: { max_number: c.max_number + 1 },
      expires_at: { expires_at: c.expires_at + 60_000 },
    }[field];
    expect(await verifySolution({ ...c, ...tampered, number })).toBe(false);
  });

  it('refuses a bad signature, an expired puzzle and malformed input', async () => {
    const c = issueChallenge();
    const number = solve(c);
    expect(await verifySolution({ ...c, number, signature: '0'.repeat(64) })).toBe(false);
    const old = issueChallenge({ now: Date.now() - 10 * 60 * 1000 });
    expect(await verifySolution({ ...old, number: solve(old) })).toBe(false);
    expect(await verifySolution(undefined)).toBe(false);
    expect(await verifySolution({ ...c, number: -1 })).toBe(false);
    expect(await verifySolution({ ...c, number: c.max_number + 1 })).toBe(false);
  });
});
