import i18next from '../../src/config/i18n';
import { msg } from '../setup/i18n';

const t = (key: string, lng: 'en' | 'ar', params: Record<string, unknown> = {}) => i18next.t(key, { lng, ...params });

/** 023 T011: the communication texts render through the server's i18next (nesting and Arabic plural forms). */
describe('communication locale texts', () => {
  it('names the channel inside an error, in each language ($t nesting)', () => {
    expect(t('message.opted_out', 'en', { channel: 'whatsapp' })).toBe('The patient has opted out of messages by WhatsApp');
    expect(t('message.opted_out', 'ar', { channel: 'sms' })).toBe('لا يرغب المريض في استلام الرسائل عبر الرسائل النصية');
    expect(t('message.recipient_missing', 'en', { channel: 'email' })).toBe('The patient has no e-mail address recorded');
    expect(t('notification.message_failed.body', 'ar', { channel: 'whatsapp', patient: 'سارة' })).toBe('تعذّر إرسال رسالتك إلى سارة عبر واتساب');
  });

  it('words the daily summary with every Arabic plural form and the English ones', () => {
    const ar = (count: number) => t('notification.failed_summary.body', 'ar', { count, date: 'الخميس، 8 أكتوبر 2026' });
    expect(ar(1)).toBe('تعذّر إرسال رسالة تلقائية واحدة يوم الخميس، 8 أكتوبر 2026');
    expect(ar(2)).toBe('تعذّر إرسال رسالتين تلقائيتين يوم الخميس، 8 أكتوبر 2026');
    expect(ar(3)).toBe('تعذّر إرسال 3 رسائل تلقائية يوم الخميس، 8 أكتوبر 2026');
    expect(ar(11)).toBe('تعذّر إرسال 11 رسالة تلقائية يوم الخميس، 8 أكتوبر 2026');
    expect(ar(100)).toBe('تعذّر إرسال 100 رسالة تلقائية يوم الخميس، 8 أكتوبر 2026');
    expect(t('notification.failed_summary.body', 'en', { count: 1, date: 'Thursday, 8 October 2026' })).toBe('1 automatic message could not be sent on Thursday, 8 October 2026');
    expect(t('notification.failed_summary.body', 'en', { count: 4, date: 'Thursday, 8 October 2026' })).toBe('4 automatic messages could not be sent on Thursday, 8 October 2026');
  });

  it('has the skip and failure reason keys of data-model.md in both languages', () => {
    for (const key of [
      'message.skip.opted_out', 'message.skip.no_recipient', 'message.skip.no_template', 'message.skip.patient_inactive',
      'message.fail.invalid_recipient', 'message.fail.provider', 'message.fail.channel_unavailable',
    ]) {
      expect(msg(key, 'en')).toBeTruthy();
      expect(msg(key, 'ar')).toBeTruthy();
    }
  });

  it('has the refusal keys of contracts/endpoints.md in both languages', () => {
    for (const key of [
      'message.opted_out', 'message.placeholder_unfilled', 'message.body_too_long', 'message.recipient_missing', 'message.recipient_invalid',
      'message.template_inactive', 'message.template_channel_mismatch', 'message.patient_inactive', 'message.rate_limited_user',
      'message.rate_limited_patient', 'message.not_resendable', 'message.not_own_patient', 'message_template.placeholder_unknown',
      'message_template.placeholder_not_allowed', 'message_template.in_use', 'communication.offset_fixed',
    ]) {
      expect(msg(key, 'en')).toBeTruthy();
      expect(msg(key, 'ar')).toBeTruthy();
    }
  });

  it('titles and words each appointment notification with the user, patient, date and time', () => {
    for (const kind of ['created', 'rescheduled', 'cancelled', 'updated']) {
      for (const lng of ['en', 'ar'] as const) {
        expect(msg(`notification.appointment_${kind}.title`, lng)).toBeTruthy();
        const body = msg(`notification.appointment_${kind}.body`, lng);
        for (const param of ['{{user}}', '{{patient}}', '{{date}}', '{{time}}']) expect(body).toContain(param);
      }
    }
  });
});
