jest.mock('../../src/config/redis', () => ({ __esModule: true,
    // #370: the real module's other exports, so a caller that starts importing one is not undefined here.
    redisConfigured: () => true,
    RedisNotInProfileError: class extends Error {},
    default: {} }));
jest.mock('../../src/config/db', () => ({ __esModule: true, default: {} }));

import { pendingSecretFor, type PendingSecretStore } from '../../src/modules/mfa/mfa.repository';

/**
 * #98: two calls to `POST /auth/factor/setup` arriving together each read an empty slot, each minted a secret and each wrote it,
 * so the second write stranded the first. `self-service.test.ts` fires two real requests at that endpoint, which is the shape
 * the walk met - but on the old read-then-write code that case passes whenever the event loop happens to serialise the two
 * requests, so it samples the race rather than proving the fix.
 *
 * This case controls the store instead: the losing caller is a fact rather than a coincidence, and the write it must not make
 * is the one the old shape made. It fails on that shape every time, which the request-level case cannot claim.
 */
const controlled = (initial: string | null = null) => {
  const slots = new Map<string, string>();
  if (initial !== null) slots.set('user-1', initial);
  const store: PendingSecretStore = {
    find: async (userId) => slots.get(userId) ?? null,
    claim: async (userId, secret) => {
      if (slots.has(userId)) return false;
      slots.set(userId, secret);
      return true;
    },
  };
  return { store, slots };
};

describe('the pending enrolment secret is claimed, not overwritten (#98)', () => {
  it('gives two callers that reach an empty slot the same secret, and the slot holds that one', async () => {
    const { store, slots } = controlled();
    let minted = 0;
    const mint = () => `SECRET${(minted += 1)}`;
    // Both read before either writes, which is what the two requests did. The loser's own secret is discarded, never written.
    const [first, second] = await Promise.all([pendingSecretFor('user-1', mint, store), pendingSecretFor('user-1', mint, store)]);
    expect(first).toBe(second);
    expect(slots.get('user-1')).toBe(first);
  });

  it('never lets the losing caller replace the winner, however it arrives', async () => {
    const { store, slots } = controlled();
    expect(await pendingSecretFor('user-1', () => 'FIRST', store)).toBe('FIRST');
    // The read now finds FIRST, so this caller mints nothing: the secret on screen and the secret in the slot stay the same.
    let minted = 0;
    expect(await pendingSecretFor('user-1', () => ((minted += 1), 'SECOND'), store)).toBe('FIRST');
    expect(minted).toBe(0);
    expect(slots.get('user-1')).toBe('FIRST');
  });

  it('returns the winner\'s secret to a caller whose claim lost', async () => {
    const slots = new Map([['user-1', 'WINNER']]);
    const store: PendingSecretStore = {
      // This caller raced past the read: it saw nothing, then lost the claim.
      find: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('WINNER'),
      claim: async () => false,
    };
    await expect(pendingSecretFor('user-1', () => 'LOSER', store)).resolves.toBe('WINNER');
    expect(slots.get('user-1')).toBe('WINNER');
  });

  it('refuses rather than minting a second secret when the claim fails and the slot is empty', async () => {
    const store: PendingSecretStore = { find: async () => null, claim: async () => false };
    await expect(pendingSecretFor('user-1', () => 'SECRET', store)).rejects.toMatchObject({ status: 503, messageKey: 'errors.unexpected' });
  });
});
