import { addDays, dateInZone } from '../../src/shared/time';
import { storyDays } from '../../src/shared/demo-days';
import { slotOf } from '../../src/cli/demo-clinic';

/**
 * The demo seed's days, asserted as an invariant rather than by running the seed at the hour that used to break it.
 *
 * The seed books a story on a later day and checks in there, and both the check-in and the desk-payment gate compare
 * that day with the day the clinic is living in. If the two are ever equal, a clinic that collects at the desk parks
 * the appointment in `awaiting_payment` and the visit opened on it is refused (`errors.appointment_not_ready`) — which
 * is what made `tests/isolation/route-sweep.test.ts` red in every run that started between 21:00Z and midnight, and
 * green in every run outside it. These cases run at any hour.
 *
 * `slotOf` is the function that actually books, so the booking day is asserted through it rather than through the pair
 * `storyDays` returns.
 */
describe('the demo seed books the clinic\'s tomorrow, never its today', () => {
  const ZONE = 'Asia/Riyadh';
  const DOCTORS = ['d1', 'd2'];

  it('never books the day the clinic is living in, at any hour of the UTC day', () => {
    for (let hour = 0; hour < 24; hour += 1) {
      for (const minute of [0, 30, 59]) {
        const instant = new Date(Date.UTC(2026, 11, 14, hour, minute, 0));
        const { today } = storyDays(instant, ZONE);
        // The clinic's day is the one the services compare against.
        expect(today).toBe(dateInZone(instant, ZONE));
        // And what the seed actually books on, through the function that books it.
        const { bookingDate } = slotOf(0, DOCTORS, today);
        expect({ hour, minute, booksToday: bookingDate === today }).toEqual({ hour, minute, booksToday: false });
        expect(bookingDate).toBe(addDays(today, 1));
      }
    }
  });

  it('books a later day than today once a day\'s slots are spent', () => {
    const { today } = storyDays(new Date('2026-12-14T22:00:00Z'), ZONE);
    const slotsPerDay = 14 * DOCTORS.length;
    expect(slotOf(slotsPerDay, DOCTORS, today).bookingDate).toBe(addDays(today, 2));
  });

  it('takes the clinic\'s day after the clinic has crossed midnight while UTC has not', () => {
    // 22:00Z on 14 December is 01:00 on 15 December in Riyadh: the window the seed used to get wrong.
    const instant = new Date('2026-12-14T22:00:00Z');
    expect(storyDays(instant, ZONE).today).toBe('2026-12-15');
    expect(storyDays(instant, 'UTC').today).toBe('2026-12-14');
  });

  it('crosses the clinic\'s year boundary the same way', () => {
    const instant = new Date('2026-12-31T22:30:00Z');
    expect(storyDays(instant, ZONE)).toEqual({ today: '2027-01-01', booked: '2027-01-02' });
  });
});
