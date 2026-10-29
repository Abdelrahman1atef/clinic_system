import en from '../../src/config/locales/en/translation.json';
import ar from '../../src/config/locales/ar/translation.json';
import { msg } from '../setup/i18n';

const values = (obj: unknown): string[] =>
  typeof obj === 'string' ? [obj] : obj && typeof obj === 'object' ? Object.values(obj).flatMap(values) : [];

const WAITLIST_KEYS = ['errors.waitlist_not_found', 'errors.waitlist_not_bookable', 'messages.waitlist_added', 'messages.waitlist_updated', 'messages.waitlist_removed'];

/**
 * 048 (MVP v1.46 §8 rule 18; owner decision D4 of 2026-10-28): in Arabic the day's queue is «قائمة الانتظار» and the
 * appointment waitlist «قائمة انتظار الحجز» — the server's messages too, so the two never share a name again (the
 * 2026-10-19 clash, reception note N2). English is unchanged.
 */
describe('Arabic names of the waiting room and the waitlist (048)', () => {
  it('no Arabic message says «غرفة الانتظار» any more', () => {
    expect(values(ar).filter((v) => v.includes('غرفة الانتظار'))).toEqual([]);
  });

  it('every waitlist message names the appointment waitlist «قائمة انتظار الحجز»', () => {
    for (const key of WAITLIST_KEYS) expect(msg(key, 'ar')).toContain('قائمة انتظار الحجز');
  });

  it('the day-queue messages name «قائمة الانتظار»', () => {
    for (const key of ['messages.appointment_awaiting_payment', 'fields.checkin_payment_required', 'appointment.payment_required', 'appointment.admitted_paid', 'appointment.not_callable', 'encounter.walk_in_payment_required']) {
      expect(msg(key, 'ar')).toContain('قائمة الانتظار');
    }
  });

  it('keeps the English wording', () => {
    expect(msg('messages.waitlist_added', 'en')).toBe('Added to the waitlist');
    expect(values(en).some((v) => v.includes('waiting room'))).toBe(true);
  });
});
