import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import * as serviceService from '../../src/modules/service/service.service';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';

/**
 * 027 T086 (FR-010–FR-011, MVP v1.22 §25 P15): a clinic created from the console is complete (roles, catalogue,
 * templates, automations, services, three not-connected channels, an Owner with a set-password mail in the clinic's
 * language) or does not exist at all.
 */
let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;

let n = 0;
let slug = 'al-noor-0';
let email = 'huda0@alnoor.test';
const body = (over: { organization?: Record<string, unknown>; owner?: Record<string, unknown> } = {}) => ({
  organization: { name: 'Al Noor Dental', name_ar: 'عيادة النور', slug, type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar', ...over.organization },
  branch: { name: 'Main', code: 'MAIN', country: 'SA' },
  owner: { first_name: 'Huda', last_name: 'Saleh', email, ...over.owner },
});
const create = (payload: unknown, session = owner) => request(app).post(`${PLATFORM_API}/tenants`).set(platformBearer(session.token)).send(payload as object);
const orgCount = () => prisma.organization.count({ where: { slug } });

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  await stepUp(app, owner);
  support = await platformSignIn(app, await createAdmin({ role: 'platform_finance' }));
  await stepUp(app, support);
});
beforeEach(async () => {
  resetOutbox();
  jest.restoreAllMocks();
  n += 1;
  slug = `al-noor-${n}`;
  email = `huda${n}@alnoor.test`;
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('POST /platform/tenants', () => {
  /** Audit FIN-07 (D16): a new clinic starts with its country's VAT, and the citizen exemption only where it exists. */
  it.each([
    ['SA', 'SAR', 'Asia/Riyadh', '15', true],
    ['AE', 'AED', 'Asia/Dubai', '5', false],
    ['KW', 'KWD', 'Asia/Kuwait', '0', false],
    ['EG', 'EGP', 'Africa/Cairo', '14', false],
  ])('starts a clinic in %s with its own VAT defaults', async (country, currency, timezone, rate, exempt) => {
    const res = await create(body({ organization: { country, currency, timezone }, owner: {} }));
    expect(res.status).toBe(201);
    const org = await prisma.organization.findUniqueOrThrow({ where: { slug } });
    expect(String(org.vat_rate)).toBe(rate);
    expect(org.vat_exempt_citizens).toBe(exempt);
    // the first invoice still waits for the Owner's confirmation (049)
    expect(org.billing_confirmed_at).toBeNull();
  });

  it('creates a complete clinic with defaults, a history row, an audit entry and the Owner\'s set-password mail', async () => {
    const res = await create(body());
    expect(res.status).toBe(201);
    const org = await prisma.organization.findUniqueOrThrow({ where: { slug } });
    expect(res.body.data.tenant.tenant).toMatchObject({ id: org.id, slug, status: 'active' });

    expect(await prisma.role.count({ where: { organization_id: org.id } })).toBeGreaterThanOrEqual(6);
    expect(await prisma.clinicalCatalogItem.count({ where: { organization_id: org.id } })).toBeGreaterThan(100);
    expect(await prisma.messageTemplate.count({ where: { organization_id: org.id } })).toBeGreaterThan(0);
    expect(await prisma.messageAutomation.count({ where: { organization_id: org.id } })).toBeGreaterThan(0);
    expect(await prisma.service.count({ where: { organization_id: org.id } })).toBeGreaterThan(0);
    const channels = await prisma.tenantChannelSetting.findMany({ where: { organization_id: org.id } });
    expect(channels.map((c) => c.status)).toEqual(['not_connected', 'not_connected', 'not_connected']);
    expect(channels.every((c) => c.updated_by !== null)).toBe(true);

    const history = await prisma.organizationStatusChange.findMany({ where: { organization_id: org.id } });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ from_status: null, to_status: 'active' });

    const ownerUser = await prisma.user.findFirstOrThrow({ where: { email: email }, include: { user_roles: { include: { role: true } } } });
    expect(ownerUser.organization_id).toBe(org.id);
    expect(ownerUser.user_roles.map((r) => r.role.slug)).toEqual(['owner']);

    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe(email);
    expect(outbox[0].text).toMatch(/reset-password\?token=/);
    expect(outbox[0].text).not.toMatch(/password:/i);
    expect(outbox[0].subject).toBe('عيادتك جاهزة');

    await settle();
    expect(await prisma.platformAuditLog.count({ where: { action: 'tenant.create', organization_id: org.id } })).toBe(1);
  });

  // 049 (MVP v1.47 §5 SR2, SR8, §25 P15): "The owner also treats patients" makes the Owner a provider; a new clinic starts with its
  // default consultation fees not set and its billing settings unconfirmed, whatever the answer.
  it('creates the Owner a provider when asked, and the clinic starts with its fees not set and billing unconfirmed', async () => {
    expect((await create(body({ owner: { is_provider: true } }))).status).toBe(201);
    expect((await prisma.user.findFirstOrThrow({ where: { email } })).is_provider).toBe(true);
    const org = await prisma.organization.findUniqueOrThrow({ where: { slug } });
    expect(org).toMatchObject({ default_new_consultation_fee: null, default_follow_up_fee: null, billing_confirmed_at: null });
    // 052 (MVP v1.50 §5, owner decision 2026-10-28): a clinic created from v1.50 on starts with one free follow-up per consultation.
    expect(org.free_follow_ups).toBe(1);
    // Owner 2026-10-30 (MVP v1.53 §5): no service without a diagnosis first.
    expect(org.services_need_diagnosis).toBe(true);
  });

  it('creates the Owner without *Is provider* by default, and refuses an answer that is not yes or no', async () => {
    expect((await create(body())).status).toBe(201);
    expect((await prisma.user.findFirstOrThrow({ where: { email } })).is_provider).toBe(false);
    n += 1;
    slug = `al-noor-${n}`;
    email = `huda${n}@alnoor.test`;
    const res = await create(body({ owner: { is_provider: 'yes' } }));
    expect(res.status).toBe(400);
    expect(await orgCount()).toBe(0);
  });

  it('audit C5-22: the currency must be a real ISO 4217 code (any case, stored upper-case) - three letters are not enough', async () => {
    for (const currency of ['ABC', 'XXZ', 'sa', 'SARR', '']) {
      const res = await create(body({ organization: { currency } }));
      expect([currency, res.status]).toEqual([currency, 400]);
    }
    expect(await orgCount()).toBe(0);
    const ok = await create(body({ organization: { currency: 'egp' } }));
    expect(ok.status).toBe(201);
    expect((await prisma.organization.findFirstOrThrow({ where: { slug } })).currency).toBe('EGP');
  });

  it('writes the mail in English for an English clinic', async () => {
    await create(body({ organization: { locale: 'en' } }));
    expect(outbox[0].subject).toBe('Your clinic is ready');
  });

  it('refuses a taken slug and a taken Owner e-mail without creating anything', async () => {
    expect((await create(body())).status).toBe(201);
    const slug2 = await create(body({ owner: { email: `other${n}@alnoor.test` } }));
    expect(slug2.status).toBe(409);
    expect(slug2.body.message).toBe('This address name is already used by another clinic.');
    const emailRes = await create(body({ organization: { slug: `${slug}-b` } }));
    expect(emailRes.status).toBe(409);
    expect(await prisma.organization.count({ where: { slug: `${slug}-b` } })).toBe(0);
  });

  it.each([
    ['slug with capitals', { organization: { slug: 'Al-Noor' } }],
    ['slug too short', { organization: { slug: 'a' } }],
    ['slug ending with a dash', { organization: { slug: 'al-noor-' } }],
    ['unknown type', { organization: { type: 'spa' } }],
    ['bad country', { organization: { country: 'SAU' } }],
    ['bad time zone', { organization: { timezone: 'Mars/Base' } }],
    ['bad currency', { organization: { currency: 'RIYAL' } }],
    ['bad locale', { organization: { locale: 'fr' } }],
    ['bad owner e-mail', { owner: { email: 'nope' } }],
  ])('rejects %s', async (_name, over) => {
    expect((await create(body(over))).status).toBe(400);
    expect(await orgCount()).toBe(0);
  });

  it('is all or nothing: a failure in the last step leaves no organisation, user or channel row behind', async () => {
    jest.spyOn(serviceService, 'seedBranchServices').mockRejectedValueOnce(new Error('seeder failed'));
    const before = { users: await prisma.user.count(), orgs: await prisma.organization.count(), channels: await prisma.tenantChannelSetting.count(), roles: await prisma.role.count() };
    const res = await create(body());
    expect(res.status).toBe(500);
    expect(await prisma.organization.count()).toBe(before.orgs);
    expect(await prisma.user.count()).toBe(before.users);
    expect(await prisma.tenantChannelSetting.count()).toBe(before.channels);
    expect(await prisma.role.count()).toBe(before.roles);
    expect(outbox).toHaveLength(0);
    // The same request then succeeds: the slug and e-mail were released.
    expect((await create(body())).status).toBe(201);
  });

  it('needs tenants:create and a fresh code', async () => {
    expect((await create(body(), support)).status).toBe(403);
    const fresh = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    const res = await create(body(), fresh);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('step_up_required');
  });
});
