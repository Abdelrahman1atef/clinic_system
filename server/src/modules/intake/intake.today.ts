/**
 * 021 research R10 (MVP v1.16 §8 rule 18): the Today board's `has_intake` flag — whether the appointment carries an
 * intake (feature 020), registered as a board card field (module import = registration). Only the flag: the values
 * stay behind the intake routes and their own permission.
 */
import { registerTodayCardField } from '../appointment/appointment.today';
import { appointmentIdsWithIntake } from './intake.service';

registerTodayCardField({
  key: 'has_intake',
  fallback: false,
  load: async (appointments) => {
    const withIntake = await appointmentIdsWithIntake(appointments.map((a) => a.id));
    return new Map([...withIntake].map((id) => [id, true]));
  },
});
