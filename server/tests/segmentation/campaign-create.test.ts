import request from 'supertest';
import app from '../../src/app';
import i18next from '../../src/config/i18n';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { msg, msgWith, field } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { render } from '../../src/shared/message-placeholders';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { CAMPAIGN_LIMITS } from '../../src/modules/campaign/campaign.constants';

/**
 * 024 T024 (MVP v1.19 §14 rules 12–14, research R4/R7/R8/R11; contracts/endpoints.md *Campaigns*): the dry run
 * (`POST /segments/:id/send-message/preview`) and the creation (`POST /segments/:id/send-message`) of a campaign — the
 * refusals in the contract's order; the audience equals the preview's marketing reach on the channel (SC-008) with the
 * reasons the others are excluded (§21 #3); the per-language samples end with the opt-out line of their language and
 * channel (none for an approved WhatsApp template); the creation copies the segment's conditions and the text (§21 #8)
 * and is audited without the text; Segmentation Write **and** Messages Send.
 */

type Lang = 'ar' | 'en';
type FieldError = { field: string; message: string };

const BRANCH_PHONE = '+966112345678';
const DAY_MS = 86_400_000;

const t = (key: string, lng: Lang, params: Record<string, unknown> = {}) => i18next.t(key, { lng, ...params, interpolation: { escapeValue: false } });

