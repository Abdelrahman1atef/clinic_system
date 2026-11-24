import { logEvent } from './log/events';

/** 072 (§13 rule 23): staff alerts for committed operational changes. */
export type ActivityKind =
  | 'scheduled' | 'confirmed' | 'awaiting_payment' | 'checked_in' | 'in_progress' | 'completed'
  | 'cancelled' | 'no_show'
  | 'visit_started' | 'visit_completed' | 'visit_cancelled' | 'visit_reopened' | 'payment' | 'refund';

export interface VisitActivity {
  kind: ActivityKind;
  organization_id: string;
  branch_id: string;
  patient_id: string;
  provider_id: string | null;
  actor_id: string;
  appointment_id?: string | null;
  day?: string;
  event_key?: string;
}

let listener: ((event: VisitActivity) => Promise<void>) | undefined;

export const registerVisitActivity = (next: typeof listener) => { listener = next; };

export const announceVisitActivity = async (event: VisitActivity): Promise<void> => {
  try {
    await listener?.(event);
  } catch {
    logEvent('visit_activity.notification_failed', {});
  }
};
