import {
  SUPPORT_SESSION_STATUSES,
  SUPPORT_SESSION_TRANSITIONS,
  canMoveSupportSession,
  isLive,
  PENDING_EXPIRY_MINUTES,
  type SupportSessionStatusName,
} from '../../src/shared/support-session-status';

/** 028 T072 (MVP v1.23 section 25 P45, data-model.md *Support session*): the transition table, row by row. */
const ALLOWED: [SupportSessionStatusName, SupportSessionStatusName][] = [
  ['pending', 'active'],
  ['pending', 'declined'],
  ['pending', 'expired'],
  ['active', 'ended'],
];

describe('support session transitions', () => {
  it.each(ALLOWED)('%s -> %s is allowed', (from, to) => {
    expect(canMoveSupportSession(from, to)).toBe(true);
  });

  it('refuses every other pair (including staying put)', () => {
    for (const from of SUPPORT_SESSION_STATUSES) {
      for (const to of SUPPORT_SESSION_STATUSES) {
        const expected = ALLOWED.some(([a, b]) => a === from && b === to);
        expect(canMoveSupportSession(from, to)).toBe(expected);
      }
    }
  });

  it('has no way out of declined, expired and ended', () => {
    for (const final of ['declined', 'expired', 'ended'] as const) expect(SUPPORT_SESSION_TRANSITIONS[final]).toEqual([]);
  });

  it('knows which sessions are still live and how long a request may wait', () => {
    expect(isLive('pending')).toBe(true);
    expect(isLive('active')).toBe(true);
    expect(isLive('ended')).toBe(false);
    expect(PENDING_EXPIRY_MINUTES).toBe(30);
  });
});
