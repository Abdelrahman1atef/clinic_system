import { logger } from '../config/logger';

/**
 * 023 (MVP v1.18 §13 rule 23 (b), research R11): a seam between the send worker (message module) and the module that
 * tells a sender their manual message finally failed (the notification module, T036, registers here) — so the message
 * module never imports the notification module and the notification module imports none of the communication modules
 * (research R1). Emitted once, after a manual message reached `failed` (a permanent error, an invalid recipient, or
 * the last attempt — or, for WhatsApp, a `failed` delivery report from the provider, `modules/webhook`); never for
 * automatic messages, never for a skip. A listener can never fail the worker: its errors are logged and swallowed.
 * Modelled on `shared/appointment-events.ts`.
 */

export interface MessageFailureEvent {
  message_id: string;
  organization_id: string;
  branch_id: string;
  patient_id: string;
  /** For the notification text (`{{patient}}`). */
  patient: { id: string; name: string; name_ar: string | null; patient_number: string };
  channel: 'whatsapp' | 'sms' | 'email';
  /** The user who sent it — the one to tell. */
  sent_by: string;
  /** The stored reason (`message.fail.<reason>`, optionally followed by the provider's text). */
  error_message: string;
  failed_at: Date;
}

export type MessageFailureListener = (event: MessageFailureEvent) => void | Promise<void>;

const listeners: MessageFailureListener[] = [];

/** Adds a listener (once — registering the same function again is a no-op); returns a function that removes it. */
export const registerMessageFailureListener = (listener: MessageFailureListener): (() => void) => {
  if (!listeners.includes(listener)) listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  };
};

/** Runs every listener in registration order; never rejects (a failing listener is logged, the next still runs). */
export const emitMessageFailure = async (event: MessageFailureEvent): Promise<void> => {
  for (const listener of [...listeners]) {
    try {
      await listener(event);
    } catch (err) {
      logger.error('Message failure listener failed', { message_id: event.message_id, error: (err as Error).message });
    }
  }
};

/** Tests only: forget every listener. */
export const resetMessageFailureListeners = (): void => {
  listeners.length = 0;
};
