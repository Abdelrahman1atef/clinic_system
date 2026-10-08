import { logger } from '../config/logger';

/**
 * 023 research R6 (MVP v1.18 §13 rule 23): a seam between the appointment module and the modules that react to what
 * happened to an appointment (the notification module registers here), without the appointment module importing
 * them. `appointment.service.ts` emits after its write is committed; a listener can never fail or slow the request —
 * its errors are logged and swallowed. Listeners register by a side-effect import in their `*.routes.ts`.
 */

export type AppointmentEventKind = 'created' | 'rescheduled' | 'cancelled' | 'updated';

/** The appointment as it was before a reschedule (the cancelled one) or before a PUT changed its time or provider. */
export interface AppointmentEventPrevious {
  id: string;
  date: string;
  start_time: string;
  provider_id: string;
}

export interface AppointmentEvent {
  kind: AppointmentEventKind;
  id: string;
  organization_id: string;
  branch_id: string;
  patient_id: string;
  provider_id: string;
  /** `YYYY-MM-DD` */
  date: string;
  /** `HH:mm` */
  start_time: string;
  status: string;
  /** The user who made the change. */
  actor_id: string;
  previous?: AppointmentEventPrevious;
}

export type AppointmentListener = (event: AppointmentEvent) => void | Promise<void>;

const listeners: AppointmentListener[] = [];

/** Adds a listener (once — registering the same function again is a no-op); returns a function that removes it. */
export const registerAppointmentListener = (listener: AppointmentListener): (() => void) => {
  if (!listeners.includes(listener)) listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  };
};

/**
 * Runs every listener in registration order. Never rejects: a failing listener is logged and the next one still
 * runs. Callers in a request path use `void emitAppointmentEvent(…)`; tests await it.
 */
export const emitAppointmentEvent = async (event: AppointmentEvent): Promise<void> => {
  for (const listener of [...listeners]) {
    try {
      await listener(event);
    } catch (err) {
      logger.error('Appointment event listener failed', { kind: event.kind, appointment_id: event.id, error: (err as Error).message });
    }
  }
};

/** Tests only: forget every listener. */
export const resetAppointmentListeners = (): void => {
  listeners.length = 0;
};
