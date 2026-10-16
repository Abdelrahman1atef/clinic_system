import type { MessageTrigger } from '../../api/communication';

/** 028 (§25 P33): the sub-feature each automatic trigger belongs to — mirror of the server's `TRIGGER_FEATURE`. */
const BASIC = 'core.communication.automations.basic';
const ALL = 'core.communication.automations.all';

export const TRIGGER_FEATURE: Readonly<Record<MessageTrigger, string>> = {
  appointment_confirmation: BASIC,
  appointment_reminder_24h: BASIC,
  appointment_reminder_2h: BASIC,
  invoice_issued: ALL,
  invoice_overdue: ALL,
  follow_up_due: ALL,
};
