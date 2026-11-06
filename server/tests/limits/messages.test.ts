import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, bearer, loginAs, asOrg, type SeededContext } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { resetChannels } from '../../src/shared/channels';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import * as channelDriver from '../../src/modules/channel/channel.driver';
import * as limitService from '../../src/modules/limit/limit.service';
import { queueAutomatic } from '../../src/modules/message/message.service';
import { createCampaign as createCampaignIn, type CampaignInput } from '../../src/modules/campaign/campaign.service';
import { runCampaignTick } from '../../src/modules/campaign/campaign.runner';
import { useLimits } from './helpers';

/**
 * 028 T045 (FR-021–FR-023, MVP v1.23 §25 P37, C3): the monthly message allowance. Manual sends and resends stop at 100 %;
 * a campaign is held (not cancelled) and resumes when quota returns; confirmations and reminders through the clinic's own
 * channel are always sent (and counted), through the platform's shared one up to 110 %, then skipped; other automations stop
 * at 100 %; the counter restarts on the first day in the organisation's time zone; the 80 % / 100 % / stopped notices fire once a
 * month and an upgrade re-arms them.
 */
const NOW = new Date('2026-10-08T07:00:00.000Z');
/** 10:00 in Riyadh — inside the default marketing window. */
const OPEN = NOW;

