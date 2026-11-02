import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, bearer, loginAs, type SeededContext, asOrg } from '../setup/auth';
import { msgWith } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { render } from '../../src/shared/message-placeholders';
import { resetChannels, sentMessages } from '../../src/shared/channels';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { messagesQueue, processMessage } from '../../src/modules/message/message.queue';
import { queueCampaignMessage, type CampaignContent } from '../../src/modules/message/message.service';
import { createCampaign as createCampaignIn, type CampaignInput } from '../../src/modules/campaign/campaign.service';
import { runCampaignTick } from '../../src/modules/campaign/campaign.runner';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { CAMPAIGN_LIMITS } from '../../src/modules/campaign/campaign.constants';
import { CAMPAIGN_TICK_PATTERN } from '../../src/modules/campaign/campaign.queue';

/**
 * 024 T025 (MVP v1.19 §14 rules 14–18, §21 #4–#7 and #10, research R9/R10/R14; SC-003): the once-a-minute campaign runner
 * with a fixed clock — a due campaign starts only inside the organisation's marketing window (Asia/Riyadh, 09:00–21:00 =
 * 06:00–18:00 UTC), records every matched patient as pending or excluded with the reason, is cancelled by the system when
 * it is too large, has nobody eligible or lost its channel (its creator told once); recipients are released at most
 * `rate` a tick per organisation, oldest campaign first, only inside the window, each through the 023 message pipeline
 * (rendered in the patient's language, the opt-out line, one marketing message per patient per day); two runners never
 * write two messages; a campaign without pending recipients completes and tells its creator once.
 */

const BRANCH_PHONE = '+966112345678';
const at = (iso: string) => new Date(iso);
/** 10:00 in Riyadh on 8 October 2026 — inside the default marketing window. */
const OPEN = at('2026-10-08T07:00:00.000Z');

type PatientOver = Partial<{
  lang: 'ar' | 'en'; marketing: boolean | null; whatsapp_opt_in: boolean; sms_opt_in: boolean; whatsapp_number: string | null; email: string | null;
  phone: string; first_name_ar: string; last_name_ar: string;
}>;

