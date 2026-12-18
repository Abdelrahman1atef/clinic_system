import crypto from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { flushExceptSessions } from '../setup/redis';
import { env } from '../../src/config/env';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, createUserWithRoles, bearer, type SeededContext } from '../setup/auth';
import { invalidateHosts } from '../../src/shared/cache';
import { outbox } from '../../src/shared/mailer';
import { resolveHost } from '../../src/shared/tenant-hosts';
import { setTxtResolver } from '../../src/modules/tenant-domain/tenant-domain.dns';
import * as domainService from '../../src/modules/tenant-domain/tenant-domain.service';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 034 (T018; MVP v1.30 §25 L17–L18): custom domains — only with the module, unique across clinics, verified by the TXT
 * record, re-checked daily (three failures disable and tell the Owners), removable, and the certificate question.
 */
const API = '/api/v1/domains';
const mutableEnv = env as unknown as Record<string, unknown>;
const saved = { TENANT_SUBDOMAINS: env.TENANT_SUBDOMAINS, APP_BASE_DOMAIN: env.APP_BASE_DOMAIN, TLS_ASK_TOKEN: env.TLS_ASK_TOKEN };
const txt = new Map<string, string[][]>();
let ctx: SeededContext;
let ownerToken: string;
let adminToken: string;
let otherOrgId: string;

const entitle = async (organization_id: string, enabled: boolean) => {
  await prisma.tenantFeatureOverride.upsert({
    where: { organization_id_key: { organization_id, key: 'org.custom_domains' } },
    create: { organization_id, key: 'org.custom_domains', enabled, reason: 'Test', ends_at: new Date(Date.now() + 86_400_000), set_by: crypto.randomUUID() },
    update: { enabled },
  });
  await entitlementService.bust(organization_id);
};

beforeAll(async () => {
  await resetDb();
  await startAudit();
  ctx = await seedOrgBranchAdmin();
  Object.assign(mutableEnv, { TENANT_SUBDOMAINS: true, APP_BASE_DOMAIN: 'clinics.test', TLS_ASK_TOKEN: '' });
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { slug: 'smile' } });
  otherOrgId = (await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Bright', slug: 'bright' } })).id;
  setTxtResolver(async (name) => {
    const found = txt.get(name);
    if (!found) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    return found;
  });
  ownerToken = await loginAs(app);
  adminToken = (await createUserWithRoles(app, ctx, ['admin'])).token;
});
afterAll(async () => {
  setTxtResolver(null);
  Object.assign(mutableEnv, saved);
  await invalidateHosts();
  await disconnectDb();
});
beforeEach(async () => {
  outbox.length = 0;
  const keys = await redis.keys('lifecycle:notice:*');
  if (keys.length) await redis.del(...keys);
});

describe('adding a domain', () => {
  it('needs the custom-domains module', async () => {
    await entitle(ctx.organizationId, false);
    const res = await request(app).post(API).set(bearer(ownerToken)).send({ host: 'app.smile-dental.sa' });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'module_not_entitled' });
    await entitle(ctx.organizationId, true);
  });

  it('is for Owners; Admins read', async () => {
    expect((await request(app).post(API).set(bearer(adminToken)).send({ host: 'app.smile-dental.sa' })).status).toBe(403);
    expect((await request(app).get(API).set(bearer(adminToken))).status).toBe(200);
  });

  it('refuses a bad host and the service’s own addresses', async () => {
    for (const host of ['not a host', 'localhost', 'smile', 'x.clinics.test', 'clinics.test']) {
      expect((await request(app).post(API).set(bearer(ownerToken)).send({ host })).status).toBe(400);
    }
  });

  it('adds a pending host with the records to create, unique across clinics', async () => {
    const res = await request(app).post(API).set(bearer(ownerToken)).send({ host: 'App.Smile-Dental.SA.' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ host: 'app.smile-dental.sa', status: 'pending' });
    expect(res.body.data.records).toEqual([
      { type: 'TXT', name: '_clinic-verify.app.smile-dental.sa', value: expect.stringMatching(/^[a-f0-9]{48}$/) },
      { type: 'CNAME', name: 'app.smile-dental.sa', value: 'clinics.test' },
    ]);
    expect((await request(app).post(API).set(bearer(ownerToken)).send({ host: 'app.smile-dental.sa' })).status).toBe(409);
    await prisma.tenantDomain.create({ data: { organization_id: otherOrgId, host: 'bright.example.com', verification_token: 'x' } });
    expect((await request(app).post(API).set(bearer(ownerToken)).send({ host: 'bright.example.com' })).status).toBe(409);
  });
});

