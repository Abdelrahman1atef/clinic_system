/**
 * T092 (#600): the two things between a person's decision and a restore request - a preview they must have seen, and a word they must type.
 *
 * The cases are the ways a confirmation is wrong rather than the ways it is right: a token from another backup, another person, another organisation,
 * an expired one, a reused one, and a phrase that was typed wrong. Each has to publish nothing, which is what "impossible to start by accident" means in
 * code.
 */

import { clearConfirmations, confirmedPointInTime, CONFIRMATION_PHRASE, CONFIRMATION_TTL_MS, consumeConfirmation, mintConfirmation } from '../../src/modules/backup/restore-confirmation';

const NOW = new Date('2026-12-25T21:00:00Z');
const ARTIFACT = 'hourly/20261223T100000Z.dump.age';

const minted = () =>
  mintConfirmation({ user_id: 'user-1', organization_id: 'org-1', artifact: ARTIFACT, point_in_time: '2026-12-23T10:00:00.000Z', now: NOW });

const consume = (over: Partial<Parameters<typeof consumeConfirmation>[0]> = {}) =>
  consumeConfirmation({ token: minted().token, phrase: CONFIRMATION_PHRASE, user_id: 'user-1', organization_id: 'org-1', artifact: ARTIFACT, now: NOW, ...over });

beforeEach(() => clearConfirmations());

describe('the confirmation a restore needs', () => {
  it('accepts the phrase it asked for, for the backup it was minted for, and carries its point in time', () => {
    const confirmation = minted();
    expect(confirmation.phrase).toBe('RESTORE');
    expect(confirmation.expires_at).toBe(new Date(NOW.getTime() + CONFIRMATION_TTL_MS).toISOString());
    const verdict = consumeConfirmation({ token: confirmation.token, phrase: 'RESTORE', user_id: 'user-1', organization_id: 'org-1', artifact: ARTIFACT, now: NOW });
    expect(verdict).toEqual({ ok: true });
  });

  it('refuses a phrase that was not typed, and accepts the word in any case', () => {
    for (const phrase of ['', 'RESTOER', 'yes', ' ']) {
      expect(consume({ phrase })).toEqual({ ok: false, reason: 'wrong-phrase' });
    }
    // The phrase is about deliberation, not about the shift key: a person who types "restore" has read the box.
    for (const phrase of ['restore', 'Restore', 'RESTORE']) {
      expect(consume({ phrase })).toEqual({ ok: true });
    }
  });

  it('refuses a token minted for another backup', () => {
    const confirmation = minted();
    const verdict = consumeConfirmation({ token: confirmation.token, phrase: 'RESTORE', user_id: 'user-1', organization_id: 'org-1', artifact: 'hourly/20261220T100000Z.dump.age', now: NOW });
    expect(verdict).toEqual({ ok: false, reason: 'wrong-artifact' });
  });

  it('refuses another person using it, and another organisation', () => {
    expect(consume({ user_id: 'user-2' })).toEqual({ ok: false, reason: 'wrong-user' });
    expect(consume({ organization_id: 'org-2' })).toEqual({ ok: false, reason: 'wrong-organization' });
  });

  it('refuses an expired confirmation', () => {
    const confirmation = minted();
    const later = new Date(NOW.getTime() + CONFIRMATION_TTL_MS + 1);
    const verdict = consumeConfirmation({ token: confirmation.token, phrase: 'RESTORE', user_id: 'user-1', organization_id: 'org-1', artifact: ARTIFACT, now: later });
    expect(verdict).toEqual({ ok: false, reason: 'expired' });
  });

  it('is single use: the second presentation does nothing', () => {
    const confirmation = minted();
    expect(consumeConfirmation({ token: confirmation.token, phrase: 'RESTORE', user_id: 'user-1', organization_id: 'org-1', artifact: ARTIFACT, now: NOW })).toEqual({ ok: true });
    expect(consumeConfirmation({ token: confirmation.token, phrase: 'RESTORE', user_id: 'user-1', organization_id: 'org-1', artifact: ARTIFACT, now: NOW })).toEqual({ ok: false, reason: 'unknown-token' });
  });

  it('refuses a token it never minted', () => {
    expect(consume({ token: 'not-a-token' })).toEqual({ ok: false, reason: 'unknown-token' });
  });

  it('drops expired confirmations as it mints, so a stale tab cannot restore anything', () => {
    const stale = minted();
    mintConfirmation({ user_id: 'user-1', organization_id: 'org-1', artifact: ARTIFACT, point_in_time: '2026-12-23T10:00:00.000Z', now: new Date(NOW.getTime() + CONFIRMATION_TTL_MS + 1) });
    expect(consumeConfirmation({ token: stale.token, phrase: 'RESTORE', user_id: 'user-1', organization_id: 'org-1', artifact: ARTIFACT, now: NOW })).toEqual({ ok: false, reason: 'unknown-token' });
  });

  it('remembers the point in time the person agreed to, not the one read again later', () => {
    const confirmation = minted();
    expect(confirmedPointInTime(confirmation.token)).toBe('2026-12-23T10:00:00.000Z');
    expect(confirmedPointInTime('nope')).toBeNull();
  });
});
