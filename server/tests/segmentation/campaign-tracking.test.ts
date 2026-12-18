import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext, asOrg } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { resetChannels } from '../../src/shared/channels';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { processMessage } from '../../src/modules/message/message.queue';
import { createCampaign as createCampaignIn } from '../../src/modules/campaign/campaign.service';
import { runCampaignTick } from '../../src/modules/campaign/campaign.runner';

/**
 * 024 T033 (MVP v1.19 §14 rules 15–18, §18 *Campaign transitions*, §21 #9; FR-019, FR-020; contracts/endpoints.md
 * *Campaigns*): following and stopping a campaign — the list (status filter, paging, newest first), the detail (its
 * counts; the messages by status equal the released recipients' messages grouped), the recipients (status filter, the
 * message's state, paging) and the cancel (scheduled or sending → cancelled by the user; completed / cancelled → 409; no
 * body; afterwards the runner releases nothing more and the queued messages are skipped). Segmentation Read reads,
 * Segmentation Write **and** Messages Send cancel; another organisation's campaign does not exist.
 */

type FieldError = { field: string; message: string };

/** 10:00 in Riyadh on 8 October 2026 — inside the default marketing window (09:00–21:00). */
const OPEN = new Date('2026-10-08T07:00:00.000Z');
const META = { ip_address: null, user_agent: null };

/** `Campaign` + the copied conditions (`filters`) + the messages by status. */
const CAMPAIGN_KEYS = [
  'cancel_reason', 'cancelled_at', 'cancelled_by', 'channel', 'completed_at', 'content', 'created_at', 'created_by', 'eligible_count', 'excluded_counts', 'filters',
  'id', 'languages', 'matched_count', 'messages', 'name', 'released_count', 'scheduled_at', 'segment', 'started_at', 'status',
];
const TRACKED = { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'trk' }] };