describe('verifying', () => {
  it('needs the custom-domains module too (a clinic whose plan dropped it cannot activate a host)', async () => {
    const row = await prisma.tenantDomain.findFirstOrThrow({ where: { organization_id: ctx.organizationId, host: 'app.smile-dental.sa' } });
    txt.set('_clinic-verify.app.smile-dental.sa', [[row.verification_token]]);
    await entitle(ctx.organizationId, false);
    try {
      const res = await request(app).post(`${API}/${row.id}/verify`).set(bearer(ownerToken));
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'module_not_entitled' });
      expect(await domainService.recheck(new Date())).toMatchObject({ verified: 0 });
      expect((await prisma.tenantDomain.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('pending');
    } finally {
      await entitle(ctx.organizationId, true);
      txt.clear();
    }
  });

  it('refuses until the TXT record is there, then activates the host', async () => {
    const row = await prisma.tenantDomain.findFirstOrThrow({ where: { organization_id: ctx.organizationId, host: 'app.smile-dental.sa' } });
    const early = await request(app).post(`${API}/${row.id}/verify`).set(bearer(ownerToken));
    expect(early.status).toBe(422);
    expect(await resolveHost('https://app.smile-dental.sa')).toBeNull();
    txt.set('_clinic-verify.app.smile-dental.sa', [[row.verification_token.slice(0, 20), row.verification_token.slice(20)]]);
    const ok = await request(app).post(`${API}/${row.id}/verify`).set(bearer(ownerToken));
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('active');
    expect(await resolveHost('https://app.smile-dental.sa')).toMatchObject({ organization_id: ctx.organizationId, kind: 'custom' });
  });
});

describe('certificates', () => {
  it('are allowed only for an active custom domain or a current address name of a live clinic', async () => {
    const ask = (domain: string) => request(app).get('/internal/tls-ask').query({ domain });
    expect((await ask('app.smile-dental.sa')).status).toBe(200);
    expect((await ask('smile.clinics.test')).status).toBe(200);
    // A former address name still gets its certificate (it loads, then moves to the current name).
    await prisma.organizationSlugHistory.create({ data: { organization_id: ctx.organizationId, slug: 'smile-old' } });
    expect((await ask('smile-old.clinics.test')).status).toBe(200);
    expect((await ask('nobody.clinics.test')).status).toBe(404);
    expect((await ask('bright.example.com')).status).toBe(404);
    expect((await ask('evil.example.org')).status).toBe(404);
    mutableEnv.TLS_ASK_TOKEN = 'secret-token';
    expect((await ask('smile.clinics.test')).status).toBe(403);
    expect((await request(app).get('/internal/tls-ask').query({ domain: 'smile.clinics.test', token: 'secret-token' })).status).toBe(200);
    mutableEnv.TLS_ASK_TOKEN = '';
  });
});

describe('the certificate question is throttled (audit T2-2)', () => {
  afterEach(() => setLimitOverride('tls-ask', undefined));

  it('answers 429 once the shared window is used up, and the answer carries no certificate decision', async () => {
    await flushExceptSessions();
    setLimitOverride('tls-ask', 2);
    const ask = () => request(app).get('/internal/tls-ask').query({ domain: 'smile.clinics.test' });
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
  });
});

describe('the daily check', () => {
  it('disables a host after three failed checks and tells the Owners once', async () => {
    txt.clear();
    const day = (n: number) => new Date(Date.now() + n * 86_400_000);
    expect(await domainService.recheck(day(0))).toMatchObject({ failed: 1 });
    // "Three daily checks in a row": a second run the same day (the CLI after the 01:40 run) counts nothing more.
    await domainService.recheck(day(0));
    expect((await prisma.tenantDomain.findFirstOrThrow({ where: { host: 'app.smile-dental.sa' } })).check_failures).toBe(1);
    expect(await domainService.recheck(day(1))).toMatchObject({ failed: 1 });
    expect(await domainService.recheck(day(2))).toMatchObject({ disabled: 1 });
    const row = await prisma.tenantDomain.findFirstOrThrow({ where: { organization_id: ctx.organizationId, host: 'app.smile-dental.sa' } });
    expect(row).toMatchObject({ status: 'disabled', disabled_reason: 'verification_lost', check_failures: 3 });
    expect(outbox.filter((m) => m.kind === 'lifecycle_domain_disabled')).toHaveLength(1);
    expect(await resolveHost('https://app.smile-dental.sa')).toBeNull();
    // §25 L20: the job's change is in the clinic's audit log (on behalf of the Owner who added the host).
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'tenant_domain', description: { contains: 'failed daily checks' } });
  });

  it('starts a disabled host again when it is added back', async () => {
    const res = await request(app).post(API).set(bearer(ownerToken)).send({ host: 'app.smile-dental.sa' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'pending', check_failures: 0, disabled_reason: null });
  });

  it('activates a pending host whose record appeared', async () => {
    const row = await prisma.tenantDomain.findFirstOrThrow({ where: { organization_id: ctx.organizationId, host: 'app.smile-dental.sa' } });
    txt.set('_clinic-verify.app.smile-dental.sa', [[row.verification_token]]);
    expect(await domainService.recheck(new Date())).toMatchObject({ verified: 1 });
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'tenant_domain', description: { contains: 'activated by the daily check' } });
  });
});

describe('removing', () => {
  it('disables the host as removed', async () => {
    const row = await prisma.tenantDomain.findFirstOrThrow({ where: { organization_id: ctx.organizationId, host: 'app.smile-dental.sa' } });
    const res = await request(app).delete(`${API}/${row.id}`).set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'disabled', disabled_reason: 'removed' });
    expect((await request(app).delete(`${API}/${row.id}`).set(bearer(ownerToken))).status).toBe(404);
  });
});