describe('campaigns — dry run and creation', () => {
  let ctx: SeededContext;
  let owner: string;
  let admin: string;
  let receptionist: string;
  const others = {} as Record<'doctor' | 'assistant' | 'accountant', string>;
  let segmentId: string;
  let nobodySegmentId: string;
  let noConsentSegmentId: string;
  let deletedSegmentId: string;
  let otherOrgSegmentId: string;
  let otherOrgTemplateId: string;
  const patients = {} as Record<'p1' | 'p2' | 'p3' | 'p4' | 'p5' | 'p6', string>;

  const MKT = { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'mkt' }] };

  const dryRun = (token: string, id: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/segments/${id}/send-message/preview`).set(bearer(token)).send(body);
  const create = (token: string, id: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/segments/${id}/send-message`).set(bearer(token)).send(body);
  const fieldErrors = (res: request.Response) => res.body.error as FieldError[];
  const fieldError = (res: request.Response, name: string) => fieldErrors(res)?.find((e) => e.field === name)?.message;
  const templateOf = (seed_key: string) => prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key } });

  /** The SMS campaign of the default Arabic and English marketing templates with an offer each. */
  const smsBody = async (over: Record<string, unknown> = {}) => ({
    name: 'October offer',
    channel: 'sms',
    content: {
      ar: { template_id: (await templateOf('marketing.sms.ar')).id, custom_message: 'خصم 20% على التنظيف' },
      en: { template_id: (await templateOf('marketing.sms.en')).id, custom_message: '20% off cleaning' },
    },
    ...over,
  });

  const VALUES: Record<Lang, Record<string, string>> = {
    ar: { patient_first_name: 'عمر', patient_name: 'عمر صالح', clinic_name: 'عيادة الاختبار', branch_name: 'الفرع الرئيسي', branch_phone: BRANCH_PHONE },
    en: { patient_first_name: 'Sara', patient_name: 'Sara Ali', clinic_name: 'Test Clinic', branch_name: 'Main', branch_phone: BRANCH_PHONE },
  };

  const createPatient = async (
    number: string,
    data: Partial<{ preferred_language: string; first_name: string; last_name: string; first_name_ar: string; last_name_ar: string; phone: string;
      whatsapp_number: string | null; email: string | null; tags: string[]; status: 'active' | 'inactive' | 'deceased' }> = {}
  ) =>
    (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId,
          patient_number: number,
          first_name: `First${number}`,
          last_name: 'Patient',
          phone: '+966501110000',
          gender: 'female',
          date_of_birth: parseDate('1985-05-05'),
          tags: ['mkt'],
          ...data,
        },
      })
    ).id;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { name_ar: 'عيادة الاختبار' } });
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { name_ar: 'الفرع الرئيسي', phone: BRANCH_PHONE } });
    owner = await loginAs(app);
    admin = (await createUserWithRoles(app, ctx, ['admin'])).token;
    receptionist = (await createUserWithRoles(app, ctx, ['receptionist'])).token;
    for (const slug of ['doctor', 'assistant', 'accountant'] as const) others[slug] = (await createUserWithRoles(app, ctx, [slug])).token;

    // P1: Arabic, every channel. P2: English, WhatsApp opted out. P3: a WhatsApp number that cannot be made canonical, no
    // e-mail. P4: no consent record (marketing off). P5: marketing refused. P6: inactive (never matched).
    patients.p1 = await createPatient('C-1', {
      preferred_language: 'ar', first_name: 'Omar', last_name: 'Saleh', first_name_ar: 'عمر', last_name_ar: 'صالح', phone: '+966501110001', email: 'c1@test.clinic',
      tags: ['mkt', 'nobody-else'],
    });
    patients.p2 = await createPatient('C-2', { preferred_language: 'en', first_name: 'Sara', last_name: 'Ali', phone: '+966501110002', email: 'c2@test.clinic' });
    patients.p3 = await createPatient('C-3', { preferred_language: 'ar', phone: '+966501110003', whatsapp_number: '12345', email: null });
    patients.p4 = await createPatient('C-4', { phone: '+966501110004', tags: ['mkt', 'nomkt'] });
    patients.p5 = await createPatient('C-5', { phone: '+966501110005' });
    patients.p6 = await createPatient('C-6', { phone: '+966501110006', status: 'inactive' });
    await prisma.marketingConsent.createMany({
      data: [
        { patient_id: patients.p1, marketing_opt_in: true },
        { patient_id: patients.p2, marketing_opt_in: true, whatsapp_opt_in: false },
        { patient_id: patients.p3, marketing_opt_in: true },
        { patient_id: patients.p5, marketing_opt_in: false },
        { patient_id: patients.p6, marketing_opt_in: true },
      ],
    });

    const segment = (name: string, filters: unknown, over: Record<string, unknown> = {}) =>
      prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name, filters: filters as object, created_by: ctx.userId, ...over } });
    segmentId = (await segment('Marketing list', MKT)).id;
    nobodySegmentId = (await segment('Nobody', { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'nobody-here' }] })).id;
    noConsentSegmentId = (await segment('No consent', { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'nomkt' }] })).id;
    deletedSegmentId = (await segment('Deleted', MKT, { deleted_at: new Date() })).id;

    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other-camp@test.clinic', phone: '+966500000077' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTHER' } });
    const otherOwner = await prisma.user.create({
      data: { organization_id: other.id, branch_id: otherBranch.id, email: 'owner-other-camp@test.clinic', password_hash: 'x', first_name: 'Other', last_name: 'Owner' },
    });
    otherOrgSegmentId = (
      await prisma.savedSegment.create({ data: { organization_id: other.id, name: 'Theirs', filters: MKT, created_by: otherOwner.id } })
    ).id;
    await seedOrganization(other.id);
    otherOrgTemplateId = (await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: other.id, seed_key: 'marketing.sms.ar' } })).id;
  });
  afterAll(disconnectDb);

  describe('the dry run', () => {
    it('counts the audience as the segment preview does (SC-008) and says why the others are excluded (§21 #3)', async () => {
      const preview = await request(app).post('/api/v1/segments/preview').set(bearer(owner)).send({ filters: MKT });
      expect(preview.body.data).toMatchObject({ count: 5, marketing: { opted_in: 3, whatsapp: 1, sms: 3, email: 2 } });

      const expected = {
        whatsapp: { matched: 5, eligible: 1, excluded: { no_marketing_consent: 2, channel_opted_out: 1, no_recipient: 1 } },
        sms: { matched: 5, eligible: 3, excluded: { no_marketing_consent: 2 } },
        email: { matched: 5, eligible: 2, excluded: { no_marketing_consent: 2, no_recipient: 1 } },
      } as const;
      for (const channel of ['whatsapp', 'sms', 'email'] as const) {
        const res = await dryRun(owner, segmentId, { channel, content: { en: { body: 'Our offer', subject: 'Offer' } } });
        expect(res.status).toBe(200);
        expect(res.body.data.audience).toEqual(expected[channel]);
        expect(res.body.data.audience.eligible).toBe(preview.body.data.marketing[channel]);
        expect(res.body.data.audience.matched).toBe(preview.body.data.count);
      }
    });

    it('renders each language for a patient of that language, ending with the SMS opt-out line and the branch phone', async () => {
      const body = await smsBody();
      const res = await dryRun(owner, segmentId, body);
      expect(res.status).toBe(200);
      const data = res.body.data;
      expect(Object.keys(data).sort()).toEqual(['audience', 'channel', 'name', 'start_at', 'texts']);
      expect(data).toMatchObject({ channel: 'sms', name: 'October offer' });
      expect(Math.abs(new Date(data.start_at).getTime() - Date.now())).toBeLessThan(60_000);
      expect(Object.keys(data.texts).sort()).toEqual(['ar', 'en']);
      for (const lang of ['ar', 'en'] as const) {
        const template = await templateOf(`marketing.sms.${lang}`);
        const custom = (body.content as Record<Lang, { custom_message: string }>)[lang].custom_message;
        const text = `${render(template.body, { ...VALUES[lang], custom_message: custom }).text}\n\n${msgWith('campaign.opt_out.sms', { phone: BRANCH_PHONE }, lang)}`;
        expect(data.texts[lang]).toEqual({
          subject: null,
          body: text,
          length: text.length,
          limit: 1000,
          unfilled: [],
          sample_patient: lang === 'ar' ? { id: patients.p1, name: 'Omar Saleh', name_ar: 'عمر صالح' } : { id: patients.p2, name: 'Sara Ali', name_ar: null },
        });
      }
      // Nothing is stored or recorded.
      expect(await prisma.campaign.count()).toBe(0);
      expect(await expectNoAudit({ entity_type: 'campaign' })).toBe(0);
    });

    it('ends a WhatsApp text with the reply-STOP line, but sends an approved WhatsApp template as it is', async () => {
      const ar = await templateOf('marketing.whatsapp.ar');
      const en = await templateOf('marketing.whatsapp.en');
      const res = await dryRun(owner, segmentId, { channel: 'whatsapp', content: { ar: { template_id: ar.id, custom_message: 'عرض' }, en: { template_id: en.id, custom_message: 'Offer' } } });
      expect(res.status).toBe(200);
      // Only P1 (Arabic) is eligible on WhatsApp: the English text is rendered for them too.
      expect(res.body.data.texts.ar.body).toBe(`${render(ar.body, { ...VALUES.ar, custom_message: 'عرض' }).text}\n\n${msg('campaign.opt_out.whatsapp', 'ar')}`);
      expect(res.body.data.texts.en.body.endsWith(`\n\n${msg('campaign.opt_out.whatsapp', 'en')}`)).toBe(true);
      expect(res.body.data.texts.en.sample_patient.id).toBe(patients.p1);

      await prisma.messageTemplate.update({ where: { id: ar.id }, data: { whatsapp_template_name: 'clinic_offer_ar' } });
      try {
        const approved = await dryRun(owner, segmentId, { channel: 'whatsapp', content: { ar: { template_id: ar.id, custom_message: 'عرض' } } });
        expect(approved.status).toBe(200);
        expect(approved.body.data.texts.ar.body).toBe(render(ar.body, { ...VALUES.ar, custom_message: 'عرض' }).text);
      } finally {
        await prisma.messageTemplate.update({ where: { id: ar.id }, data: { whatsapp_template_name: null } });
      }
    });

    it('gives an e-mail its subject and the e-mail opt-out line', async () => {
      const en = await templateOf('marketing.email.en');
      const res = await dryRun(owner, segmentId, { channel: 'email', content: { en: { template_id: en.id, custom_message: 'Offer' } } });
      expect(res.status).toBe(200);
      // Both e-mail recipients (P1 Arabic, P2 English) get the English text: the first is the sample.
      expect(res.body.data.texts.en).toMatchObject({ subject: 'Test Clinic', limit: 10000, sample_patient: { id: patients.p1 } });
      expect(res.body.data.texts.en.body.endsWith(`\n\n${msgWith('campaign.opt_out.email', { phone: BRANCH_PHONE }, 'en')}`)).toBe(true);
    });

    it('names the clinic in the opt-out line when no phone exists, and warns about values that would be empty', async () => {
      await prisma.branch.update({ where: { id: ctx.branchId }, data: { phone: null } });
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { phone: null } });
      try {
        const res = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'اتصل بنا {{branch_phone}}' } } });
        expect(res.status).toBe(200);
        expect(res.body.data.texts.ar.body).toBe(`اتصل بنا \n\n${msgWith('campaign.opt_out.sms_no_phone', { clinic: 'عيادة الاختبار' }, 'ar')}`);
        expect(res.body.data.texts.ar.unfilled).toEqual(['branch_phone']);
        // The default template without a custom message: the offer would be empty.
        const template = await templateOf('marketing.sms.en');
        const empty = await dryRun(owner, segmentId, { channel: 'sms', content: { en: { template_id: template.id } } });
        expect(empty.body.data.texts.en.unfilled).toEqual(['custom_message']);
      } finally {
        await prisma.branch.update({ where: { id: ctx.branchId }, data: { phone: BRANCH_PHONE } });
        await prisma.organization.update({ where: { id: ctx.organizationId }, data: { phone: '+966500000000' } });
      }
    });
  });

  describe('refusals, in the contract’s order', () => {
    it('404 for a segment that is unknown, deleted or another organisation’s — before anything else', async () => {
      for (const id of ['00000000-0000-4000-8000-000000000000', deletedSegmentId, otherOrgSegmentId]) {
        for (const call of [dryRun, create]) {
          const res = await call(owner, id, {});
          expect(res.status).toBe(404);
          expect(res.body.message).toBe(msg('segment.not_found'));
        }
      }
      expect((await dryRun(owner, 'not-a-uuid', await smsBody())).status).toBe(422);
    });

    it('422 for the shapes: channel, content, a part without a template or text, custom message, start and name', async () => {
      const empty = await dryRun(owner, segmentId, {});
      expect(empty.status).toBe(422);
      expect(fieldError(empty, 'channel')).toBe(msgWith('validation.required', { field: field('channel') }));
      expect(fieldError(empty, 'content')).toBe(msg('campaign.content_required'));

      expect(fieldError(await dryRun(owner, segmentId, { channel: 'fax', content: { ar: { body: 'x' } } }), 'channel')).toBeTruthy();
      expect(fieldError(await dryRun(owner, segmentId, { channel: 'sms', content: {} }), 'content')).toBe(msg('campaign.content_required'));
      expect(fieldError(await dryRun(owner, segmentId, { channel: 'sms', content: { fr: { body: 'x' } } }), 'content')).toBe(msg('campaign.content_required'));

      const part = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'Offer' }, en: { custom_message: 'x', body: '   ' } } });
      expect(part.status).toBe(422);
      expect(fieldErrors(part)).toEqual([{ field: 'content.en', message: msg('campaign.part_required') }]);

      const long = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'Offer', custom_message: 'x'.repeat(1001) } } });
      expect(fieldErrors(long)).toEqual([{ field: 'content.ar.custom_message', message: msgWith('validation.max_length', { field: field('custom_message'), max: 1000 }) }]);
      expect((await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'Offer', custom_message: 'x'.repeat(1000) } } })).status).toBe(200);

      expect(fieldError(await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'Offer' } }, start_at: 'tomorrow' }), 'start_at')).toBeTruthy();
      expect(fieldError(await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'Offer' } }, name: 'x'.repeat(121) }), 'name')).toBe(
        msgWith('validation.max_length', { field: field('name'), max: 120 })
      );
      expect(fieldError(await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { template_id: 'abc' } } }), 'content.ar.template_id')).toBeTruthy();
    });

    it('reads the custom-message limit when called (CAMPAIGN_LIMITS)', async () => {
      const limit = jest.replaceProperty(CAMPAIGN_LIMITS, 'CUSTOM_MESSAGE_MAX', 5);
      try {
        const res = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'Offer', custom_message: 'sixsix' } } });
        expect(fieldError(res, 'content.ar.custom_message')).toBe(msgWith('validation.max_length', { field: field('custom_message'), max: 5 }));
      } finally {
        limit.restore();
      }
    });

    it('409 when the channel is not set up — after the shapes, before the templates', async () => {
      const saved = env.SMS_PROVIDER;
      Object.assign(env as unknown as Record<string, string>, { SMS_PROVIDER: 'none' });
      try {
        const res = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { template_id: '00000000-0000-4000-8000-000000000001' } } });
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(t('message.channel_unavailable', 'en', { channel: 'sms' }));
        expect((await dryRun(owner, segmentId, { channel: 'sms', content: {} })).status).toBe(422);
        expect((await create(owner, segmentId, await smsBody())).status).toBe(409);
      } finally {
        Object.assign(env as unknown as Record<string, string>, { SMS_PROVIDER: saved });
      }
    });

    it('404 for a template that is unknown or another organisation’s', async () => {
      for (const template_id of ['00000000-0000-4000-8000-000000000001', otherOrgTemplateId]) {
        const res = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { template_id } } });
        expect(res.status).toBe(404);
        expect(res.body.message).toBe(msg('message_template.not_found'));
      }
    });

    it('422 campaign.template_invalid for an inactive, non-marketing, other-channel or other-language template', async () => {
      const inactive = await templateOf('marketing.whatsapp.en');
      await prisma.messageTemplate.update({ where: { id: inactive.id }, data: { is_active: false } });
      try {
        const cases: [string, Lang, string][] = [
          [inactive.id, 'en', 'whatsapp'],
          [(await templateOf('general.sms.en')).id, 'en', 'sms'],
          [(await templateOf('marketing.email.en')).id, 'en', 'sms'],
          [(await templateOf('marketing.sms.en')).id, 'ar', 'sms'],
        ];
        for (const [template_id, lang, channel] of cases) {
          const res = await dryRun(owner, segmentId, { channel, content: { [lang]: { template_id } } });
          expect(res.status).toBe(422);
          expect(res.body.message).toBe(msg('campaign.template_invalid'));
          expect(fieldErrors(res)).toEqual([{ field: `content.${lang}.template_id`, message: msg('campaign.template_invalid') }]);
        }
      } finally {
        await prisma.messageTemplate.update({ where: { id: inactive.id }, data: { is_active: true } });
      }
    });

    it('422 campaign.placeholder_not_allowed naming the placeholder (own text or a template edited behind the API’s back)', async () => {
      const own = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'رصيدك {{invoice_amount}}' } } });
      expect(own.status).toBe(422);
      expect(own.body.message).toBe(t('campaign.placeholder_not_allowed', 'en', { placeholder: '{{invoice_amount}}' }));
      expect(own.body.message).toContain('{{invoice_amount}}');
      expect(fieldErrors(own)).toEqual([{ field: 'content.ar.body', message: t('campaign.placeholder_not_allowed', 'en', { placeholder: '{{invoice_amount}}' }) }]);

      const subject = await dryRun(owner, segmentId, { channel: 'email', content: { en: { body: 'Hi', subject: 'Due {{outstanding_balance}}' } } });
      expect(fieldError(subject, 'content.en.subject')).toBe(t('campaign.placeholder_not_allowed', 'en', { placeholder: '{{outstanding_balance}}' }));
      expect(fieldError(await dryRun(owner, segmentId, { channel: 'sms', content: { en: { body: 'Hi {{nickname}}' } } }), 'content.en.body')).toBe(
        t('campaign.placeholder_not_allowed', 'en', { placeholder: '{{nickname}}' })
      );

      const template = await templateOf('marketing.sms.ar');
      await prisma.messageTemplate.update({ where: { id: template.id }, data: { body: `${template.body} {{invoice_amount}}` } });
      try {
        const res = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { template_id: template.id } } });
        expect(res.status).toBe(422);
        expect(fieldError(res, 'content.ar.template_id')).toBe(t('campaign.placeholder_not_allowed', 'en', { placeholder: '{{invoice_amount}}' }));
      } finally {
        await prisma.messageTemplate.update({ where: { id: template.id }, data: { body: template.body } });
      }
    });

    it('422 campaign.subject_required for an e-mail written by hand without a subject', async () => {
      const res = await dryRun(owner, segmentId, { channel: 'email', content: { en: { body: 'Our offer' } } });
      expect(res.status).toBe(422);
      expect(fieldErrors(res)).toEqual([{ field: 'content.en.subject', message: msg('campaign.subject_required') }]);
      expect((await dryRun(owner, segmentId, { channel: 'email', content: { en: { body: 'Our offer', subject: '  ' } } })).status).toBe(422);
    });

    it('422 campaign.start_invalid for a start in the past or more than 30 days ahead', async () => {
      const body = { channel: 'sms', content: { ar: { body: 'Offer' } } };
      for (const start_at of [new Date(Date.now() - 60_000).toISOString(), new Date(Date.now() + 31 * DAY_MS).toISOString()]) {
        const res = await dryRun(owner, segmentId, { ...body, start_at });
        expect(res.status).toBe(422);
        expect(fieldErrors(res)).toEqual([{ field: 'start_at', message: msg('campaign.start_invalid') }]);
      }
      const later = new Date(Date.now() + 29 * DAY_MS).toISOString();
      const ok = await dryRun(owner, segmentId, { ...body, start_at: later });
      expect(ok.status).toBe(200);
      expect(ok.body.data.start_at).toBe(later);
      const limit = jest.replaceProperty(CAMPAIGN_LIMITS, 'MAX_START_DAYS', 7);
      try {
        expect((await dryRun(owner, segmentId, { ...body, start_at: new Date(Date.now() + 8 * DAY_MS).toISOString() })).status).toBe(422);
      } finally {
        limit.restore();
      }
    });

    it('422 campaign.body_too_long when the text with the opt-out line passes the channel’s limit', async () => {
      const line = `\n\n${msgWith('campaign.opt_out.sms', { phone: BRANCH_PHONE }, 'ar')}`;
      const fits = 'ع'.repeat(1000 - line.length);
      const ok = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: fits } } });
      expect(ok.status).toBe(200);
      expect(ok.body.data.texts.ar).toMatchObject({ length: 1000, limit: 1000 });
      const res = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: `${fits}ع` } } });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(t('campaign.body_too_long', 'en', { language: 'ar', limit: 1000 }));
      expect(fieldError(res, 'content.ar.body')).toBe(t('campaign.body_too_long', 'en', { language: 'ar', limit: 1000 }));
    });

    it('422 campaign.no_eligible_recipients with the audience, when nobody may receive it', async () => {
      const none = await dryRun(owner, noConsentSegmentId, { channel: 'sms', content: { ar: { body: 'Offer' } } });
      expect(none.status).toBe(422);
      expect(none.body.message).toBe(msg('campaign.no_eligible_recipients'));
      expect(none.body.error).toEqual({ audience: { matched: 1, eligible: 0, excluded: { no_marketing_consent: 1 } } });
      const nobody = await create(owner, nobodySegmentId, { channel: 'sms', content: { ar: { body: 'Offer' } } });
      expect(nobody.status).toBe(422);
      expect(nobody.body.error).toEqual({ audience: { matched: 0, eligible: 0, excluded: {} } });
      expect(await prisma.campaign.count()).toBe(0);
    });

    it('422 campaign.audience_too_large past CAMPAIGN_LIMITS.MAX_RECIPIENTS eligible patients (excluded ones do not count)', async () => {
      const cap = jest.replaceProperty(CAMPAIGN_LIMITS, 'MAX_RECIPIENTS', 2);
      try {
        const res = await dryRun(owner, segmentId, { channel: 'sms', content: { ar: { body: 'Offer' } } });
        expect(res.status).toBe(422);
        expect(res.body.message).toBe(msgWith('campaign.audience_too_large', { max: 2 }));
        expect(res.body.error.audience).toMatchObject({ matched: 5, eligible: 3 });
        // WhatsApp: 1 eligible, 4 excluded — within the cap.
        expect((await dryRun(owner, segmentId, { channel: 'whatsapp', content: { ar: { body: 'Offer' } } })).status).toBe(200);
      } finally {
        cap.restore();
      }
    });
  });

  describe('creation', () => {
    it('stores a scheduled campaign with copies of the conditions and the text, audited without the text', async () => {
      const body = await smsBody();
      const res = await create(owner, segmentId, body);
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('campaign.created'));
      const data = res.body.data;
      expect(Object.keys(data).sort()).toEqual([
        'cancel_reason', 'cancelled_at', 'cancelled_by', 'channel', 'completed_at', 'content', 'created_at', 'created_by', 'eligible_count',
        'excluded_counts', 'id', 'languages', 'matched_count', 'name', 'released_count', 'scheduled_at', 'segment', 'started_at', 'status',
      ]);
      const arTemplate = await templateOf('marketing.sms.ar');
      expect(data).toMatchObject({
        name: 'October offer',
        segment: { id: segmentId, name: 'Marketing list', deleted: false },
        channel: 'sms',
        languages: ['ar', 'en'],
        status: 'scheduled',
        started_at: null,
        completed_at: null,
        cancelled_at: null,
        cancelled_by: null,
        cancel_reason: null,
        matched_count: 0,
        eligible_count: 0,
        excluded_counts: {},
        released_count: 0,
        created_by: { id: ctx.userId, name: 'Admin User', name_ar: null },
      });
      expect(data.content.ar).toEqual({
        template_id: arTemplate.id,
        template_name: arTemplate.name,
        subject: null,
        body: arTemplate.body,
        variables: arTemplate.variables,
        whatsapp_template_name: null,
        custom_message: 'خصم 20% على التنظيف',
      });
      expect(Math.abs(new Date(data.scheduled_at).getTime() - Date.now())).toBeLessThan(60_000);

      const row = await prisma.campaign.findUniqueOrThrow({ where: { id: data.id } });
      expect(row).toMatchObject({ organization_id: ctx.organizationId, segment_id: segmentId, status: 'scheduled', created_by: ctx.userId, filters: MKT });

      const entry = await waitForAudit({ action: 'create', entity_type: 'campaign', entity_id: data.id });
      expect(entry.user_id).toBe(ctx.userId);
      const changes = entry.changes as Record<string, { before: unknown; after: unknown }>;
      expect(Object.keys(changes).sort()).toEqual(['channel', 'eligible', 'languages', 'name', 'scheduled_at', 'segment_id']);
      expect(changes).toMatchObject({ channel: { after: 'sms' }, eligible: { after: 3 }, segment_id: { after: segmentId }, languages: { after: ['ar', 'en'] } });
      const recorded = JSON.stringify(entry.changes);
      expect(recorded).not.toContain('20%');
      expect(recorded).not.toContain(arTemplate.body);

      // §21 #8: editing the segment or the template afterwards changes neither copy.
      const edit = await request(app).put(`/api/v1/segments/${segmentId}`).set(bearer(owner)).send({ filters: { logic: 'OR', conditions: [{ field: 'gender', operator: 'eq', value: 'male' }] } });
      expect(edit.status).toBe(200);
      await prisma.messageTemplate.update({ where: { id: arTemplate.id }, data: { body: 'Edited {{patient_first_name}}' } });
      try {
        const after = await prisma.campaign.findUniqueOrThrow({ where: { id: data.id } });
        expect(after.filters).toEqual(MKT);
        expect((after.content as Record<string, { body: string }>).ar.body).toBe(arTemplate.body);
      } finally {
        await prisma.messageTemplate.update({ where: { id: arTemplate.id }, data: { body: arTemplate.body } });
        await request(app).put(`/api/v1/segments/${segmentId}`).set(bearer(owner)).send({ filters: MKT });
      }
    });

    it('copies an own text (variables found in it) and a later start; names it after the segment and the day by default', async () => {
      const start_at = new Date(Date.now() + 2 * DAY_MS).toISOString();
      const res = await create(admin, segmentId, { channel: 'email', content: { en: { body: 'Hi {{patient_first_name}} — {{custom_message}}', subject: 'News', custom_message: '  Offer  ' } }, start_at });
      expect(res.status).toBe(201);
      expect(res.body.data.name).toMatch(/^Marketing list — \d{4}-\d{2}-\d{2}$/);
      expect(res.body.data.scheduled_at).toBe(start_at);
      expect(res.body.data.languages).toEqual(['en']);
      expect(res.body.data.content).toEqual({
        en: {
          template_id: null, template_name: null, subject: 'News', body: 'Hi {{patient_first_name}} — {{custom_message}}',
          variables: ['patient_first_name', 'custom_message'], whatsapp_template_name: null, custom_message: 'Offer',
        },
      });
    });

    it('is for Segmentation Write and Messages Send together: Owner and Admin; Receptionist (Messages Send only) and the others 403', async () => {
      const body = await smsBody();
      expect((await dryRun(admin, segmentId, body)).status).toBe(200);
      for (const token of [receptionist, others.doctor, others.assistant, others.accountant]) {
        expect((await dryRun(token, segmentId, body)).status).toBe(403);
        expect((await create(token, segmentId, body)).status).toBe(403);
      }
      expect((await create(admin, segmentId, body)).status).toBe(201);
    });
  });
});