describe('campaigns — following and stopping', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - these are called outside a request, so they run as the seeded organisation.
  const createCampaign: typeof createCampaignIn = (...args: Parameters<typeof createCampaignIn>) => asOrg(ctx.organizationId, () => (createCampaignIn as (...a: unknown[]) => unknown)(...args)) as never;
  let owner: string;
  let admin: string;
  let receptionist: string;
  const others = {} as Record<'doctor' | 'assistant' | 'accountant', string>;
  let segmentId: string;
  /** The campaign the runner started at OPEN: six matched, four eligible, two released. */
  let liveId: string;
  let scheduledId: string;
  let completedId: string;
  let cancelledId: string;
  let otherOrgCampaignId: string;
  const patients = {} as Record<'t1' | 't2' | 't3' | 't4' | 't5' | 't6', string>;

  const get = (token: string, path: string) => request(app).get(`/api/v1${path}`).set(bearer(token));
  const cancel = (token: string, id: string, body?: Record<string, unknown>) => {
    const req = request(app).post(`/api/v1/campaigns/${id}/cancel`).set(bearer(token));
    return body ? req.send(body) : req;
  };
  const fieldError = (res: request.Response, name: string) => (res.body.error as FieldError[] | undefined)?.find((e) => e.field === name)?.message;

  const fixedCampaign = (name: string, status: 'scheduled' | 'sending' | 'completed' | 'cancelled', created_at: Date, over: Record<string, unknown> = {}) =>
    prisma.campaign.create({
      data: {
        organization_id: ctx.organizationId, segment_id: segmentId, name, filters: { logic: 'AND', conditions: [] }, channel: 'whatsapp',
        content: { ar: { template_id: null, template_name: null, subject: null, body: 'عرض', variables: [], whatsapp_template_name: null, custom_message: null } },
        status, scheduled_at: new Date(OPEN.getTime() + 2 * 86_400_000), created_by: ctx.userId, created_at, ...over,
      },
    });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, OPEN);
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { phone: '+966112345678' } });
    owner = await loginAs(app);
    admin = (await createUserWithRoles(app, ctx, ['admin'])).token;
    receptionist = (await createUserWithRoles(app, ctx, ['receptionist'])).token;
    for (const slug of ['doctor', 'assistant', 'accountant'] as const) others[slug] = (await createUserWithRoles(app, ctx, [slug])).token;

    // T-1…T-4 agreed to marketing (SMS); T-5 did not; T-6 opted out of SMS.
    const patient = async (number: string, consent: { marketing_opt_in: boolean; sms_opt_in?: boolean }) => {
      const row = await prisma.patient.create({
        data: {
          branch_id: ctx.branchId, patient_number: number, first_name: `First${number}`, last_name: 'Patient', phone: `+96650300${number.slice(-1)}000`,
          gender: 'female', date_of_birth: parseDate('1985-05-05'), preferred_language: 'en', tags: ['trk'],
        },
      });
      await prisma.marketingConsent.create({ data: { patient_id: row.id, ...consent } });
      return row.id;
    };
    patients.t1 = await patient('T-1', { marketing_opt_in: true });
    patients.t2 = await patient('T-2', { marketing_opt_in: true });
    patients.t3 = await patient('T-3', { marketing_opt_in: true });
    patients.t4 = await patient('T-4', { marketing_opt_in: true });
    patients.t5 = await patient('T-5', { marketing_opt_in: false });
    patients.t6 = await patient('T-6', { marketing_opt_in: true, sms_opt_in: false });

    segmentId = (
      await prisma.savedSegment.create({
        data: { organization_id: ctx.organizationId, name: 'Tracked', filters: TRACKED, created_by: ctx.userId },
      })
    ).id;

    // Older campaigns of the organisation (their own creation times), and one of another organisation.
    scheduledId = (await fixedCampaign('Next week', 'scheduled', new Date('2026-09-01T08:00:00.000Z'))).id;
    completedId = (
      await fixedCampaign('Summer offer', 'completed', new Date('2026-09-02T08:00:00.000Z'), { started_at: new Date('2026-09-02T09:00:00.000Z'), completed_at: new Date('2026-09-02T09:05:00.000Z') })
    ).id;
    cancelledId = (
      await fixedCampaign('Stopped offer', 'cancelled', new Date('2026-09-03T08:00:00.000Z'), { cancelled_at: new Date('2026-09-03T08:30:00.000Z'), cancel_reason: 'user', cancelled_by: ctx.userId })
    ).id;

    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other-track@test.clinic', phone: '+966500000078' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTHER' } });
    const otherOwner = await prisma.user.create({
      data: { organization_id: other.id, branch_id: otherBranch.id, email: 'owner-other-track@test.clinic', password_hash: 'x', first_name: 'Other', last_name: 'Owner' },
    });
    const otherSegment = await prisma.savedSegment.create({ data: { organization_id: other.id, name: 'Theirs', filters: { logic: 'AND', conditions: [] }, created_by: otherOwner.id } });
    otherOrgCampaignId = (
      await prisma.campaign.create({
        data: {
          organization_id: other.id, segment_id: otherSegment.id, name: 'Their offer', filters: { logic: 'AND', conditions: [] }, channel: 'sms',
          content: { en: { template_id: null, template_name: null, subject: null, body: 'Offer', variables: [], whatsapp_template_name: null, custom_message: null } },
          scheduled_at: new Date(OPEN.getTime() + 86_400_000), created_by: otherOwner.id,
        },
      })
    ).id;

    // The live campaign: created and started at OPEN, two recipients released in that tick (the oldest patient numbers).
    resetChannels();
    const created = await createCampaign(
      segmentId,
      { name: 'October offer', channel: 'sms', content: { en: { body: 'Offer for {{patient_first_name}}' } } },
      { id: ctx.userId, organization_id: ctx.organizationId, branch_id: ctx.branchId },
      META,
      OPEN
    );
    liveId = created.id;
    await runCampaignTick(OPEN, { rate: 2 });
    // The first message was delivered; the second is still queued.
    const first = await prisma.campaignRecipient.findFirstOrThrow({ where: { campaign_id: liveId, patient_id: patients.t1 } });
    await prisma.message.update({ where: { id: first.message_id as string }, data: { status: 'delivered', sent_at: OPEN, delivered_at: OPEN } });
  });
  afterAll(disconnectDb);

  describe('the list', () => {
    it('lists the organisation’s campaigns newest first, each with its counts (Segmentation Read)', async () => {
      const res = await get(owner, '/campaigns');
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ total: 4, skip: 0, take: 25 });
      expect(res.body.data.items.map((c: { id: string }) => c.id)).toEqual([liveId, cancelledId, completedId, scheduledId]);
      const live = res.body.data.items[0];
      expect(Object.keys(live).sort()).toEqual(CAMPAIGN_KEYS);
      expect(live).toMatchObject({
        name: 'October offer',
        segment: { id: segmentId, name: 'Tracked', deleted: false },
        channel: 'sms',
        languages: ['en'],
        status: 'sending',
        matched_count: 6,
        eligible_count: 4,
        excluded_counts: { no_marketing_consent: 1, channel_opted_out: 1 },
        released_count: 2,
        created_by: { id: ctx.userId },
        cancelled_by: null,
        messages: { queued: 1, sent: 0, delivered: 1, read: 0, failed: 0, skipped: 0 },
      });
      expect(res.body.data.items[3].messages).toEqual({ queued: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 });
      // Admin reads them too; another organisation's campaign is never listed.
      const byAdmin = await get(admin, '/campaigns');
      expect(byAdmin.status).toBe(200);
      expect(byAdmin.body.data.items.map((c: { id: string }) => c.id)).not.toContain(otherOrgCampaignId);
    });

    it('filters by status and pages', async () => {
      const completed = await get(owner, '/campaigns?status=completed');
      expect(completed.body.data).toMatchObject({ total: 1 });
      expect(completed.body.data.items.map((c: { id: string }) => c.id)).toEqual([completedId]);
      const sending = await get(owner, '/campaigns?status=sending');
      expect(sending.body.data.items.map((c: { id: string }) => c.id)).toEqual([liveId]);

      const paged = await get(owner, '/campaigns?skip=1&take=2');
      expect(paged.body.data).toMatchObject({ total: 4, skip: 1, take: 2 });
      expect(paged.body.data.items.map((c: { id: string }) => c.id)).toEqual([cancelledId, completedId]);
    });

    it('refuses an unknown status or a page size over 100 (422)', async () => {
      const bad = await get(owner, '/campaigns?status=paused');
      expect(bad.status).toBe(422);
      expect(fieldError(bad, 'status')).toBeDefined();
      expect((await get(owner, '/campaigns?take=101')).status).toBe(422);
    });
  });

  describe('the detail', () => {
    it('gives the campaign with its messages by status — equal to the released recipients’ messages grouped (FR-020)', async () => {
      // The segment edited after the campaign was created: the campaign keeps (and gives) the conditions it copied (§21 #8).
      await prisma.savedSegment.update({ where: { id: segmentId }, data: { filters: { logic: 'OR', conditions: [] } } });
      const res = await get(owner, `/campaigns/${liveId}`);
      await prisma.savedSegment.update({ where: { id: segmentId }, data: { filters: TRACKED } });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.data).sort()).toEqual(CAMPAIGN_KEYS);
      expect(res.body.data.filters).toEqual(TRACKED);
      expect(res.body.data).toMatchObject({
        id: liveId, status: 'sending', matched_count: 6, eligible_count: 4, released_count: 2, excluded_counts: { no_marketing_consent: 1, channel_opted_out: 1 },
        content: { en: { body: 'Offer for {{patient_first_name}}', template_id: null } },
      });
      const released = await prisma.campaignRecipient.findMany({ where: { campaign_id: liveId, status: 'released' }, select: { message: { select: { status: true } } } });
      const grouped = { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 } as Record<string, number>;
      for (const r of released) grouped[r.message?.status as string] += 1;
      expect(res.body.data.messages).toEqual(grouped);
      expect(grouped).toEqual({ queued: 1, sent: 0, delivered: 1, read: 0, failed: 0, skipped: 0 });
    });

    it('answers 404 for another organisation’s campaign and an unknown one, 422 for a malformed id', async () => {
      const theirs = await get(owner, `/campaigns/${otherOrgCampaignId}`);
      expect(theirs.status).toBe(404);
      expect(theirs.body.message).toBe(msg('campaign.not_found'));
      expect((await get(owner, '/campaigns/7f1e2d3c-4b5a-4c6d-8e7f-9a0b1c2d3e4f')).status).toBe(404);
      expect((await get(owner, '/campaigns/not-a-uuid')).status).toBe(422);
    });
  });

  describe('the recipients', () => {
    it('lists every matched patient by patient number with their state, reason and message', async () => {
      const res = await get(owner, `/campaigns/${liveId}/recipients`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ total: 6, skip: 0, take: 25 });
      const items = res.body.data.items as Record<string, unknown>[];
      expect(items.map((r) => (r.patient as { patient_number: string }).patient_number)).toEqual(['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6']);
      expect(Object.keys(items[0]).sort()).toEqual(['exclusion', 'id', 'message', 'patient', 'released_at', 'status']);
      expect(items[0]).toMatchObject({
        patient: { id: patients.t1, patient_number: 'T-1', name: 'FirstT-1 Patient', name_ar: null },
        status: 'released',
        exclusion: null,
        message: { status: 'delivered', delivered_at: OPEN.toISOString(), failed_at: null, error_message: null },
      });
      expect(Object.keys(items[0].message as object).sort()).toEqual(['delivered_at', 'error_message', 'failed_at', 'id', 'read_at', 'sent_at', 'status']);
      expect(items[1]).toMatchObject({ status: 'released', message: { status: 'queued' } });
      expect(items[2]).toMatchObject({ status: 'pending', exclusion: null, released_at: null, message: null });
      expect(items[4]).toMatchObject({ status: 'excluded', exclusion: 'no_marketing_consent', message: null });
      expect(items[5]).toMatchObject({ status: 'excluded', exclusion: 'channel_opted_out', message: null });
    });

    it('filters by state and pages', async () => {
      const pending = await get(owner, `/campaigns/${liveId}/recipients?status=pending`);
      expect(pending.body.data.total).toBe(2);
      expect(pending.body.data.items.map((r: { patient: { id: string } }) => r.patient.id)).toEqual([patients.t3, patients.t4]);
      const excluded = await get(owner, `/campaigns/${liveId}/recipients?status=excluded`);
      expect(excluded.body.data.items.map((r: { exclusion: string }) => r.exclusion)).toEqual(['no_marketing_consent', 'channel_opted_out']);
      const page = await get(owner, `/campaigns/${liveId}/recipients?skip=2&take=2`);
      expect(page.body.data).toMatchObject({ total: 6, skip: 2, take: 2 });
      expect(page.body.data.items.map((r: { patient: { id: string } }) => r.patient.id)).toEqual([patients.t3, patients.t4]);
      expect((await get(owner, `/campaigns/${liveId}/recipients?status=sent`)).status).toBe(422);
      expect((await get(owner, `/campaigns/${otherOrgCampaignId}/recipients`)).status).toBe(404);
    });
  });

  describe('permissions', () => {
    it('lets only Segmentation Read holders read and only Segmentation Write + Messages Send holders cancel', async () => {
      for (const token of [receptionist, others.doctor, others.assistant, others.accountant]) {
        expect((await get(token, '/campaigns')).status).toBe(403);
        expect((await get(token, `/campaigns/${liveId}`)).status).toBe(403);
        expect((await get(token, `/campaigns/${liveId}/recipients`)).status).toBe(403);
        expect((await cancel(token, scheduledId)).status).toBe(403);
      }
      expect((await prisma.campaign.findUniqueOrThrow({ where: { id: scheduledId } })).status).toBe('scheduled');
    });
  });

  describe('the cancel', () => {
    it('refuses a body (422 validation.no_body) and another organisation’s campaign (404)', async () => {
      const withBody = await cancel(owner, scheduledId, { reason: 'mistake' });
      expect(withBody.status).toBe(422);
      expect(fieldError(withBody, 'body')).toBe(msg('validation.no_body'));
      const theirs = await cancel(owner, otherOrgCampaignId);
      expect(theirs.status).toBe(404);
      expect(theirs.body.message).toBe(msg('campaign.not_found'));
      expect((await prisma.campaign.findUniqueOrThrow({ where: { id: otherOrgCampaignId } })).status).toBe('scheduled');
    });

    it('cancels a scheduled campaign (Admin), then refuses it again and a completed one (409)', async () => {
      const res = await cancel(admin, scheduledId);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: scheduledId, status: 'cancelled', cancel_reason: 'user', cancelled_by: { name: 'admin User' } });
      expect(res.body.data.cancelled_at).toBeTruthy();
      const again = await cancel(owner, scheduledId);
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(msg('campaign.not_cancellable'));
      expect((await cancel(owner, completedId)).status).toBe(409);
      expect((await cancel(owner, cancelledId)).status).toBe(409);
    });

    it('stops a sending campaign: nothing more is released and its queued messages are skipped (§21 #9); audited with the diff', async () => {
      const queued = await prisma.campaignRecipient.findFirstOrThrow({ where: { campaign_id: liveId, patient_id: patients.t2 } });
      const res = await cancel(owner, liveId);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        status: 'cancelled', cancel_reason: 'user', cancelled_by: { id: ctx.userId, name: 'Admin User' }, released_count: 2,
        messages: { queued: 1, delivered: 1 },
      });
      const row = await prisma.campaign.findUniqueOrThrow({ where: { id: liveId } });
      expect(row).toMatchObject({ status: 'cancelled', cancel_reason: 'user', cancelled_by: ctx.userId, completed_at: null });

      // The next minute's tick releases nothing and does not complete it; the pending recipients stay pending.
      const tick = await runCampaignTick(new Date(OPEN.getTime() + 60_000), { rate: 10 });
      expect(tick).toMatchObject({ released: 0, completed: 0 });
      expect(await prisma.campaignRecipient.count({ where: { campaign_id: liveId, status: 'pending' } })).toBe(2);
      expect(await prisma.message.count({ where: { campaign_id: liveId } })).toBe(2);
      expect((await prisma.campaign.findUniqueOrThrow({ where: { id: liveId } })).status).toBe('cancelled');

      // The queued message is skipped by the worker; the delivered one stays delivered.
      expect(await processMessage(queued.message_id as string, new Date(OPEN.getTime() + 120_000))).toBe('skipped');
      expect(await prisma.message.findUniqueOrThrow({ where: { id: queued.message_id as string } })).toMatchObject({
        status: 'skipped', error_message: 'message.skip.campaign_cancelled',
      });
      const detail = await get(owner, `/campaigns/${liveId}`);
      expect(detail.body.data.messages).toEqual({ queued: 0, sent: 0, delivered: 1, read: 0, failed: 0, skipped: 1 });

      // Recorded by the middleware as an update of the campaign with only what changed.
      const entry = await waitForAudit({ entity_type: 'campaign', action: 'update', entity_id: liveId });
      expect(entry.user_id).toBe(ctx.userId);
      const changes = entry.changes as Record<string, { before: unknown; after: unknown }>;
      expect(Object.keys(changes).sort()).toEqual(['cancel_reason', 'cancelled_at', 'cancelled_by', 'status']);
      expect(changes.status).toEqual({ before: 'sending', after: 'cancelled' });
      expect(changes.cancel_reason).toEqual({ before: null, after: 'user' });
      expect((changes.cancelled_by.after as { id: string }).id).toBe(ctx.userId);
    });
  });
});
