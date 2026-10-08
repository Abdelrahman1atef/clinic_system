import type * as campaignsApi from '../../../api/campaigns';
import type * as templatesApi from '../../../api/message-templates';
import { template } from '../messages/fixtures';
import { marketer } from '../segments/fixtures';

/** 024 US4 / US5: shared data of the campaign dialog and the campaign pages' tests. */

const AR_BODY = 'مرحباً {{patient_first_name}}، أخبار من {{clinic_name}}:\n{{custom_message}}';
const EN_BODY = 'Hello {{patient_first_name}}, news from {{clinic_name}}:\n{{custom_message}}';

/** The seeded marketing templates in miniature (+ one non-default English WhatsApp template). */
export const MARKETING_TEMPLATES: templatesApi.MessageTemplate[] = [
  template({ id: 'mk-wa-ar', name: 'رسالة تسويقية — واتساب', type: 'marketing', channel: 'whatsapp', language: 'ar', body: AR_BODY }),
  template({ id: 'mk-wa-en', name: 'Marketing message — WhatsApp', type: 'marketing', channel: 'whatsapp', language: 'en', body: EN_BODY }),
  template({ id: 'mk-wa-en-2', name: 'Autumn offer — WhatsApp', type: 'marketing', channel: 'whatsapp', language: 'en', body: 'Autumn offer: {{custom_message}}', is_default: false }),
  template({ id: 'mk-sms-ar', name: 'رسالة تسويقية — رسالة نصية', type: 'marketing', channel: 'sms', language: 'ar', body: AR_BODY }),
  template({ id: 'mk-sms-en', name: 'Marketing message — SMS', type: 'marketing', channel: 'sms', language: 'en', body: EN_BODY }),
  template({ id: 'mk-email-en', name: 'Marketing message — E-mail', type: 'marketing', channel: 'email', language: 'en', subject: '{{clinic_name}}', body: `Dear {{patient_name}},\n{{custom_message}}` }),
];

/** A stand-in for the dry run: the audience of the fixture segment and each language's text with the opt-out line. */
export const fakePlan =
  (audience: campaignsApi.Audience = { matched: 1120, eligible: 342, excluded: { no_marketing_consent: 700, channel_opted_out: 78 } }) =>
  async (_segmentId: string, input: campaignsApi.CampaignInput): Promise<campaignsApi.Plan> => ({
    name: 'Recall due — 2026-10-08',
    channel: input.channel,
    start_at: input.start_at ?? '2026-10-08T07:00:00.000Z',
    audience,
    texts: Object.fromEntries(
      Object.entries(input.content).map(([lang, part]) => {
        const offer = part?.custom_message ?? '{{custom_message}}';
        const body = lang === 'ar' ? `مرحباً سارة، أخبار من عيادة الابتسامة:\n${offer}\n\nللإيقاف أرسل: إيقاف` : `Hello Sara, news from Smile Clinic:\n${offer}\n\nReply STOP to stop our offers.`;
        return [
          lang,
          {
            subject: null,
            body,
            length: body.length,
            limit: 4096,
            unfilled: part?.custom_message ? [] : ['custom_message'],
            sample_patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي' },
          },
        ];
      })
    ),
  });

export const campaign = (over: Partial<campaignsApi.CampaignSummary> = {}): campaignsApi.CampaignSummary => ({
  id: 'c1',
  name: 'Recall due — 2026-10-08',
  segment: { id: 'seg-1', name: 'Recall due — 6 months', deleted: false },
  channel: 'whatsapp',
  languages: ['ar', 'en'],
  content: {
    ar: { template_id: 'mk-wa-ar', template_name: 'رسالة تسويقية — واتساب', subject: null, body: AR_BODY, variables: ['patient_first_name', 'clinic_name', 'custom_message'], whatsapp_template_name: null, custom_message: 'خصم 20% على التنظيف' },
    en: { template_id: null, template_name: null, subject: null, body: 'Hello {{patient_first_name}}, 20% off cleaning this week.', variables: ['patient_first_name'], whatsapp_template_name: null, custom_message: null },
  },
  status: 'sending',
  scheduled_at: '2026-10-08T07:00:00.000Z',
  started_at: '2026-10-08T07:01:00.000Z',
  completed_at: null,
  cancelled_at: null,
  cancelled_by: null,
  cancel_reason: null,
  matched_count: 10,
  eligible_count: 7,
  excluded_counts: { no_marketing_consent: 2, channel_opted_out: 1 },
  released_count: 5,
  created_by: { id: 'u1', name: 'Admin User', name_ar: 'المدير' },
  created_at: '2026-10-08T06:59:00.000Z',
  filters: {
    logic: 'AND',
    conditions: [
      { field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 },
      { field: 'has_upcoming_appointment', operator: 'eq', value: false },
    ],
  },
  messages: { queued: 1, sent: 1, delivered: 2, read: 0, failed: 1, skipped: 0 },
  ...over,
});

export const recipient = (over: Partial<campaignsApi.RecipientRow> = {}): campaignsApi.RecipientRow => ({
  id: 'r1',
  patient: { id: 'p1', patient_number: 'P-00001', name: 'Sara Ali', name_ar: 'سارة علي' },
  status: 'released',
  exclusion: null,
  released_at: '2026-10-08T07:01:00.000Z',
  message: { id: 'm1', status: 'delivered', sent_at: '2026-10-08T07:01:30.000Z', delivered_at: '2026-10-08T07:02:00.000Z', read_at: null, failed_at: null, error_message: null },
  ...over,
});

export const RECIPIENTS: campaignsApi.RecipientRow[] = [
  recipient(),
  recipient({ id: 'r2', patient: { id: 'p2', patient_number: 'P-00002', name: 'Omar Saleh', name_ar: null }, message: { id: 'm2', status: 'failed', sent_at: null, delivered_at: null, read_at: null, failed_at: '2026-10-08T07:03:00.000Z', error_message: 'message.fail.provider — number unreachable' } }),
  recipient({ id: 'r3', patient: { id: 'p3', patient_number: 'P-00003', name: 'Lina Hassan', name_ar: null }, status: 'pending', released_at: null, message: null }),
  recipient({ id: 'r4', patient: { id: 'p4', patient_number: 'P-00004', name: 'Fahad Nasser', name_ar: null }, status: 'excluded', exclusion: 'no_marketing_consent', released_at: null, message: null }),
];

/** The owner with the campaign grants and the communication settings (Message Templates Write — channel set-up known). */
export const owner: typeof marketer = {
  ...marketer,
  permissions: [...marketer.permissions, 'message_templates:write', 'messages:read'],
  scopes: { ...marketer.scopes, 'message_templates:write': 'all', 'messages:read': 'all' },
};

export { marketer };