describe('campaign runner', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - these are called outside a request, so they run as the seeded organisation.
  const createCampaign: typeof createCampaignIn = (...args: Parameters<typeof createCampaignIn>) => asOrg(ctx.organizationId, () => (createCampaignIn as (...a: unknown[]) => unknown)(...args)) as never;
  let owner: string;
  let counter = 0;

  const actor = () => ({ id: ctx.userId, organization_id: ctx.organizationId, branch_id: ctx.branchId });
  const META = { ip_address: null, user_agent: null };
  const templateOf = (seed_key: string) => prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key } });

  const patient = async (tag: string, number: string, over: PatientOver = {}) => {
    counter += 1;
    const { lang = 'ar', marketing = true, whatsapp_opt_in, sms_opt_in, ...rest } = over;
    const row = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId,
        patient_number: number,
        first_name: `First${number}`,
        last_name: 'Patient',
        phone: `+9665030${String(10_000 + counter).slice(-5)}`,
        gender: 'male',
        date_of_birth: parseDate('1980-01-01'),
        preferred_language: lang,
        tags: [tag],
        ...rest,
      },
    });
    if (marketing !== null) {
      await prisma.marketingConsent.create({
        data: { patient_id: row.id, marketing_opt_in: marketing, ...(whatsapp_opt_in === undefined ? {} : { whatsapp_opt_in }), ...(sms_opt_in === undefined ? {} : { sms_opt_in }) },
      });
    }
    return row.id;
  };

  const segment = async (tag: string) => {
    counter += 1;
    return (
      await prisma.savedSegment.create({
        data: {
          organization_id: ctx.organizationId, name: `Segment ${tag} ${counter}`, filters: { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: tag }] },
          created_by: ctx.userId,
        },
      })
    ).id;
  };

  const campaign = async (tag: string, now: Date, input: Partial<CampaignInput> = {}) =>
    createCampaign(await segment(tag), { channel: 'sms', content: { ar: { body: 'عرض {{patient_first_name}}' }, en: { body: 'Offer {{patient_first_name}}' } }, ...input } as CampaignInput, actor(), META, now);

  const campaignRow = (id: string) => prisma.campaign.findUniqueOrThrow({ where: { id } });
  const recipients = async (id: string) =>
    Object.fromEntries(
      (await prisma.campaignRecipient.findMany({ where: { campaign_id: id }, select: { patient_id: true, status: true, exclusion: true, message_id: true } })).map((r) => [r.patient_id, r])
    );
  const notificationsOf = (id: string) => prisma.notification.findMany({ where: { event_key: `campaign:${id}` } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, OPEN);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { name_ar: 'عيادة الاختبار' } });
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { phone: BRANCH_PHONE } });
    owner = await loginAs(app);
  });
  beforeEach(() => resetChannels());
  // Each test owns its campaigns: whatever one leaves scheduled or sending is set aside so the next one's ticks start clean.
  afterEach(async () => {
    await prisma.campaign.updateMany({ where: { status: { in: ['scheduled', 'sending'] } }, data: { status: 'cancelled', cancel_reason: 'user' } });
  });
  afterAll(disconnectDb);

  it('runs every minute', () => {
    expect(CAMPAIGN_TICK_PATTERN).toBe('* * * * *');
  });

  // E1 (audit C6-13, MVP §25 P33): a tool module the plan no longer includes is refused entirely - a downgraded clinic's campaigns neither start nor release.
  it('starts and releases nothing for a clinic whose plan no longer includes segmentation; they resume when it is back', async () => {
    const w = await patient('ent', 'ENT-1');
    const created = await campaign('ent', OPEN);
    const spy = jest.spyOn(entitlementService, 'hasModule').mockImplementation(async (_org, key) => key !== 'core.segmentation');
    try {
      const refused = await runCampaignTick(OPEN, { rate: 5 });
      expect(refused).toMatchObject({ started: 0, released: 0, cancelled: 0 });
      expect((await campaignRow(created.id)).status).toBe('scheduled');
      expect(await prisma.campaignRecipient.count({ where: { campaign_id: created.id } })).toBe(0);
    } finally {
      spy.mockRestore();
    }
    const resumed = await runCampaignTick(at('2026-10-08T07:01:00.000Z'), { rate: 5 });
    expect(resumed).toMatchObject({ started: 1, released: 1 });
    expect((await recipients(created.id))[w].status).toBe('released');
  });

  it('starts a due campaign only inside the marketing window (§21 #7): every matched patient pending or excluded with the reason', async () => {
    const w1 = await patient('win', 'W-1');
    const w2 = await patient('win', 'W-2', { lang: 'en', whatsapp_opt_in: false });
    const w3 = await patient('win', 'W-3', { whatsapp_number: '12345' });
    const w4 = await patient('win', 'W-4', { marketing: null });
    const w5 = await patient('win', 'W-5', { lang: 'en' });
    // 21:30 in Riyadh: the window (09:00–21:00) has closed.
    const late = at('2026-10-08T18:30:00.000Z');
    const created = await campaign('win', late, { channel: 'whatsapp' });
    expect(created).toMatchObject({ status: 'scheduled', scheduled_at: late });
    const future = await campaign('win', late, { channel: 'sms', start_at: '2026-10-10T07:00:00.000Z' });

    await runCampaignTick(late, { rate: 0 });
    await runCampaignTick(at('2026-10-09T05:59:00.000Z'), { rate: 0 }); // 08:59
    expect((await campaignRow(created.id)).status).toBe('scheduled');
    expect(await prisma.campaignRecipient.count({ where: { campaign_id: created.id } })).toBe(0);

    const opening = at('2026-10-09T06:00:00.000Z'); // 09:00
    const result = await runCampaignTick(opening, { rate: 0 });
    expect(result).toMatchObject({ started: 1, released: 0 });
    expect(await campaignRow(created.id)).toMatchObject({
      status: 'sending',
      started_at: opening,
      matched_count: 5,
      eligible_count: 2,
      excluded_counts: { channel_opted_out: 1, no_recipient: 1, no_marketing_consent: 1 },
    });
    expect(await recipients(created.id)).toEqual({
      [w1]: { patient_id: w1, status: 'pending', exclusion: null, message_id: null },
      [w2]: { patient_id: w2, status: 'excluded', exclusion: 'channel_opted_out', message_id: null },
      [w3]: { patient_id: w3, status: 'excluded', exclusion: 'no_recipient', message_id: null },
      [w4]: { patient_id: w4, status: 'excluded', exclusion: 'no_marketing_consent', message_id: null },
      [w5]: { patient_id: w5, status: 'pending', exclusion: null, message_id: null },
    });
    expect(await prisma.message.count({ where: { campaign_id: created.id } })).toBe(0);
    // A campaign scheduled for a later day waits for it.
    expect((await campaignRow(future.id)).status).toBe('scheduled');
    // A start never happens twice.
    expect((await runCampaignTick(at('2026-10-09T06:01:00.000Z'), { rate: 0 })).started).toBe(0);
    expect(await prisma.campaignRecipient.count({ where: { campaign_id: created.id } })).toBe(5);
  });

  it('cancels at the start a campaign with more than MAX_RECIPIENTS eligible (§21 #10) and tells its creator once', async () => {
    for (const n of [1, 2, 3]) await patient('cap', `CAP-${n}`);
    const created = await campaign('cap', OPEN, { name: 'Offers & more' });
    const cap = jest.replaceProperty(CAMPAIGN_LIMITS, 'MAX_RECIPIENTS', 2);
    try {
      expect(await runCampaignTick(OPEN)).toMatchObject({ cancelled: 1, released: 0 });
    } finally {
      cap.restore();
    }
    expect(await campaignRow(created.id)).toMatchObject({
      status: 'cancelled', cancel_reason: 'audience_too_large', cancelled_by: null, cancelled_at: OPEN, started_at: null, matched_count: 3, eligible_count: 3,
    });
    expect(await prisma.campaignRecipient.count({ where: { campaign_id: created.id } })).toBe(0);
    const notes = await notificationsOf(created.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      user_id: ctx.userId, type: 'system', title_key: 'notification.campaign_cancelled.title', body_key: 'notification.campaign_cancelled.body',
      params: { campaign: 'Offers & more', reason: 'audience_too_large' }, action_url: `/marketing/campaigns/${created.id}`,
    });
    await runCampaignTick(OPEN);
    expect(await notificationsOf(created.id)).toHaveLength(1);
    // The bell writes it in the reader's language, the name intact.
    const bell = await request(app).get('/api/v1/notifications').set(bearer(owner));
    const item = (bell.body.data.items as { title: string; body: string; action_url: string }[]).find((n) => n.action_url === `/marketing/campaigns/${created.id}`);
    expect(item).toMatchObject({ title: 'Campaign cancelled', body: 'Offers & more was cancelled: more patients could receive it than a campaign may reach' });
  });

  it('cancels at the start a campaign nobody may receive any more, and one whose channel is no longer set up', async () => {
    const gone = await patient('nobody', 'NB-1');
    const nobody = await campaign('nobody', OPEN);
    await prisma.marketingConsent.update({ where: { patient_id: gone }, data: { marketing_opt_in: false } });

    await patient('chan', 'CH-1', { email: 'ch1@test.clinic' });
    const channel = await campaign('chan', OPEN, { channel: 'email', content: { en: { body: 'Offer', subject: 'News' } } });
    const saved = env.EMAIL_PROVIDER;
    Object.assign(env as unknown as Record<string, string>, { EMAIL_PROVIDER: 'none' });
    try {
      await runCampaignTick(OPEN);
    } finally {
      Object.assign(env as unknown as Record<string, string>, { EMAIL_PROVIDER: saved });
    }
    expect(await campaignRow(nobody.id)).toMatchObject({ status: 'cancelled', cancel_reason: 'no_eligible_recipients', matched_count: 1, eligible_count: 0 });
    expect(await campaignRow(channel.id)).toMatchObject({ status: 'cancelled', cancel_reason: 'channel_unavailable' });
    expect((await notificationsOf(nobody.id))[0].params).toEqual({ campaign: nobody.name, reason: 'no_eligible_recipients' });
    expect((await notificationsOf(channel.id))[0].params).toEqual({ campaign: channel.name, reason: 'channel_unavailable' });
  });

  it('releases at most `rate` a tick per organisation, oldest campaign first, only inside the window; the rest at the next opening', async () => {
    const a = [await patient('rateA', 'RA-1'), await patient('rateA', 'RA-2'), await patient('rateA', 'RA-3')];
    const b = await patient('rateB', 'RB-1');
    const created = at('2026-10-10T17:58:00.000Z'); // 20:58
    const older = await campaign('rateA', created);
    const newer = await campaign('rateB', created);

    expect(await runCampaignTick(at('2026-10-10T17:59:00.000Z'), { rate: 2 })).toMatchObject({ started: 2, released: 2 });
    const first = await recipients(older.id);
    expect([a[0], a[1], a[2]].map((id) => first[id].status)).toEqual(['released', 'released', 'pending']);
    expect((await recipients(newer.id))[b].status).toBe('pending');

    // 21:00 and 08:59: outside the window — nothing.
    for (const outside of ['2026-10-10T18:00:00.000Z', '2026-10-11T05:59:00.000Z']) {
      expect((await runCampaignTick(at(outside), { rate: 2 })).released).toBe(0);
    }
    expect(await prisma.message.count({ where: { campaign_id: { in: [older.id, newer.id] } } })).toBe(2);

    const opening = at('2026-10-11T06:00:00.000Z');
    expect(await runCampaignTick(opening, { rate: 2 })).toMatchObject({ released: 2, completed: 2 });
    const messages = await prisma.message.findMany({ where: { campaign_id: { in: [older.id, newer.id] } }, select: { patient_id: true, dedup_key: true } });
    const keyOf = Object.fromEntries(messages.map((m) => [m.patient_id, m.dedup_key]));
    expect(keyOf).toEqual({
      [a[0]]: `mkt:${a[0]}:2026-10-10`, [a[1]]: `mkt:${a[1]}:2026-10-10`, [a[2]]: `mkt:${a[2]}:2026-10-11`, [b]: `mkt:${b}:2026-10-11`,
    });
    expect((await campaignRow(older.id)).status).toBe('completed');
    expect((await campaignRow(newer.id)).completed_at).toEqual(opening);
  });

  it('writes each message as the campaign’s — the patient’s language, the opt-out line, the creator, the daily key — never touching the manual limits (FR-022)', async () => {
    const m1 = await patient('msg', 'MS-1', { first_name_ar: 'منى', last_name_ar: 'سالم' });
    const m2 = await patient('msg', 'MS-2', { lang: 'en' });
    const ar = await templateOf('marketing.sms.ar');
    const en = await templateOf('marketing.sms.en');
    const created = await campaign('msg', OPEN, { content: { ar: { template_id: ar.id, custom_message: 'خصم' }, en: { template_id: en.id, custom_message: 'Discount' } } });
    const counters = await redis.keys('rl:msg:*');
    if (counters.length) await redis.del(...counters);

    expect(await runCampaignTick(OPEN)).toMatchObject({ started: 1, released: 2, completed: 1 });
    const rows = await prisma.message.findMany({ where: { campaign_id: created.id } });
    const byPatient = Object.fromEntries(rows.map((r) => [r.patient_id, r]));
    const line = (lang: 'ar' | 'en') => `\n\n${msgWith('campaign.opt_out.sms', { phone: BRANCH_PHONE }, lang)}`;
    expect(byPatient[m1]).toMatchObject({
      campaign_id: created.id, template_id: ar.id, template_type: 'marketing', trigger: null, sent_by: ctx.userId, status: 'queued', channel: 'sms', language: 'ar',
      dedup_key: `mkt:${m1}:2026-10-08`, branch_id: ctx.branchId, related_entity_type: null, related_entity_id: null,
      body: `${render(ar.body, { patient_first_name: 'منى', clinic_name: 'عيادة الاختبار', custom_message: 'خصم' }).text}${line('ar')}`,
      template_params: ar.variables.map((v) => ({ patient_first_name: 'منى', clinic_name: 'عيادة الاختبار', custom_message: 'خصم' })[v] ?? ''),
    });
    expect(byPatient[m2]).toMatchObject({
      language: 'en', template_id: en.id, body: `${render(en.body, { patient_first_name: 'FirstMS-2', clinic_name: 'Test Clinic', custom_message: 'Discount' }).text}${line('en')}`,
    });
    const recipientRows = await recipients(created.id);
    expect(recipientRows[m1]).toMatchObject({ status: 'released', message_id: byPatient[m1].id });
    expect(await prisma.campaignRecipient.findFirst({ where: { campaign_id: created.id, patient_id: m1 }, select: { released_at: true } })).toEqual({ released_at: OPEN });
    // Enqueued for the send worker; no manual rate-limit counter moved.
    expect(await messagesQueue().getJob(byPatient[m1].id)).toBeDefined();
    expect(await redis.keys('rl:msg:*')).toEqual([]);

    // The worker sends it as a marketing message with the line.
    expect(await processMessage(byPatient[m1].id, OPEN)).toBe('sent');
    expect(sentMessages[0]).toMatchObject({ id: byPatient[m1].id, marketing: true, body: byPatient[m1].body });

    // Only an Arabic text: the English patient gets it ("else the other"), another day.
    const day = at('2026-10-12T07:00:00.000Z');
    const arOnly = await campaign('msg', day, { content: { ar: { body: 'عرض خاص' } } });
    await runCampaignTick(day);
    const second = await prisma.message.findFirstOrThrow({ where: { campaign_id: arOnly.id, patient_id: m2 } });
    expect(second).toMatchObject({ language: 'ar', template_id: null, body: `عرض خاص${line('ar')}`, dedup_key: `mkt:${m2}:2026-10-12` });
  });

  it('excludes at release a patient whose consent or file changed since the start (§21 #4)', async () => {
    const l = [await patient('late', 'LT-1'), await patient('late', 'LT-2'), await patient('late', 'LT-3'), await patient('late', 'LT-4')];
    const created = await campaign('late', OPEN);
    await runCampaignTick(OPEN, { rate: 0 });
    expect((await campaignRow(created.id)).eligible_count).toBe(4);

    await prisma.marketingConsent.update({ where: { patient_id: l[0] }, data: { marketing_opt_in: false } });
    await prisma.marketingConsent.update({ where: { patient_id: l[1] }, data: { sms_opt_in: false } });
    await prisma.patient.update({ where: { id: l[2] }, data: { status: 'inactive' } });
    await prisma.patient.update({ where: { id: l[3] }, data: { phone: '000' } });
    const next = at('2026-10-08T07:01:00.000Z');
    expect(await runCampaignTick(next)).toMatchObject({ released: 0, excluded: 4, completed: 1 });

    expect(Object.values(await recipients(created.id)).map((r) => [r.status, r.exclusion])).toEqual(
      expect.arrayContaining([
        ['excluded', 'no_marketing_consent'], ['excluded', 'channel_opted_out'], ['excluded', 'patient_inactive'], ['excluded', 'no_recipient'],
      ])
    );
    expect(await prisma.message.count({ where: { patient_id: { in: l } } })).toBe(0);
    expect(await campaignRow(created.id)).toMatchObject({
      status: 'completed', completed_at: next, excluded_counts: { no_marketing_consent: 1, channel_opted_out: 1, patient_inactive: 1, no_recipient: 1 },
    });
    const notes = await notificationsOf(created.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title_key: 'notification.campaign_completed.title', params: { campaign: created.name, count: 0, failed: 4 } });
  });

  it('gives a patient in two campaigns the same day only the first (§21 #5)', async () => {
    const d = await patient('twice', 'TW-1');
    const first = await campaign('twice', OPEN);
    const second = await campaign('twice', OPEN, { channel: 'whatsapp' });
    expect(await runCampaignTick(OPEN)).toMatchObject({ started: 2, released: 1, excluded: 1, completed: 2 });
    expect((await recipients(first.id))[d]).toMatchObject({ status: 'released' });
    expect((await recipients(second.id))[d]).toMatchObject({ status: 'excluded', exclusion: 'already_contacted_today' });
    expect(await prisma.message.count({ where: { patient_id: d } })).toBe(1);
    expect((await campaignRow(second.id)).excluded_counts).toEqual({ already_contacted_today: 1 });
  });

  it('sends nothing to a matched patient without marketing consent — excluded, no message, nothing in their history (§21 #3)', async () => {
    const agreed = await patient('consent3', 'NC-1');
    const noRecord = await patient('consent3', 'NC-2', { marketing: null });
    const refused = await patient('consent3', 'NC-3', { marketing: false });
    const created = await campaign('consent3', OPEN);
    expect(await runCampaignTick(OPEN)).toMatchObject({ started: 1, released: 1, completed: 1 });
    const rows = await recipients(created.id);
    expect(rows[agreed]).toMatchObject({ status: 'released' });
    for (const id of [noRecord, refused]) {
      expect(rows[id]).toMatchObject({ status: 'excluded', exclusion: 'no_marketing_consent', message_id: null });
      expect(await prisma.message.count({ where: { patient_id: id } })).toBe(0);
      const history = await request(app).get(`/api/v1/patients/${id}/messages`).set(bearer(owner));
      expect(history.status).toBe(200);
      expect(history.body.data.items).toEqual([]);
    }
    expect(await campaignRow(created.id)).toMatchObject({ matched_count: 3, eligible_count: 1, excluded_counts: { no_marketing_consent: 2 } });
  });

  it('sends the conditions and the text it copied, though its segment was edited then deleted and its template rewritten (§21 #8)', async () => {
    const kept = { [await patient('copied', 'CP-1', { lang: 'en' })]: 'FirstCP-1', [await patient('copied', 'CP-2', { lang: 'en' })]: 'FirstCP-2' };
    const elsewhere = await patient('elsewhere', 'CP-3', { lang: 'en' });
    const template = await templateOf('marketing.sms.en');
    const segmentId = await segment('copied');
    const created = await createCampaign(
      segmentId, { channel: 'sms', content: { en: { template_id: template.id, custom_message: 'Autumn offer' } } } as CampaignInput, actor(), META, OPEN
    );
    // After the creation: the segment selects someone else, then is deleted; the template is rewritten.
    await prisma.savedSegment.update({ where: { id: segmentId }, data: { filters: { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'elsewhere' }] } } });
    await prisma.savedSegment.update({ where: { id: segmentId }, data: { deleted_at: OPEN } });
    await prisma.messageTemplate.update({ where: { id: template.id }, data: { body: 'Edited {{patient_first_name}}' } });
    try {
      expect(await runCampaignTick(OPEN)).toMatchObject({ started: 1, released: 2, completed: 1 });
      expect(await campaignRow(created.id)).toMatchObject({ status: 'completed', matched_count: 2 });
      const messages = await prisma.message.findMany({ where: { campaign_id: created.id }, select: { patient_id: true, body: true } });
      expect(messages.map((m) => m.patient_id).sort()).toEqual(Object.keys(kept).sort());
      const line = `\n\n${msgWith('campaign.opt_out.sms', { phone: BRANCH_PHONE }, 'en')}`;
      for (const m of messages) {
        expect(m.body).toBe(`${render(template.body, { patient_first_name: kept[m.patient_id], clinic_name: 'Test Clinic', custom_message: 'Autumn offer' }).text}${line}`);
      }
      expect(await prisma.message.count({ where: { patient_id: elsewhere } })).toBe(0);
    } finally {
      await prisma.messageTemplate.update({ where: { id: template.id }, data: { body: template.body } });
    }
  });

  it('writes one message per recipient when two runners tick at once (§21 #6, SC-003)', async () => {
    const ids = [await patient('dup', 'DU-1'), await patient('dup', 'DU-2'), await patient('dup', 'DU-3')];
    const created = await campaign('dup', OPEN);
    await Promise.all([runCampaignTick(OPEN, { rate: 2 }), runCampaignTick(OPEN, { rate: 2 })]);
    await runCampaignTick(at('2026-10-08T07:01:00.000Z'), { rate: 2 });
    const messages = await prisma.message.findMany({ where: { campaign_id: created.id }, select: { patient_id: true } });
    expect(messages.map((m) => m.patient_id).sort()).toEqual([...ids].sort());
    expect((await campaignRow(created.id)).status).toBe('completed');

    // The database decides, whatever the lock: two releases of one recipient at once write one message (idempotent).
    const solo = await patient('dup2', 'DU2-1');
    const other = await campaign('dup2', OPEN);
    const row = await campaignRow(other.id);
    const input = { organization_id: ctx.organizationId, campaign_id: other.id, patient_id: solo, channel: 'sms' as const, content: row.content as unknown as CampaignContent, sent_by: ctx.userId };
    const [x, y] = await Promise.all([queueCampaignMessage(input, OPEN), queueCampaignMessage(input, OPEN)]);
    expect(x).toMatchObject({ status: 'queued' });
    expect(y).toEqual(x);
    expect(await prisma.message.count({ where: { patient_id: solo } })).toBe(1);
  });

  it('completes a campaign without pending recipients and tells its creator once, with the totals', async () => {
    await patient('done', 'DN-1');
    await patient('done', 'DN-2');
    await patient('done', 'DN-3', { marketing: false });
    const created = await campaign('done', OPEN, { name: 'Autumn' });
    await runCampaignTick(OPEN);
    expect(await campaignRow(created.id)).toMatchObject({ status: 'completed', completed_at: OPEN, matched_count: 3, eligible_count: 2 });
    await runCampaignTick(at('2026-10-08T07:05:00.000Z'));
    const notes = await notificationsOf(created.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: 'system', title_key: 'notification.campaign_completed.title', params: { campaign: 'Autumn', count: 2, failed: 1 }, action_url: `/marketing/campaigns/${created.id}` });
    const bell = await request(app).get('/api/v1/notifications').set(bearer(owner));
    expect((bell.body.data.items as { title: string; body: string; action_url: string }[]).find((n) => n.action_url === `/marketing/campaigns/${created.id}`)).toMatchObject({
      title: 'Campaign finished',
      body: 'Autumn has finished: 2 messages released for sending, 1 excluded',
    });
  });
});
