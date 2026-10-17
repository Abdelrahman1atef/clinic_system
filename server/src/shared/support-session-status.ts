/**
 * 028 (MVP v1.23 section 25 P45-P48, data-model.md *Support session*): which status a support session may move to. Every
 * move is a conditional update (`WHERE status = <from>`), so an Owner's decision, the operator's end and the expiry sweep
 * can never both move the same row; this table says which moves exist at all. Pure, no I/O.
 *
 * pending -> active (an Owner approved) | declined (an Owner said no) | expired (nobody answered within 30 minutes);
 * active -> ended (the operator, an Owner, the clock, the setting, the operator's sign-out or change, or the target's
 * deactivation). Declined, expired and ended are final.
 */
export const SUPPORT_SESSION_STATUSES = ['pending', 'active', 'declined', 'expired', 'ended'] as const;
export type SupportSessionStatusName = (typeof SUPPORT_SESSION_STATUSES)[number];

export const SUPPORT_SESSION_TRANSITIONS: Readonly<Record<SupportSessionStatusName, readonly SupportSessionStatusName[]>> = {
  pending: ['active', 'declined', 'expired'],
  active: ['ended'],
  declined: [],
  expired: [],
  ended: [],
};

export const canMoveSupportSession = (from: SupportSessionStatusName, to: SupportSessionStatusName): boolean =>
  SUPPORT_SESSION_TRANSITIONS[from]?.includes(to) ?? false;

/** Not yet final: waiting for an Owner, or in progress. */
export const isLive = (status: SupportSessionStatusName): boolean => status === 'pending' || status === 'active';

/** P45: an unanswered request expires after this many minutes. */
export const PENDING_EXPIRY_MINUTES = 30;
