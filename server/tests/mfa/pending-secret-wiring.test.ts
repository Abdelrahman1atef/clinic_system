jest.mock('../../src/config/redis', () => ({ __esModule: true,
    // #370: the real module's other exports, so a caller that starts importing one is not undefined here.
    redisConfigured: () => true,
    RedisNotInProfileError: class extends Error {},
    default: {} }));
jest.mock('../../src/config/db', () => ({ __esModule: true, default: {} }));

/**
 * The controlled-store case in `pending-secret.test.ts` pins the protocol by handing `pendingSecretFor` its own store, which
 * means a production store whose `claim` did nothing would still pass it. This file exercises the wiring instead: the default
 * store, with the challenge helpers mocked as a slot that refuses a second write the way `SET NX` does. A no-op `claim` here
 * fails - the two callers would each return their own secret - and no Redis is needed to see it.
 */
const slots = new Map<string, string>();

jest.mock('../../src/shared/challenge', () => ({
  storeChallengeIfAbsent: jest.fn(async (_namespace: string, token: string, payload: { pending_secret: string }) => {
    if (slots.has(token)) return false;
    slots.set(token, payload.pending_secret);
    return true;
  }),
  findChallenge: jest.fn(async (_namespace: string, token: string) => (slots.has(token) ? { pending_secret: slots.get(token) } : null)),
  deleteChallenge: jest.fn(async (_namespace: string, token: string) => {
    slots.delete(token);
  }),
}));

import { pendingSecretFor } from '../../src/modules/mfa/mfa.repository';

describe('the production store is the one that is claimed (#98)', () => {
  beforeEach(() => slots.clear());

  it('gives two callers started together the same secret through the default store', async () => {
    let minted = 0;
    const mint = () => `SECRET${(minted += 1)}`;
    // No store argument: this is `redisPendingStore`, which writes with `storeChallengeIfAbsent`. Both callers read before
    // either writes, so the loser's secret exists only if the claim is a no-op.
    const [first, second] = await Promise.all([pendingSecretFor('user-1', mint), pendingSecretFor('user-1', mint)]);
    expect(first).toBe(second);
    expect(slots.get('user-1')).toBe(first);
  });

  it('mints nothing for a caller whose read already found the secret', async () => {
    await pendingSecretFor('user-1', () => 'FIRST');
    let minted = 0;
    await expect(pendingSecretFor('user-1', () => ((minted += 1), 'SECOND'))).resolves.toBe('FIRST');
    expect(minted).toBe(0);
  });
});
