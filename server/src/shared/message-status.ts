/**
 * 023 (MVP v1.18 §18 *Message transitions*, data-model.md *Message state machine*): which status a message may move
 * to. The send worker (queued → sent / failed / skipped) and the WhatsApp delivery reports (sent → delivered → read,
 * a later `failed`) both ask `canMove`; anything else — leaving read / failed / skipped, or going backwards — is
 * refused. *Resend* never moves a message: it creates a new one. Pure, no I/O.
 */

export const MESSAGE_STATUSES = ['queued', 'sent', 'delivered', 'read', 'failed', 'skipped'] as const;
export type MessageStatusName = (typeof MESSAGE_STATUSES)[number];

export const MESSAGE_TRANSITIONS: Readonly<Record<MessageStatusName, readonly MessageStatusName[]>> = {
  queued: ['sent', 'failed', 'skipped'],
  sent: ['delivered', 'read', 'failed'],
  delivered: ['read', 'failed'],
  read: [],
  failed: [],
  skipped: [],
};

export const canMove = (from: MessageStatusName, to: MessageStatusName): boolean =>
  MESSAGE_TRANSITIONS[from]?.includes(to) ?? false;

/** Rule 18: *Resend* is offered for a failed or skipped message only. */
export const isResendable = (status: MessageStatusName): boolean => status === 'failed' || status === 'skipped';
