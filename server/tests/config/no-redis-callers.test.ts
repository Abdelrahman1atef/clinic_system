// The local profile, before anything reads the environment.
import '../setup/no-cache-store';

import crypto from 'crypto';

import redis from '../../src/config/redis';
import { issueChallenge, verifySolution } from '../../src/shared/pow';
import { inflightOf, release, reserve } from '../../src/modules/message/message.fairness';
import { bustStatus } from '../../src/shared/tenant-status';
import { bustAnnouncements } from '../../src/modules/announcement/announcement.service';
import { exchange } from '../../src/modules/support-session/support-session.service';
import { purgeSessions } from '../../src/shared/installation-state/installation-state.repository';

/**
 * #370: the rest of the list, proved rather than read.
 *
 * Every file that reaches the Redis client is on the guard's list with a reason. The reasons that said "caught, so the caller carries on" were only true if
 * something ran them where there is no Redis - and every test we own runs where there is one. This is that run: the local profile (`CACHE_STORE=none`), each
 * caller reached through its own exported entry point, and the promise the reason makes checked.
 *
 * The assertion that matters most is the one that is not here: `redis.status` stays `wait`. The client is `lazyConnect`, and the refusal on this profile is
 * raised before a socket - so a caller that did not ask `redisConfigured()` first would leave the status alone and still be caught by the try around it. The
 * status check is what tells the two apart, and it is why #360's minute of retries cannot come back through one of these files.
 */
const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

/** A solved puzzle, found the way the browser finds it. */
const solved = () => {
  const challenge = issueChallenge({ maxNumber: 40 });
  for (let number = 0; number <= challenge.max_number; number += 1) {
    if (sha256(`${challenge.salt}${number}`) === challenge.challenge) {
      const { algorithm: _algorithm, ...rest } = challenge;
      return { ...rest, number };
    }
  }
  throw new Error('the issued puzzle has no solution');
};

describe('on the profile with no Redis (#370)', () => {
  it('is the local profile, and nothing here opens a socket', () => {
    expect(redis.status).toBe('wait');
  });

  it('clears the tenant status cache without failing the change that asked for it', async () => {
    // `bustStatus` is called on every lifecycle change: a suspension that could not clear a cache in a store that is not there must still suspend.
    await expect(bustStatus('org-no-redis')).resolves.toBeUndefined();
  });

  it('bumps the announcement version without failing the announcement', async () => {
    await expect(bustAnnouncements()).resolves.toBeUndefined();
  });

  it('counts no messages in flight, and still enqueues', async () => {
    // The queue asks this for every job it adds; a count it cannot read is zero, not an exception.
    await expect(inflightOf('org-no-redis')).resolves.toBe(0);
    await expect(reserve('org-no-redis', 3)).resolves.toBe(0);
    await expect(release('org-no-redis')).resolves.toBeUndefined();
  });

  it('refuses a public puzzle instead of accepting one it cannot mark used', async () => {
    // Nothing records a used puzzle here, so a second use could not be caught. The public site is not served on this profile (`capabilities.publicSite`).
    await expect(verifySolution(solved())).resolves.toBe(false);
  });

  it('tells an operator that a support session needs a shared store', async () => {
    // A console forced on for a local installation has no store for the sixty-second handoff code. The route answers 503 with a message that says why,
    // rather than a 500 with a reference number.
    await expect(exchange('a-code-nobody-issued', { ip_address: null, user_agent: null } as never)).rejects.toMatchObject({
      status: 503,
      messageKey: 'errors.support_session_no_store',
    });
  });

  it('purges no sessions, because there is no Redis session store to walk', async () => {
    // #310's reasoning, reached by the capability rather than by the switch that names the store: the session epoch is the fence, and it is the durable one.
    await expect(purgeSessions()).resolves.toBe(0);
  });

  it('never dialled', () => {
    // The refusal on this profile happens before a connection; a caller that did not ask first would still be caught by its own try, and this is what tells
    // the two apart.
    expect(redis.status).toBe('wait');
  });
});
