import i18next from '../../src/config/i18n';
import { STOP_BUTTON_PAYLOADS, STOP_WORDS, isStopButton, isStopReply, normaliseReply, optOutLineKey } from '../../src/shared/marketing';

/** 024 T005 (research R11; MVP v1.19 §14 rules 16 and 20): stop replies, stop buttons and the opt-out line. */
describe('marketing opt-out rules', () => {
  // E1 (audit MSG-08, decision D7): the list is the owner's, spelled out.
  it('lists the stop words of rule 20 / D7 and the stop buttons', () => {
    expect(STOP_WORDS).toEqual(['stop', 'unsubscribe', 'cancel', 'end', 'quit', 'opt out', 'إيقاف', 'ايقاف', 'توقف', 'الغاء', 'إلغاء', 'الغاء الاشتراك']);
    expect(STOP_BUTTON_PAYLOADS).toEqual(['STOP', 'Stop promotions', 'إيقاف العروض', 'إيقاف الرسائل الترويجية']);
  });

  it.each([
    'stop', ' STOP ', 'Stop', 'STOP\n', 'STOP.', 'Stop!', '"stop"', 'stop 🛑', '  stop...  ', 'Unsubscribe', 'UNSUBSCRIBE.', 'cancel', 'End', 'QUIT', 'opt out', 'Opt-Out', 'OPT   OUT',
    'إيقاف', 'ايقاف', ' إيقاف ', 'إِيقاف', 'أيقاف', 'إيقاف.', 'توقف', 'توقّف', 'توقف!', 'الغاء', 'إلغاء', 'إلغاء.', 'الغاء الاشتراك', 'إلغاء الاشتراك', 'الغاء  الاشتراك؟',
  ])('stops on %j', (text) => {
    expect(isStopReply(text)).toBe(true);
  });

  it.each(['stop it', 'please stop', 'stopp', 'please cancel', 'cancel my appointment', 'إيقاف العروض', 'لا', '', '   ', '...', '🛑', 'stop and go', 'أريد الغاء الموعد'])(
    'does not stop on %j (the whole text must be a stop word)',
    (text) => {
      expect(isStopReply(text)).toBe(false);
    }
  );

  it('normalises case, spaces, Arabic letter forms, diacritics, punctuation and emoji', () => {
    expect(normaliseReply('  STOP!!  ')).toBe('stop');
    expect(normaliseReply('إِلغاء.')).toBe('الغاء');
    expect(normaliseReply('Opt-Out 🛑')).toBe('opt out');
    expect(normaliseReply('')).toBe('');
  });

  it('ignores anything that is not text', () => {
    for (const value of [null, undefined, 1, true, {}, ['stop']]) expect(isStopReply(value)).toBe(false);
  });

  it('recognises the stop button payloads ignoring case, spaces and punctuation, and nothing else', () => {
    for (const payload of ['STOP', 'Stop', 'stop', 'Stop promotions', 'STOP PROMOTIONS', ' stop  promotions ', 'Stop promotions.', 'إيقاف العروض', 'ايقاف العروض!', 'إيقاف الرسائل الترويجية'])
      expect(isStopButton(payload)).toBe(true);
    for (const payload of ['Book now', 'promotions', '', 'Stop the promotions', 'حجز موعد', null, undefined, 1]) expect(isStopButton(payload)).toBe(false);
  });

  // E1: CANCEL / END / إلغاء are stop words, and in a clinic they often mean "cancel my appointment" - the confirmation says only promotions stopped.
  it('words the opt-out confirmation in both languages: promotions stopped, appointment and care messages continue, contact the clinic to change or cancel one', () => {
    for (const lng of ['en', 'ar'] as const) {
      const t = i18next.getFixedT(lng);
      const generic = t('campaign.opt_out_confirmed');
      const named = t('campaign.opt_out_confirmed_clinic', { clinic: 'Smile Clinic', interpolation: { escapeValue: false } });
      for (const key of ['campaign.opt_out_confirmed', 'campaign.opt_out_confirmed_clinic']) expect(t(key)).not.toBe(key);
      expect(named).toContain('Smile Clinic');
      expect(generic).not.toContain('{{');
      const expected = lng === 'en' ? ['Promotional messages', 'appointment and care messages continue', 'change or cancel an appointment', 'contact the clinic'] : ['الرسائل الترويجية', 'تستمر رسائل المواعيد والرعاية', 'لتعديل موعد أو إلغائه', 'التواصل مع العيادة'];
      for (const text of [generic, named]) for (const phrase of expected) expect(text).toContain(phrase);
    }
  });

  it('picks the opt-out line by channel, with the clinic-name variant when the branch has no phone', () => {
    expect(optOutLineKey('whatsapp', true)).toBe('campaign.opt_out.whatsapp');
    expect(optOutLineKey('whatsapp', false)).toBe('campaign.opt_out.whatsapp');
    expect(optOutLineKey('sms', true)).toBe('campaign.opt_out.sms');
    expect(optOutLineKey('sms', false)).toBe('campaign.opt_out.sms_no_phone');
    expect(optOutLineKey('email', true)).toBe('campaign.opt_out.email');
    expect(optOutLineKey('email', false)).toBe('campaign.opt_out.email_no_phone');
  });

  it('has every opt-out line in both languages, with the phone or the clinic filled in', () => {
    for (const lng of ['en', 'ar'] as const) {
      const t = i18next.getFixedT(lng);
      const whatsapp = t(optOutLineKey('whatsapp', true));
      expect(whatsapp).not.toBe(optOutLineKey('whatsapp', true));
      // The reply word the line asks for is one the webhook accepts.
      expect(STOP_WORDS.some((word) => whatsapp.toLowerCase().includes(word))).toBe(true);
      for (const channel of ['sms', 'email'] as const) {
        expect(t(optOutLineKey(channel, true), { phone: '+966112345678' })).toContain('+966112345678');
        expect(t(optOutLineKey(channel, false), { clinic: 'Smile Clinic' })).toContain('Smile Clinic');
      }
    }
  });
});
