import { MessageStatus } from '@prisma/client';
import { MESSAGE_STATUSES, MESSAGE_TRANSITIONS, canMove, isResendable, type MessageStatusName } from '../../src/shared/message-status';

/** data-model.md *Message state machine* (MVP v1.18 §18) — the only moves a message may make. */
const ALLOWED = new Set([
  'queued>sent',
  'queued>failed',
  'queued>skipped',
  'sent>delivered',
  'sent>read',
  'sent>failed',
  'delivered>read',
  'delivered>failed',
]);

const PAIRS: [MessageStatusName, MessageStatusName][] = MESSAGE_STATUSES.flatMap((from) => MESSAGE_STATUSES.map((to) => [from, to] as [MessageStatusName, MessageStatusName]));

/** Constitution IX: a state machine is tested over every pair. */
describe('message status transitions (023 T006)', () => {
  it('knows exactly the statuses of the Prisma enum', () => {
    expect([...MESSAGE_STATUSES].sort()).toEqual(Object.values(MessageStatus).sort());
    expect(Object.keys(MESSAGE_TRANSITIONS).sort()).toEqual([...MESSAGE_STATUSES].sort());
  });

  it('covers all 36 pairs', () => {
    expect(PAIRS).toHaveLength(36);
  });

  it.each(PAIRS)('%s → %s', (from, to) => {
    expect(canMove(from, to)).toBe(ALLOWED.has(`${from}>${to}`));
  });

  it('never leaves read, failed or skipped, and never stays in place', () => {
    for (const status of MESSAGE_STATUSES) expect(canMove(status, status)).toBe(false);
    for (const final of ['read', 'failed', 'skipped'] as const) expect(MESSAGE_TRANSITIONS[final]).toEqual([]);
  });

  it('refuses an unknown status instead of throwing', () => {
    expect(canMove('archived' as MessageStatusName, 'sent')).toBe(false);
  });

  it('offers *Resend* for failed and skipped messages only (rule 18)', () => {
    expect(MESSAGE_STATUSES.filter(isResendable)).toEqual(['failed', 'skipped']);
  });
});
