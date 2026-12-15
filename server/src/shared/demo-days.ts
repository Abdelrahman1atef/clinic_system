import { addDays, dateInZone } from './time';

/**
 * 033 (T014): the days a demo story is built on, taken from the clinic's own zone.
 *
 * The showcase books each story on a later day and checks in there, then moves it onto `today` afterwards. Both the
 * check-in (`appointmentService.transition`) and the desk-payment gate (`invoiceService.checkInPaymentDue`) compare the
 * booked date with the day the clinic is living in, so `booked` must never be that day: if it is, a clinic that collects
 * at the desk parks the appointment in `awaiting_payment` and the visit opened on it is refused with
 * `errors.appointment_not_ready`.
 *
 * Taking `today` from UTC instead broke exactly that, for the three hours a day when the clinic's date has already
 * rolled over and UTC's has not (21:00-24:00 UTC for Asia/Riyadh). See the route-sweep seeding failure of 2026-12-14.
 */
export const storyDays = (instant: Date, timezone: string): { today: string; booked: string } => {
  const today = dateInZone(instant, timezone);
  return { today, booked: addDays(today, 1) };
};
