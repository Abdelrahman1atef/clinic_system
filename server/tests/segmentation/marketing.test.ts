import i18next from '../../src/config/i18n';
import { STOP_BUTTON_PAYLOADS, STOP_WORDS, isStopButton, isStopReply, optOutLineKey } from '../../src/shared/marketing';

/** 024 T005 (research R11; MVP v1.19 §14 rules 16 and 20): stop replies, stop buttons and the opt-out line. */
describe('marketing opt-out rules', () => {
  it('lists the stop words of rule 20', () => {
    expect(STOP_WORDS).toEqual(['stop', 'إيقاف', 'ايقاف']);
    expect(STOP_BUTTON_PAYLOADS).toEqual(['STOP', 'Stop promotions']);
  });

  it.each(['stop', ' STOP ', 'Stop', 'STOP\n', 'إيقاف', 'ايقاف', ' إيقاف ', 'إِيقاف', 'أيقاف'])('stops on %j', (text) => {
    expect(isStopReply(text)).toBe(true);
  });

  it.each(['cancel', 'stop it', 'please stop', 'STOP.', 'stopp', 'إيقاف العروض', 'لا', '', '   ', 'unsubscribe'])('does not stop on %j', (text) => {
    expect(isStopReply(text)).toBe(false);
  });

  it('ignores anything that is not text', () => {
    for (const value of [null, undefined, 1, true, {}, ['stop']]) expect(isStopReply(value)).toBe(false);
  });

  it('recognises the stop button payloads ignoring case and spaces, and nothing else', () => {
    for (const payload of ['STOP', 'Stop', 'stop', 'Stop promotions', 'STOP PROMOTIONS', ' stop  promotions ']) expect(isStopButton(payload)).toBe(true);
    for (const payload of ['Book now', 'promotions', '', 'Stop the promotions', null, undefined, 1]) expect(isStopButton(payload)).toBe(false);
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