describe('monthly message allowance', () => {
  let ctx: SeededContext;
  let owner: string;
  let patientId: string;
  let n = 0;

  const insert = (over: Record<string, unknown> = {}) =>
    prisma.message.create({
      data: { branch_id: ctx.branchId, patient_id: patientId, template_type: 'general', channel: 'sms', recipient: '+966501234567', body: 'Hi', status: 'sent', created_at: new Date('2026-10-05T07:00:00.000Z'), ...over },
    });
  /** `count` messages already sent in the month of NOW. */
  const used = async (count: number) => {
    await prisma.message.deleteMany({});
    for (let i = 0; i < count; i += 1) await insert();
  };
  const sendManual = (body: Record<string, unknown> = {}) => request(app).post('/api/v1/messages/send').set(bearer(owner)).send({ patient_id: patientId, channel: 'sms', body: 'Hello', ...body });
  const automatic = (trigger: 'appointment_reminder_24h' | 'appointment_confirmation' | 'invoice_issued', templateType: 'appointment_reminder' | 'appointment_confirmation' | 'payment_reminder') => {
    n += 1;
    return queueAutomatic({ organization_id: ctx.organizationId, patient_id: patientId, trigger, template_type: templateType, dedup_key: `limit:${n}`, channels: ['sms'] }, NOW);
  };
  const source = (value: 'own' | 'platform_default') => jest.spyOn(channelDriver, 'channelSourceOf').mockResolvedValue(value);
  const notices = (level: string) => prisma.notification.count({ where: { organization_id: ctx.organizationId, body_key: `notification.limit_${level}.body` } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, NOW);
    // The e-mails to the Owners are written in the clinic's language.
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { locale: 'en' } });
    owner = await loginAs(app);
    patientId = (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: 'P-LIM-1', first_name: 'Omar', last_name: 'Saleh', phone: '0501234567', preferred_language: 'en', gender: 'male', date_of_birth: new Date('1985-02-01') },
      })
    ).id;
  });
  beforeEach(async () => {
    resetChannels();
    resetOutbox();
    jest.restoreAllMocks();
    await prisma.notification.deleteMany({});
    await limitService.rearmNotices(ctx.organizationId, NOW);
    await limitService.rearmNotices(ctx.organizationId);
  });
  afterAll(disconnectDb);

  describe('manual messages', () => {
    // E1 (audit C6-14, §25 P36): the allowance was counted and the row inserted afterwards - concurrent sends at the cap all passed the count.
    it('admits exactly one of several concurrent sends at limit - 1 (the check and the insert share one lock)', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 3 });
      await prisma.message.deleteMany({});
      const now = new Date();
      await insert({ created_at: now });
      await insert({ created_at: now });
      const results = await Promise.all([1, 2, 3, 4].map(() => sendManual()));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 403).map((r) => r.body.error?.[0]?.key ?? r.body.message)).toHaveLength(3);
      expect(await prisma.message.count()).toBe(3);
    });

    it('refuses a send and a resend at 100 % with the limit details, creating nothing', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 2 });
      await prisma.message.deleteMany({});
      const now = new Date();
      await insert({ created_at: now });
      const failed = await insert({ created_at: now, status: 'failed', error_message: 'message.fail.provider' });
      const res = await sendManual();
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'plan_limit_reached', limit: 'messages_per_month', allowed: 2, used: 2 });
      const resend = await request(app).post(`/api/v1/messages/${failed.id}/resend`).set(bearer(owner));
      expect(resend.status).toBe(403);
      expect(resend.body.error.limit).toBe('messages_per_month');
      expect(await prisma.message.count({ where: { branch_id: ctx.branchId, status: 'queued' } })).toBe(0);
    });

    it('sends while there is allowance left', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 5 });
      await prisma.message.deleteMany({});
      await insert({ created_at: new Date() });
      expect((await sendManual()).status).toBe(201);
    });
  });

  describe('confirmations and reminders', () => {
    it('are always sent through the clinic’s own channel, and counted', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 5 });
      await used(8);
      source('own');
      expect(await automatic('appointment_reminder_24h', 'appointment_reminder')).toMatchObject({ status: 'queued' });
      expect(await automatic('appointment_confirmation', 'appointment_confirmation')).toMatchObject({ status: 'queued' });
    });

    it('go through the platform channel up to 110 %, then are skipped with the plan-limit reason', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 10 });
      source('platform_default');
      await used(10);
      expect(await automatic('appointment_reminder_24h', 'appointment_reminder')).toMatchObject({ status: 'queued' });
      await used(11);
      const skipped = await automatic('appointment_reminder_24h', 'appointment_reminder');
      expect(skipped).toMatchObject({ status: 'skipped', reason: 'message.skip.plan_limit' });
      const row = await prisma.message.findUniqueOrThrow({ where: { id: (skipped as { message_id: string }).message_id } });
      expect(row).toMatchObject({ status: 'skipped', error_message: 'message.skip.plan_limit' });
    });

    it('a skipped message is not counted against the allowance', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 10 });
      await used(0);
      await insert({ status: 'skipped', error_message: 'message.skip.opted_out' });
      expect((await limitService.usage(ctx.organizationId, NOW)).messages_per_month).toBe(0);
    });
  });

  describe('other automations', () => {
    it.each(['own', 'platform_default'] as const)('are refused at 100 %% on the %s channel', async (kind) => {
      await useLimits(ctx.organizationId, { messages_per_month: 4 });
      await used(4);
      source(kind);
      expect(await automatic('invoice_issued', 'payment_reminder')).toMatchObject({ status: 'skipped', reason: 'message.skip.plan_limit' });
      await used(3);
      expect(await automatic('invoice_issued', 'payment_reminder')).toMatchObject({ status: 'queued' });
    });
  });

  describe('campaigns', () => {
    let campaignPatient: string;
    const createCampaign = async (tag: string) => {
      const segment = await prisma.savedSegment.create({
        data: { organization_id: ctx.organizationId, name: `Segment ${tag}`, filters: { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: tag }] }, created_by: ctx.userId },
      });
      const input = { channel: 'sms', content: { en: { body: 'Offer {{patient_first_name}}' }, ar: { body: 'عرض {{patient_first_name}}' } } } as CampaignInput;
      return asOrg(ctx.organizationId, () => createCampaignIn(segment.id, input, { id: ctx.userId, organization_id: ctx.organizationId, branch_id: ctx.branchId }, { ip_address: null, user_agent: null }, OPEN));
    };

    beforeAll(async () => {
      const row = await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: 'P-LIM-C1', first_name: 'Huda', last_name: 'Ali', phone: '0507654321', tags: ['promo'], preferred_language: 'en', gender: 'female', date_of_birth: parseDate('1990-01-01') },
      });
      campaignPatient = row.id;
      await prisma.marketingConsent.create({ data: { patient_id: row.id, marketing_opt_in: true } });
    });

    it('holds at the cap — recipients stay pending — and resumes when the allowance returns', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 3 });
      await used(3);
      const created = await createCampaign('promo');
      const id = created.id as string;
      await runCampaignTick(OPEN);
      await runCampaignTick(new Date(OPEN.getTime() + 60_000));
      const held = await prisma.campaign.findUniqueOrThrow({ where: { id } });
      expect(held).toMatchObject({ status: 'sending', hold_reason: 'plan_limit' });
      expect(held.held_at).not.toBeNull();
      expect(await prisma.campaignRecipient.count({ where: { campaign_id: id, status: 'pending' } })).toBe(1);

      await useLimits(ctx.organizationId, { messages_per_month: 50 });
      const tick = await runCampaignTick(new Date(OPEN.getTime() + 120_000));
      expect(tick.released).toBe(1);
      const resumed = await prisma.campaign.findUniqueOrThrow({ where: { id } });
      expect(resumed.hold_reason).toBeNull();
      expect(resumed.held_at).toBeNull();
      expect((await prisma.campaignRecipient.findFirstOrThrow({ where: { campaign_id: id, patient_id: campaignPatient } })).status).toBe('released');
    });
  });

  describe('the month', () => {
    it('restarts on the first day in the organisation’s time zone (Asia/Riyadh)', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 2 });
      await prisma.message.deleteMany({});
      // 23:30 on 30 September and 00:30 on 1 October, Riyadh time.
      await insert({ created_at: new Date('2026-09-30T20:30:00.000Z') });
      await insert({ created_at: new Date('2026-09-30T21:30:00.000Z') });
      expect((await limitService.usage(ctx.organizationId, new Date('2026-10-05T07:00:00.000Z'))).messages_per_month).toBe(1);
      expect((await limitService.usage(ctx.organizationId, new Date('2026-09-30T10:00:00.000Z'))).messages_per_month).toBe(1);
      expect((await limitService.usage(ctx.organizationId, new Date('2026-11-02T07:00:00.000Z'))).messages_per_month).toBe(0);
      const decision = await limitService.messageDecision(ctx.organizationId, { source: 'manual', channelSource: 'own' }, new Date('2026-11-02T07:00:00.000Z'));
      expect(decision).toMatchObject({ decision: 'allow', used: 0, allowed: 2 });
    });
  });

  describe('notices', () => {
    it('fire at 80 % and 100 % once a month, to the plan holders and the Owners, and an upgrade re-arms them', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 10 });
      const now = new Date();
      await prisma.message.deleteMany({});
      for (let i = 0; i < 7; i += 1) await insert({ created_at: now });
      expect((await sendManual()).status).toBe(201);
      expect(await notices('80')).toBeGreaterThan(0);
      const first = await notices('80');
      expect(outbox.some((m) => m.to === 'admin@test.clinic' && /close to a plan limit/i.test(m.subject))).toBe(true);
      expect((await sendManual()).status).toBe(201);
      expect(await notices('80')).toBe(first);

      expect((await sendManual()).status).toBe(201);
      expect(await notices('100')).toBeGreaterThan(0);
      const second = await notices('100');
      expect((await sendManual()).status).toBe(403);
      expect(await notices('100')).toBe(second);

      await useLimits(ctx.organizationId, { messages_per_month: 12 });
      await limitService.rearmNotices(ctx.organizationId);
      expect((await sendManual()).status).toBe(201);
      expect((await sendManual()).status).toBe(201);
      expect(await notices('100')).toBeGreaterThan(second);
    });

    it('tell the clinic once that reminders stopped', async () => {
      await useLimits(ctx.organizationId, { messages_per_month: 4 });
      source('platform_default');
      await used(5);
      expect(await automatic('appointment_reminder_24h', 'appointment_reminder')).toMatchObject({ status: 'skipped' });
      expect(await automatic('appointment_reminder_24h', 'appointment_reminder')).toMatchObject({ status: 'skipped' });
      expect(await notices('stopped')).toBeGreaterThan(0);
      const once = await notices('stopped');
      expect(await automatic('appointment_reminder_24h', 'appointment_reminder')).toMatchObject({ status: 'skipped' });
      expect(await notices('stopped')).toBe(once);
      expect(outbox.filter((m) => /reminders stopped/i.test(m.subject))).toHaveLength(1);
    });
  });
});
