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

/**
 * The day a story's booking has to move to when the clinic's own midnight has passed under the seed, or `null` when the
 * booking is still ahead of the clinic's day.
 *
 * The seed reads its `today` once and books every story on the next day; `appointmentService.transition` and
 * `invoiceService.checkInPaymentDue` compare that booked date with the clinic's day read **at the moment they run**, not with
 * the seed's snapshot. A seed still running when the clinic's midnight passes therefore finds that its "tomorrow" has become
 * the clinic's today: the check-in takes the pay-first path, the appointment is left in `awaiting_payment`, and the visit
 * opened on it is refused with `errors.appointment_not_ready`. A seed takes minutes (the `full` size paces its messages), so
 * this is not a narrow race: it happened at 22:00:00Z on 2026-12-18, one second into the clinic's 19th, in a shard that had
 * been seeding since 21:42Z.
 *
 * Asking here, with the clinic's day read live, is the point: the answer is the same clock the services use. A day after the
 * clinic's today is always clear of it, whatever hour the seed runs at.
 */
export const keepBookingAhead = (bookedDay: string, clinicToday: string): string | null =>
  bookedDay > clinicToday ? null : addDays(clinicToday, 1);
