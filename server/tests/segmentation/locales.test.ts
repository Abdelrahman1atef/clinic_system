import i18next from '../../src/config/i18n';
import { msg } from '../setup/i18n';
import { FILTER_ERROR_KEYS, GENDERS, PREFERRED_LANGUAGES, REFERRAL_SOURCES } from '../../src/shared/segment-filters';
import { SKIP } from '../../src/modules/message/message.constants';

const t = (key: string, lng: 'en' | 'ar', params: Record<string, unknown> = {}) => i18next.t(key, { lng, ...params });

/** contracts/endpoints.md *Segments* — the 27 export columns, in order. */
const EXPORT_COLUMNS = [
  'patient_number', 'first_name', 'middle_name', 'last_name', 'first_name_ar', 'middle_name_ar', 'last_name_ar', 'gender', 'age',
  'date_of_birth', 'phone', 'whatsapp_number', 'email', 'city', 'country', 'nationality', 'preferred_language', 'tags', 'referral_source',
  'registration_date', 'last_visit_date', 'total_visits', 'outstanding_balance', 'whatsapp_opt_in', 'sms_opt_in', 'email_opt_in', 'marketing_opt_in',
];

const both = (key: string) => {
  expect(msg(key, 'en')).not.toBe(key);
  expect(msg(key, 'ar')).not.toBe(key);
  expect(msg(key, 'ar')).toMatch(/[؀-ۿ]/);
};

/** 024 T010: the server texts of segmentation and campaigns, in both languages (Arabic plural forms, nested reasons). */
describe('segmentation locale texts', () => {
  it('has every filter refusal, segment and campaign error of contracts/endpoints.md', () => {
    for (const key of Object.values(FILTER_ERROR_KEYS)) both(key);
    for (const key of [
      'segment.not_found', 'segment.name_taken', 'segment.export_too_large',
      'campaign.not_found', 'campaign.not_cancellable', 'campaign.created', 'campaign.cancelled', 'campaign.content_required', 'campaign.part_required',
      'campaign.template_invalid', 'campaign.placeholder_not_allowed', 'campaign.subject_required', 'campaign.start_invalid',
      'campaign.body_too_long', 'campaign.no_eligible_recipients', 'campaign.audience_too_large',
      'message.marketing_campaign_only', 'message.campaign_not_resendable', 'communication.marketing_window_order',
    ]) both(key);
    expect(t('segment.filter.list_too_long', 'en', { max: 50 })).toContain('50');
    expect(t('segment.export_too_large', 'ar', { max: 50000 })).toContain('50000');
    expect(t('campaign.placeholder_not_allowed', 'en', { placeholder: '{{invoice_amount}}', interpolation: { escapeValue: false } })).toContain('{{invoice_amount}}');
  });

  it('names the language inside the length refusal ($t nesting)', () => {
    expect(t('campaign.body_too_long', 'en', { language: 'ar', limit: 1000 })).toBe(
      'The Arabic message, with the opt-out line, is longer than the 1000 characters this channel allows'
    );
    expect(t('campaign.body_too_long', 'ar', { language: 'en', limit: 1000 })).toContain('بالإنجليزية');
  });

  it('has the two new skip reasons the worker stores (research R12)', () => {
    for (const key of [SKIP.marketing_opted_out, SKIP.campaign_cancelled]) both(key);
    expect(SKIP).toMatchObject({ marketing_opted_out: 'message.skip.marketing_opted_out', campaign_cancelled: 'message.skip.campaign_cancelled' });
  });

  it('heads the 27 export columns in both languages', () => {
    for (const column of EXPORT_COLUMNS) both(`segment.export.columns.${column}`);
    expect(Object.keys(i18next.getResourceBundle('en', 'translation').segment.export.columns)).toEqual(EXPORT_COLUMNS);
    expect(Object.keys(i18next.getResourceBundle('ar', 'translation').segment.export.columns)).toEqual(EXPORT_COLUMNS);
  });

  it('labels every exported enum value and yes / no in both languages', () => {
    for (const g of GENDERS) both(`segment.values.gender.${g}`);
    for (const l of PREFERRED_LANGUAGES) both(`segment.values.language.${l}`);
    for (const r of REFERRAL_SOURCES) both(`segment.values.referral_source.${r}`);
    both('segment.values.yes');
    both('segment.values.no');
  });

  it('words the campaign notifications with the count (Arabic plural forms) and the cancel reason', () => {
    expect(msg('notification.campaign_completed.title', 'en')).toBe('Campaign finished');
    const ar = (count: number) => t('notification.campaign_completed.body', 'ar', { campaign: 'عرض الشتاء', count, failed: 4 });
    expect(ar(1)).toBe('انتهت حملة عرض الشتاء: أُطلقت رسالة واحدة للإرسال، والمستبعدون: 4');
    expect(ar(2)).toBe('انتهت حملة عرض الشتاء: أُطلقت رسالتان للإرسال، والمستبعدون: 4');
    expect(ar(3)).toBe('انتهت حملة عرض الشتاء: أُطلقت 3 رسائل للإرسال، والمستبعدون: 4');
    expect(ar(11)).toBe('انتهت حملة عرض الشتاء: أُطلقت 11 رسالة للإرسال، والمستبعدون: 4');
    expect(t('notification.campaign_completed.body', 'en', { campaign: 'Winter offer', count: 1, failed: 0 })).toBe(
      'Winter offer has finished: 1 message released for sending, 0 excluded'
    );
    expect(t('notification.campaign_completed.body', 'en', { campaign: 'Winter offer', count: 120, failed: 7 })).toBe(
      'Winter offer has finished: 120 messages released for sending, 7 excluded'
    );
    for (const reason of ['user', 'audience_too_large', 'no_eligible_recipients', 'channel_unavailable']) {
      both(`campaign.cancel_reasons.${reason}`);
      for (const lng of ['en', 'ar'] as const) {
        const body = t('notification.campaign_cancelled.body', lng, { campaign: 'X', reason });
        expect(body).toContain(t(`campaign.cancel_reasons.${reason}`, lng));
        expect(body).not.toContain('$t(');
      }
    }
  });

  it('writes the opt-out lines of research R11', () => {
    expect(t('campaign.opt_out.whatsapp', 'en')).toBe('Reply STOP to stop our offers.');
    expect(t('campaign.opt_out.whatsapp', 'ar')).toBe('للإيقاف أرسل: إيقاف');
    expect(t('campaign.opt_out.sms', 'ar', { phone: '+966112345678' })).toBe('لإيقاف العروض اتصل على +966112345678');
    expect(t('campaign.opt_out.email_no_phone', 'en', { clinic: 'Smile Clinic' })).toBe('To stop our offers, contact Smile Clinic.');
  });
});
