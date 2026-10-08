import request from 'supertest';
import { UnrecoverableError } from 'bullmq';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { failNext, resetChannels, sentMessages, type OutgoingMessage } from '../../src/shared/channels';
import { httpSmsDriver } from '../../src/shared/channels/http-sms';
import { registerMessageFailureListener, resetMessageFailureListeners, type MessageFailureEvent } from '../../src/shared/message-events';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { processMessage } from '../../src/modules/message/message.queue';

/**
 * 024 T026 (MVP v1.19 §14 rules 13 and 17, §21 #4, #9, #13, #14, research R10/R12; FR-018, FR-022, FR-026, FR-033): campaign
 * messages in the 023 pipeline — the worker skips one whose patient withdrew marketing consent or whose campaign was
 * cancelled, sends it marked as marketing (the SMS gateway then uses the promotional sender) and tells nobody when it
 * fails; the one-patient send refuses a marketing template; the history and the branch log name the campaign; a campaign
 * message is never resent.
 */

const NOW = new Date('2026-10-08T07:00:00.000Z');

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('campaign messages', () => {
  let ctx: SeededContext;
  let owner: string;
  let receptionist: string;
  let patientId: string;
  let segmentId: string;
  let campaignId: string;
  let cancelledCampaignId: string;
  let failures: MessageFailureEvent[];

  const rowOf = (id: string) => prisma.message.findUniqueOrThrow({ where: { id } });

  /** A campaign message as the runner writes it (or any message when `campaign_id` is null). */
  const insert = (over: Record<string, unknown> = {}) =>
    prisma.message.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, template_type: 'marketing', channel: 'sms', recipient: '+966501234567', status: 'queued',
        body: 'Offer\n\nTo stop our offers, call +966112345678.', language: 'en', sent_by: ctx.userId, campaign_id: campaignId, ...over,
      },
    });

  const newCampaign = (name: string, status: 'scheduled' | 'sending' | 'completed' | 'cancelled') =>
    prisma.campaign.create({
      data: {
        organization_id: ctx.organizationId, segment_id: segmentId, name, filters: { logic: 'AND', conditions: [] }, channel: 'sms',
        content: { en: { template_id: null, template_name: null, subject: null, body: 'Offer', variables: [], whatsapp_template_name: null, custom_message: null } },
        status, scheduled_at: NOW, created_by: ctx.userId,
      },
    });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, NOW);
    owner = await loginAs(app);
    receptionist = (await createUserWithRoles(app, ctx, ['receptionist'])).token;
    patientId = (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId, patient_number: 'P-CM-1', first_name: 'Omar', last_name: 'Saleh', phone: '+966501234567', preferred_language: 'en',
          gender: 'male', date_of_birth: parseDate('1985-02-01'),
        },
      })
    ).id;
    segmentId = (await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'Everyone', filters: { logic: 'AND', conditions: [] }, created_by: ctx.userId } })).id;
    campaignId = (await newCampaign('Autumn offer', 'sending')).id;
    cancelledCampaignId = (await newCampaign('Stopped offer', 'cancelled')).id;
    registerMessageFailureListener((event) => {
      failures.push(event);
    });
  });
  beforeEach(async () => {
    resetChannels();
    failures = [];
    await prisma.marketingConsent.deleteMany({});
    await prisma.marketingConsent.create({ data: { patient_id: patientId, marketing_opt_in: true } });
    const keys = await redis.keys('rl:msg:*');
    if (keys.length) await redis.del(...keys);
  });
  afterAll(async () => {
    resetMessageFailureListeners();
    await disconnectDb();
  });

  describe('the send worker (rule 17)', () => {
    it('skips a queued campaign message whose patient withdrew marketing consent (§21 #4, SC-002)', async () => {
      const message = await insert();
      await prisma.marketingConsent.update({ where: { patient_id: patientId }, data: { marketing_opt_in: false } });
      expect(await processMessage(message.id, NOW)).toBe('skipped');
      expect(await rowOf(message.id)).toMatchObject({ status: 'skipped', error_message: 'message.skip.marketing_opted_out', attempts: 0, sent_at: null });
      expect(sentMessages).toHaveLength(0);
      // A service message to the same patient still goes: marketing consent only governs campaign messages.
      const service = await insert({ campaign_id: null, template_type: 'general' });
      expect(await processMessage(service.id, NOW)).toBe('sent');
    });

    it('skips a queued message of a cancelled campaign (§21 #9)', async () => {
      const message = await insert({ campaign_id: cancelledCampaignId });
      expect(await processMessage(message.id, NOW)).toBe('skipped');
      expect(await rowOf(message.id)).toMatchObject({ status: 'skipped', error_message: 'message.skip.campaign_cancelled' });
      expect(sentMessages).toHaveLength(0);
    });

    it('still skips a campaign message for the channel opt-out (023 rule 13)', async () => {
      await prisma.marketingConsent.update({ where: { patient_id: patientId }, data: { sms_opt_in: false } });
      const message = await insert();
      expect(await processMessage(message.id, NOW)).toBe('skipped');
      expect((await rowOf(message.id)).error_message).toBe('message.skip.opted_out');
    });

    it('sends a campaign message marked as marketing; other messages are not', async () => {
      const message = await insert();
      expect(await processMessage(message.id, NOW)).toBe('sent');
      expect(sentMessages[0]).toMatchObject({ id: message.id, channel: 'sms', body: message.body, marketing: true });
      const manual = await insert({ campaign_id: null, template_type: 'general' });
      await processMessage(manual.id, NOW);
      expect(sentMessages[1].marketing).toBeUndefined();
    });

    it('sends a WhatsApp campaign message as the approved template the campaign copied, whatever the template says now (FR-012)', async () => {
      const template = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'marketing.whatsapp.en' } });
      const approved = await prisma.campaign.create({
        data: {
          organization_id: ctx.organizationId, segment_id: segmentId, name: 'Approved offer', filters: { logic: 'AND', conditions: [] }, channel: 'whatsapp',
          content: { en: { template_id: template.id, template_name: template.name, subject: null, body: template.body, variables: ['patient_first_name', 'custom_message'], whatsapp_template_name: 'clinic_offer_en', custom_message: '10% off' } },
          status: 'sending', scheduled_at: NOW, created_by: ctx.userId,
        },
      });
      const copied = await insert({ campaign_id: approved.id, channel: 'whatsapp', template_id: template.id, template_params: ['Omar', '10% off'] });
      expect(await processMessage(copied.id, NOW)).toBe('sent');
      expect(sentMessages[0].whatsapp_template).toEqual({ name: 'clinic_offer_en', parameters: ['Omar', '10% off'] });

      // The template gained an approved name after the campaign copied a text without one: still sent as text (it ends with the line).
      await prisma.messageTemplate.update({ where: { id: template.id }, data: { whatsapp_template_name: 'added_later' } });
      try {
        const plain = await insert({ channel: 'whatsapp', template_id: template.id });
        expect(await processMessage(plain.id, NOW)).toBe('sent');
        expect(sentMessages[1].whatsapp_template).toBeNull();
      } finally {
        await prisma.messageTemplate.update({ where: { id: template.id }, data: { whatsapp_template_name: null } });
      }
    });

    it('tells nobody when a campaign message finally fails (rule 17 — the creator gets the campaign’s summary instead)', async () => {
      const message = await insert();
      failNext('sms', 'permanent', 'refused by the gateway');
      await expect(processMessage(message.id, NOW)).rejects.toBeInstanceOf(UnrecoverableError);
      expect(await rowOf(message.id)).toMatchObject({ status: 'failed', error_message: 'message.fail.provider: refused by the gateway' });
      const invalid = await insert({ recipient: '0501' });
      expect(await processMessage(invalid.id, NOW)).toBe('failed');
      expect(failures).toHaveLength(0);
      expect(await prisma.notification.count({ where: { user_id: ctx.userId } })).toBe(0);
    });
  });

  describe('the promotional SMS sender (FR-026)', () => {
    afterEach(() => jest.restoreAllMocks());
    const sms = (over: Partial<OutgoingMessage> = {}): OutgoingMessage => ({
      id: '0b0e8d1c-6a3f-4d6e-9b8e-3f1c2a4b5c6d', channel: 'sms', recipient: '+966500000001', body: 'Offer', language: 'en', ...over,
    });
    const senderOf = (spy: jest.SpyInstance) => JSON.parse(String((spy.mock.calls.at(-1)?.[1] as RequestInit).body)).sender;

    it('sends a marketing SMS under SMS_MARKETING_SENDER when it is set, and every other SMS under SMS_SENDER', async () => {
      const spy = jest.spyOn(global, 'fetch').mockImplementation((async () => json({ id: 1 })) as unknown as typeof fetch);
      const config = { apiUrl: 'https://sms.example.test/send', apiKey: 'k', sender: 'CLINIC', marketingSender: 'CLINIC-AD' };
      await httpSmsDriver(config).send(sms({ marketing: true }));
      expect(senderOf(spy)).toBe('CLINIC-AD');
      await httpSmsDriver(config).send(sms());
      expect(senderOf(spy)).toBe('CLINIC');
      await httpSmsDriver({ ...config, marketingSender: undefined }).send(sms({ marketing: true }));
      expect(senderOf(spy)).toBe('CLINIC');
    });

    it('reads both senders from the environment', async () => {
      const spy = jest.spyOn(global, 'fetch').mockImplementation((async () => json({ id: 2 })) as unknown as typeof fetch);
      const saved = { url: env.SMS_API_URL, key: env.SMS_API_KEY, sender: env.SMS_SENDER, marketing: env.SMS_MARKETING_SENDER };
      Object.assign(env as unknown as Record<string, unknown>, { SMS_API_URL: 'https://sms.example.test/send', SMS_API_KEY: 'k', SMS_SENDER: 'CLINIC', SMS_MARKETING_SENDER: 'CLINIC-AD' });
      try {
        await httpSmsDriver().send(sms({ marketing: true }));
        expect(senderOf(spy)).toBe('CLINIC-AD');
        await httpSmsDriver().send(sms({ marketing: false }));
        expect(senderOf(spy)).toBe('CLINIC');
      } finally {
        Object.assign(env as unknown as Record<string, unknown>, { SMS_API_URL: saved.url, SMS_API_KEY: saved.key, SMS_SENDER: saved.sender, SMS_MARKETING_SENDER: saved.marketing });
      }
    });
  });

  describe('the one-patient send (rule 13, §21 #13)', () => {
    it('refuses a marketing template before any other template check, for the send and the preview', async () => {
      const template = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'marketing.sms.en' } });
      const before = await prisma.message.count();
      for (const path of ['send', 'preview']) {
        const res = await request(app).post(`/api/v1/messages/${path}`).set(bearer(receptionist)).send({ patient_id: patientId, channel: 'sms', template_id: template.id, custom_message: 'Offer' });
        expect(res.status).toBe(422);
        expect(res.body.message).toBe(msg('message.marketing_campaign_only'));
        expect(res.body.error).toEqual([{ field: 'template_id', message: msg('message.marketing_campaign_only') }]);
      }
      // Inactive and on another channel: still the marketing refusal first.
      await prisma.messageTemplate.update({ where: { id: template.id }, data: { is_active: false } });
      try {
        const res = await request(app).post('/api/v1/messages/send').set(bearer(receptionist)).send({ patient_id: patientId, channel: 'whatsapp', template_id: template.id });
        expect(res.body.message).toBe(msg('message.marketing_campaign_only'));
      } finally {
        await prisma.messageTemplate.update({ where: { id: template.id }, data: { is_active: true } });
      }
      expect(await prisma.message.count()).toBe(before);
      // Another template is still sent.
      const general = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'general.sms.en' } });
      expect((await request(app).post('/api/v1/messages/send').set(bearer(receptionist)).send({ patient_id: patientId, channel: 'sms', template_id: general.id, custom_message: 'Hi' })).status).toBe(201);
    });
  });

  describe('history and log (FR-022)', () => {
    it('names the campaign of a campaign message in the patient’s history and the branch log; type=marketing lists them', async () => {
      await prisma.message.deleteMany({});
      const campaignMessage = await insert({ status: 'sent', sent_at: NOW });
      const other = await insert({ campaign_id: null, template_type: 'general', status: 'sent', sent_at: NOW });

      const history = await request(app).get(`/api/v1/patients/${patientId}/messages`).set(bearer(owner));
      expect(history.status).toBe(200);
      const items = history.body.data.items as { id: string; campaign: unknown; template_type: string; automatic: boolean }[];
      expect(items.find((m) => m.id === campaignMessage.id)).toMatchObject({ campaign: { id: campaignId, name: 'Autumn offer' }, template_type: 'marketing', automatic: false });
      expect(items.find((m) => m.id === other.id)?.campaign).toBeNull();

      const log = await request(app).get('/api/v1/messages?type=marketing').set(bearer(owner));
      expect(log.status).toBe(200);
      expect(log.body.data.items.map((m: { id: string }) => m.id)).toEqual([campaignMessage.id]);
      expect(log.body.data.items[0].campaign).toEqual({ id: campaignId, name: 'Autumn offer' });
    });
  });

  describe('resend (FR-033, §21 #14)', () => {
    it('refuses to resend a failed or skipped campaign message and writes nothing', async () => {
      const failed = await insert({ status: 'failed', failed_at: NOW, error_message: 'message.fail.provider: refused' });
      const skipped = await insert({ status: 'skipped', error_message: 'message.skip.marketing_opted_out' });
      const before = await prisma.message.count();
      for (const message of [failed, skipped]) {
        const res = await request(app).post(`/api/v1/messages/${message.id}/resend`).set(bearer(receptionist));
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(msg('message.campaign_not_resendable'));
      }
      expect(await prisma.message.count()).toBe(before);
      // A sent one is refused by the 023 rule first.
      const sent = await insert({ status: 'sent', sent_at: NOW });
      const res = await request(app).post(`/api/v1/messages/${sent.id}/resend`).set(bearer(receptionist));
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('message.not_resendable'));
      // A failed manual message is still resent.
      const manual = await insert({ campaign_id: null, template_type: 'general', status: 'failed', failed_at: NOW });
      expect((await request(app).post(`/api/v1/messages/${manual.id}/resend`).set(bearer(receptionist))).status).toBe(201);
    });
  });
});
