import {
  checkAuthority,
  promotionRefusal,
  readAuthority,
  writes,
  type AuthorityLookup,
  type AuthoritySource,
} from '../../src/shared/installation-state/promotion-authority';

/**
 * T132 (079 WP-04): the promotion epoch, as a rule.
 *
 * These cases exist to make the rule falsifiable without a database, a workstation or a second host - the shape `installation-state.rules.ts`
 * uses for the recovery freeze. What they cannot prove is that the record they are fed comes from somewhere a returning host cannot rewrite
 * locally; that is `AuthoritySource`, and it is open under OD-33 on purpose.
 */

const source = (lookup: AuthorityLookup): AuthoritySource => async () => lookup;

describe('the promotion epoch decides whether this host may write', () => {
  it('lets the current host write, and refuses one that is behind, in the same run', async () => {
    // The pair is the point. A guard that refuses everything passes the second assertion alone, and a guard that refuses nothing passes the
    // first alone; only both, side by side, say the comparison is doing the work.
    const current = await checkAuthority(5, source({ kind: 'answered', epoch: 5 }), 'POST');
    const behind = await checkAuthority(4, source({ kind: 'answered', epoch: 5 }), 'POST');

    expect(current).toBeNull();
    expect(behind).not.toBeNull();
    expect(behind?.code).toBe('errors.promotion_behind');
  });

  it('names both numbers in the sentence a person reads, and says what restores the machine', async () => {
    const refusal = promotionRefusal(readAuthority(4, { kind: 'answered', epoch: 7 }), 'POST');
    expect(refusal?.status).toBe(503);
    expect(refusal?.sentence).toContain('move number 4');
    expect(refusal?.sentence).toContain('moved 7 times');
    expect(refusal?.sentence).toContain('restore the clinic onto it from its most recent backup and activate it');
  });

  it('refuses a host that is ahead of the clinic as well as one that is behind', async () => {
    // Ahead cannot be read as "current, and the record is stale": the host holding a number the clinic has never reached cannot tell the
    // difference between a promotion it has not seen and a copy that should not exist.
    const ahead = await checkAuthority(6, source({ kind: 'answered', epoch: 5 }), 'POST');
    expect(ahead?.code).toBe('errors.promotion_ahead');
    expect(ahead?.sentence).toContain('move number 6');
    expect(ahead?.sentence).toContain('moved 5 times');
  });

  it('refuses writes when the record cannot be read, and says that is not a statement of currency', async () => {
    // §19.6 (master-plan-r3.md:1873): "If isolation is uncertain, offer isolated read-only recovery and escalate." A failed lookup is
    // uncertainty, not evidence.
    const unreadable = await checkAuthority(5, source({ kind: 'failed', detail: 'the platform did not answer' }), 'POST');
    expect(unreadable?.code).toBe('errors.promotion_authority_unreadable');
    expect(unreadable?.sentence).toContain('This is not a statement that this computer is current');
  });

  it('treats a source that throws as unreadable rather than as a fault that escapes', async () => {
    const throwing: AuthoritySource = async () => {
      throw new Error('ECONNREFUSED');
    };
    const refusal = await checkAuthority(5, throwing, 'POST');
    expect(refusal?.code).toBe('errors.promotion_authority_unreadable');
  });

  it('never refuses a read, whichever way the comparison went', () => {
    for (const reading of [
      { kind: 'behind', heldEpoch: 4, clinicEpoch: 5 },
      { kind: 'ahead', heldEpoch: 6, clinicEpoch: 5 },
      { kind: 'unreadable', detail: 'no answer' },
    ] as const) {
      expect(promotionRefusal(reading, 'GET')).toBeNull();
      expect(promotionRefusal(reading, 'HEAD')).toBeNull();
      expect(promotionRefusal(reading, 'OPTIONS')).toBeNull();
    }
  });

  it('treats an unknown verb as a write', () => {
    expect(writes('POST')).toBe(true);
    expect(writes('PATCH')).toBe(true);
    expect(writes('PROPFIND')).toBe(true);
    expect(writes('get')).toBe(false);
  });

  it('asks the source on every call, so a demotion lands on the next write and not after a cache expires', async () => {
    // The case a memoised seam fails. The source answers 4, then 5; the first write is allowed and the second - immediately, with no sleep and
    // no expiry between them - is refused. `installation-state.repository.ts` holds the state for 30 seconds (CACHE_MS), and an authority read
    // through that cache would give a demoted host half a minute of writes after its own demotion, which is the failure this rule exists for.
    const answers: AuthorityLookup[] = [{ kind: 'answered', epoch: 4 }, { kind: 'answered', epoch: 5 }];
    let asked = 0;
    const moving: AuthoritySource = async () => answers[Math.min(asked++, answers.length - 1)];

    expect(await checkAuthority(4, moving, 'POST')).toBeNull();
    const afterTheMove = await checkAuthority(4, moving, 'POST');

    expect(asked).toBe(2);
    expect(afterTheMove?.code).toBe('errors.promotion_behind');
  });

  it('says in the refusal that this host is not writing, not that the other one is stopped', async () => {
    // §19.5 (master-plan-r3.md:1866): "Where the previous host cannot be contacted, avoid claiming immediate remote fencing." The refusal is a
    // statement about this host, and the sentence has to keep it that way.
    for (const reading of [
      { kind: 'behind', heldEpoch: 4, clinicEpoch: 5 },
      { kind: 'ahead', heldEpoch: 6, clinicEpoch: 5 },
      { kind: 'unreadable', detail: 'no answer' },
    ] as const) {
      const refusal = promotionRefusal(reading, 'POST');
      expect(refusal?.sentence).toContain('does not say the other computer has been stopped');
    }
  });
});
