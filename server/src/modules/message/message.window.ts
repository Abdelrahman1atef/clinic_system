import { addDays, startOfDayInZone, toMinutes, zonedDateTime } from '../../shared/time';

/**
 * E1 (audit MSG-03): the send windows, re-checked by the worker at sending time. An automatic message is created only inside the clinic's message
 * window and a campaign message is released only inside the marketing window - but a backlog (an outage, a retry) can reach the provider
 * hours later, at night. The worker therefore asks again: inside the window it sends; outside it the job waits until the window opens.
 */
export interface WindowSettings {
  timezone: string;
  message_window_start: string;
  message_window_end: string;
  marketing_window_start: string;
  marketing_window_end: string;
}

/** The window that governs a message: marketing for a campaign message, the message window for an automatic one, none for a staff message. */
export const windowOf = (message: { campaign_id: string | null; trigger: string | null }, org: WindowSettings): { start: string; end: string } | null => {
  if (message.campaign_id !== null) return { start: org.marketing_window_start, end: org.marketing_window_end };
  if (message.trigger !== null) return { start: org.message_window_start, end: org.message_window_end };
  return null;
};

/** `null` while `now` (the clinic's local time) is inside [start, end); otherwise the instant the window next opens. */
export const nextOpening = (now: Date, timezone: string, window: { start: string; end: string }): Date | null => {
  const { date, minutes } = zonedDateTime(now, timezone);
  if (minutes >= toMinutes(window.start) && minutes < toMinutes(window.end)) return null;
  const opensAt = (day: string) => new Date(startOfDayInZone(day, timezone).getTime() + toMinutes(window.start) * 60_000);
  const today = opensAt(date);
  return today.getTime() > now.getTime() ? today : opensAt(addDays(date, 1));
};
