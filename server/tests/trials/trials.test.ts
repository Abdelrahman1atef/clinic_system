import request from 'supertest';
import type { OrganizationStatus, StatusCause } from '@prisma/client';
import app from '../../src/app';
import { env } from '../../src/config/env';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext, ADMIN_EMAIL } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { bannerOf, trialDaysLeft } from '../../src/shared/tenant-status';
import { runDaily } from '../../src/modules/trial/trial.service';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import * as tenantService from '../../src/modules/platform-tenant/platform-tenant.service';

/**
 * 028 T059 (FR-026-FR-030, MVP v1.23 section 25 P41-P43): trials - the state machine (trialing -> past due -> suspended
 * with cause trial_ended; extend and activate from each; an operator's suspension is never lifted by either), the daily
 * run at fixed times (notices, transitions, idempotent rerun, never an automatic cancel), the banner, clinic creation
 * as a trial.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE = env.TRIAL_GRACE_DAYS;
const at = (iso: string) => new Date(iso);
const days = (from: Date, n: number) => new Date(from.getTime() + n * DAY_MS);

let ctx: SeededContext;
let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;
let finance: PlatformSessionInfo;
let clinicToken: string;
let planId: string;

const post = (session: PlatformSessionInfo, path: string, body: object) => request(app).post(`${PLATFORM_API}/tenants/${ctx.organizationId}/${path}`).set(platformBearer(session.token)).send(body);
const setState = (status: OrganizationStatus, cause: StatusCause = 'operator', trialEndsAt: Date | null = days(new Date(), 5), changedAt: Date = new Date()) =>
  prisma.organization.update({ where: { id: ctx.organizationId }, data: { status, status_cause: cause, trial_ends_at: trialEndsAt, status_changed_at: changedAt } });
const stateOf = () => prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
const clearNotices = async () => {
  const keys = await redis.keys('trial:notice:*');
  if (keys.length) await redis.del(...keys);
};
const mailsAbout = (subject: RegExp) => outbox.filter((m) => subject.test(String(m.subject)));

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  clinicToken = await loginAs(app);
  planId = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'عيادة', limits: {}, module_keys: ['core.patients'] } })).id;
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
  finance = await platformSignIn(app, await createAdmin({ role: 'platform_finance' }));
  for (const session of [owner, support, finance]) await stepUp(app, session);
});
beforeEach(async () => {
  resetOutbox();
  await clearNotices();
  await prisma.organizationStatusChange.deleteMany({ where: { organization_id: ctx.organizationId } });
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { locale: 'en' } });
  await setState('active', 'operator', null);
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await clearNotices();
  await disconnectDb();
});

describe('extend and activate - the state machine', () => {
  const EXTENDABLE: [OrganizationStatus, StatusCause][] = [
    ['trialing', 'operator'],
    ['past_due', 'trial_ended'],
    ['suspended', 'trial_ended'],
  ];
  const NOT_EXTENDABLE: [OrganizationStatus, StatusCause][] = [
    ['active', 'operator'],
    ['cancelled', 'operator'],
    ['suspended', 'operator'],
  ];

  it.each(EXTENDABLE)('extends a %s clinic (cause %s) back to trialing with a later end', async (status, cause) => {
    await setState(status, cause, days(new Date(), -2));
    const res = await post(support, 'extend-trial', { days: 10, reason: 'Needs more time' });
    expect(res.status).toBe(200);
    const row = await stateOf();
    expect(row.status).toBe('trialing');
    expect(row.status_cause).toBe('operator');
    expect(row.trial_ends_at!.getTime()).toBeGreaterThan(days(new Date(), 9).getTime());
    if (status !== 'trialing') expect(await prisma.organizationStatusChange.count({ where: { organization_id: ctx.organizationId, to_status: 'trialing' } })).toBe(1);
  });

  it('adds days to the later of now and the current end', async () => {
    const end = days(new Date(), 5);
    await setState('trialing', 'operator', end);
    await post(support, 'extend-trial', { days: 3, reason: 'Three more' });
    expect((await stateOf()).trial_ends_at!.getTime()).toBe(end.getTime() + 3 * DAY_MS);
  });

  it('accepts an end date and refuses a past one, a missing choice and a missing reason', async () => {
    await setState('trialing');
    const target = days(new Date(), 20);
    expect((await post(support, 'extend-trial', { ends_at: target.toISOString(), reason: 'Date' })).status).toBe(200);
    expect((await stateOf()).trial_ends_at!.toISOString()).toBe(target.toISOString());
    expect((await post(support, 'extend-trial', { ends_at: days(new Date(), -1).toISOString(), reason: 'Past' })).status).toBe(400);
    expect((await post(support, 'extend-trial', { reason: 'Neither' })).status).toBe(400);
    expect((await post(support, 'extend-trial', { days: 5 })).status).toBe(400);
    expect((await post(support, 'extend-trial', { days: 91, reason: 'Too long' })).status).toBe(400);
  });

  it.each(NOT_EXTENDABLE)('refuses to extend a %s clinic (cause %s) with 409', async (status, cause) => {
    await setState(status, cause);
    const res = await post(support, 'extend-trial', { days: 5, reason: 'Nope' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/trial that can be extended/);
    expect((await stateOf()).status).toBe(status);
  });

  it.each(EXTENDABLE)('activates a %s clinic (cause %s) on a plan', async (status, cause) => {
    await setState(status, cause);
    const res = await post(finance, 'activate', { plan_id: planId, reason: 'Paid' });
    expect(res.status).toBe(200);
    const row = await stateOf();
    expect(row).toMatchObject({ status: 'active', plan_id: planId, trial_ends_at: null });
    expect(await prisma.organizationStatusChange.count({ where: { organization_id: ctx.organizationId, to_status: 'active' } })).toBe(1);
  });

  it.each(NOT_EXTENDABLE)('refuses to activate a %s clinic (cause %s) with 409', async (status, cause) => {
    await setState(status, cause);
    const res = await post(owner, 'activate', { plan_id: planId, reason: 'Nope' });
    expect(res.status).toBe(409);
    expect((await stateOf()).status).toBe(status);
  });

  it('refuses a retired or unknown plan on activate', async () => {
    await setState('trialing');
    const retired = await prisma.plan.create({ data: { code: 'old', name: 'Old', name_ar: 'قديمة', limits: {}, module_keys: [], status: 'retired' } });
    expect((await post(owner, 'activate', { plan_id: retired.id, reason: 'x' })).status).toBe(409);
    expect((await post(owner, 'activate', { plan_id: '00000000-0000-4000-8000-0000000000ff', reason: 'x' })).status).toBe(404);
  });

  it('keeps the roles: support may extend but not activate; a viewer may do neither', async () => {
    await setState('trialing');
    expect((await post(support, 'activate', { plan_id: planId, reason: 'x' })).status).toBe(403);
    const viewer = await platformSignIn(app, await createAdmin({ role: 'platform_viewer' }));
    await stepUp(app, viewer);
    expect((await post(viewer, 'extend-trial', { days: 3, reason: 'x' })).status).toBe(403);
  });

  it('writes platform audit entries for both actions', async () => {
    await setState('trialing');
    await post(support, 'extend-trial', { days: 3, reason: 'Audit me' });
    await post(owner, 'activate', { plan_id: planId, reason: 'Audit me too' });
    await settle();
    const actions = (await prisma.platformAuditLog.findMany({ where: { organization_id: ctx.organizationId }, select: { action: true } })).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['tenant.extend_trial', 'tenant.activate']));
  });
});

describe('the daily run', () => {
  const END = at('2026-11-02T10:00:00Z');

  beforeEach(async () => setState('trialing', 'operator', END, at('2026-10-19T10:00:00Z')));

  it('sends the 3-day notice once, with the date patient reminders stop', async () => {
    const first = await runDaily(at('2026-10-30T01:20:00Z'));
    expect(first).toEqual({ noticed: 1, past_due: 0, suspended: 0 });
    const mails = mailsAbout(/trial/i);
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(ADMIN_EMAIL);
    const stop = days(at('2026-11-02T00:00:00Z'), 1 + GRACE).toISOString().slice(0, 10);
    expect(String(mails[0].text)).toContain(stop);
    expect(await prisma.notification.count({ where: { organization_id: ctx.organizationId, title_key: 'notification.trial_ending.title' } })).toBe(1);

    expect(await runDaily(at('2026-10-30T01:20:00Z'))).toEqual({ noticed: 0, past_due: 0, suspended: 0 });
    expect(mailsAbout(/trial/i)).toHaveLength(1);
  });

  it('sends the last-day notice and keeps the clinic trialing through its end day', async () => {
    await runDaily(at('2026-11-02T01:20:00Z'));
    expect(mailsAbout(/last day/i)).toHaveLength(1);
    expect((await stateOf()).status).toBe('trialing');
  });

  it('does nothing on the days between', async () => {
    expect(await runDaily(at('2026-10-31T01:20:00Z'))).toEqual({ noticed: 0, past_due: 0, suspended: 0 });
    expect(mailsAbout(/trial/i)).toHaveLength(0);
  });

  it('moves to past due the day after the end, then suspends after the grace - never cancels', async () => {
    const pastDueAt = at('2026-11-03T01:20:00Z');
    const result = await runDaily(pastDueAt);
    expect(result.past_due).toBe(1);
    let row = await stateOf();
    expect(row).toMatchObject({ status: 'past_due', status_cause: 'trial_ended' });
    const history = await prisma.organizationStatusChange.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { created_at: 'asc' } });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ from_status: 'trialing', to_status: 'past_due', cause: 'trial_ended', platform_admin_id: null });
    await settle();
    expect(await prisma.platformAuditLog.count({ where: { organization_id: ctx.organizationId, action: 'trial.transition' } })).toBe(1);

    // A rerun the same day changes nothing.
    expect((await runDaily(pastDueAt)).past_due).toBe(0);

    if (GRACE >= 2) {
      const before = await runDaily(days(pastDueAt, GRACE - 1));
      expect(before.suspended).toBe(0);
      expect(mailsAbout(/will be suspended/i)).toHaveLength(1);
      expect((await stateOf()).status).toBe('past_due');
    }
    const suspended = await runDaily(days(pastDueAt, GRACE));
    expect(suspended.suspended).toBe(1);
    row = await stateOf();
    expect(row).toMatchObject({ status: 'suspended', status_cause: 'trial_ended' });

    await runDaily(days(pastDueAt, GRACE + 365));
    expect((await stateOf()).status).toBe('suspended');
  });

  it('leaves an operator-suspended or active clinic alone', async () => {
    await setState('suspended', 'operator', days(END, -30));
    expect(await runDaily(at('2027-01-01T01:20:00Z'))).toEqual({ noticed: 0, past_due: 0, suspended: 0 });
    await setState('active', 'operator', null);
    expect(await runDaily(at('2027-01-01T01:20:00Z'))).toEqual({ noticed: 0, past_due: 0, suspended: 0 });
    expect((await stateOf()).status).toBe('active');
  });

  it('a clinic extended after the transition gets its notices again for the new end', async () => {
    await runDaily(at('2026-11-03T01:20:00Z'));
    expect((await stateOf()).status).toBe('past_due');
    await post(support, 'extend-trial', { ends_at: at('2099-01-01T00:00:00Z').toISOString(), reason: 'More' });
    expect((await stateOf()).status).toBe('trialing');
    expect((await runDaily(at('2026-11-04T01:20:00Z'))).past_due).toBe(0);
  });
});

describe('the banner', () => {
  it('counts whole days left, with the end day counted and never below zero', () => {
    expect(trialDaysLeft(at('2026-11-02T23:00:00Z'), at('2026-10-30T10:00:00Z'))).toBe(3);
    expect(trialDaysLeft(at('2026-11-02T01:00:00Z'), at('2026-11-02T23:00:00Z'))).toBe(0);
    expect(trialDaysLeft(at('2026-11-02T01:00:00Z'), at('2026-11-09T10:00:00Z'))).toBe(0);
    expect(trialDaysLeft(null)).toBeNull();
  });

  it('shows Owners trial / trial ended, and nobody else', () => {
    const end = at('2026-11-02T00:00:00Z');
    expect(bannerOf('trialing', true, { endsAt: end })).toBe('trial');
    expect(bannerOf('trialing', false, { endsAt: end })).toBeNull();
    expect(bannerOf('trialing', true)).toBeNull();
    expect(bannerOf('past_due', true, { cause: 'trial_ended' })).toBe('trial_ended');
    expect(bannerOf('past_due', false, { cause: 'trial_ended' })).toBeNull();
    expect(bannerOf('past_due', true, { cause: 'operator' })).toBe('past_due');
    expect(bannerOf('suspended', false, { cause: 'trial_ended' })).toBe('suspended');
  });

  it('GET /auth/status carries trial_days_left and the banner', async () => {
    await setState('trialing', 'operator', days(new Date(), 4));
    await tenantService.invalidateReads();
    const trialing = await request(app).get('/api/v1/auth/status').set(bearer(clinicToken));
    expect(trialing.status).toBe(200);
    expect(trialing.body.data.organization).toMatchObject({ status: 'trialing', banner: 'trial' });
    expect(trialing.body.data.organization.trial_days_left).toBeGreaterThanOrEqual(3);

    await setState('past_due', 'trial_ended', days(new Date(), -1));
    const { bustStatus } = await import('../../src/shared/tenant-status');
    await bustStatus(ctx.organizationId);
    const ended = await request(app).get('/api/v1/auth/status').set(bearer(clinicToken));
    expect(ended.body.data.organization).toMatchObject({ status: 'past_due', banner: 'trial_ended', trial_days_left: null });
  });
});

describe('creating a clinic as a trial', () => {
  let n = 0;
  const body = (extra: object = {}) => {
    n += 1;
    return {
      organization: { name: 'Trial Dental', slug: `trial-dental-${n}`, type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en' },
      branch: { name: 'Main', code: 'MAIN', country: 'SA' },
      owner: { first_name: 'Tala', last_name: 'Nasser', email: `tala${n}@trial.test` },
      ...extra,
    };
  };
  const create = (payload: object) => request(app).post(`${PLATFORM_API}/tenants`).set(platformBearer(owner.token)).send(payload);

  it('starts trialing on the Clinic plan and ends after TRIAL_DAYS', async () => {
    const started = Date.now();
    const res = await create(body({ trial: true }));
    expect(res.status).toBe(201);
    const row = await prisma.organization.findUniqueOrThrow({ where: { id: res.body.data.tenant.tenant.id }, include: { plan: true } });
    expect(row.status).toBe('trialing');
    expect(row.plan.code).toBe('clinic');
    expect(Math.abs(row.trial_ends_at!.getTime() - (started + env.TRIAL_DAYS * DAY_MS))).toBeLessThan(60_000);
    const history = await prisma.organizationStatusChange.findMany({ where: { organization_id: row.id } });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ from_status: null, to_status: 'trialing' });
    expect(res.body.data.tenant.tenant).toMatchObject({ status: 'trialing', trial_days_left: env.TRIAL_DAYS });
  });

  it('honours an explicit plan, and refuses a retired or unknown one', async () => {
    const other = await prisma.plan.create({ data: { code: 'pro', name: 'Pro', name_ar: 'برو', limits: {}, module_keys: [] } });
    const res = await create(body({ trial: true, plan_id: other.id }));
    expect(res.status).toBe(201);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: res.body.data.tenant.tenant.id } })).plan_id).toBe(other.id);
    expect((await create(body({ plan_id: '00000000-0000-4000-8000-0000000000ff' }))).status).toBe(404);
    const retired = await prisma.plan.create({ data: { code: 'gone', name: 'Gone', name_ar: 'ذهبت', limits: {}, module_keys: [], status: 'retired' } });
    expect((await create(body({ plan_id: retired.id }))).status).toBe(409);
  });

  it('without trial starts active and has no end date', async () => {
    const res = await create(body());
    expect(res.status).toBe(201);
    const row = await prisma.organization.findUniqueOrThrow({ where: { id: res.body.data.tenant.tenant.id } });
    expect(row).toMatchObject({ status: 'active', trial_ends_at: null });
  });
});
