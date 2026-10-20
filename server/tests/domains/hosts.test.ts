import request from 'supertest';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { invalidateHosts } from '../../src/shared/cache';
import { hostnameOf, resolveHost, subdomainLabel } from '../../src/shared/tenant-hosts';
import { appUrlFor } from '../../src/shared/app-url';
import { isAllowedOrigin } from '../../src/middleware/security.middleware';

/**
 * 034 (T007; MVP v1.30 §25 L13–L16): clinic addresses — `<slug>.<base>`, former slugs, active custom domains — allowed
 * as browser origins and used for e-mail links; deleted clinics and unknown hosts are neither.
 */
const mutableEnv = env as unknown as Record<string, unknown>;
const saved = { TENANT_SUBDOMAINS: env.TENANT_SUBDOMAINS, APP_BASE_DOMAIN: env.APP_BASE_DOMAIN, CLIENT_URL: env.CLIENT_URL };
let ctx: SeededContext;

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  Object.assign(mutableEnv, { TENANT_SUBDOMAINS: true, APP_BASE_DOMAIN: 'localhost', CLIENT_URL: 'http://localhost:5173' });
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { slug: 'smile' } });
  await prisma.organizationSlugHistory.create({ data: { organization_id: ctx.organizationId, slug: 'smile-old' } });
  await invalidateHosts();
});
afterAll(async () => {
  Object.assign(mutableEnv, saved);
  await invalidateHosts();
  await disconnectDb();
});

describe('clinic hosts', () => {
  it('reads host names and subdomain labels', () => {
    expect(hostnameOf('http://Smile.LocalHost:5173/x')).toBe('smile.localhost');
    expect(hostnameOf('smile.localhost:5173')).toBe('smile.localhost');
    expect(subdomainLabel('smile.localhost')).toBe('smile');
    expect(subdomainLabel('a.b.localhost')).toBeNull();
    expect(subdomainLabel('localhost')).toBeNull();
  });

  it('resolves the current slug, a former slug and an active custom domain, but not an unknown host', async () => {
    expect(await resolveHost('http://smile.localhost:5173')).toMatchObject({ organization_id: ctx.organizationId, kind: 'subdomain', slug: 'smile' });
    expect(await resolveHost('http://smile-old.localhost:5173')).toMatchObject({ organization_id: ctx.organizationId, kind: 'former', slug: 'smile' });
    expect(await resolveHost('http://nobody.localhost:5173')).toBeNull();
    await prisma.tenantDomain.create({ data: { organization_id: ctx.organizationId, host: 'app.smile.test', verification_token: 't', status: 'active', verified_at: new Date() } });
    await prisma.tenantDomain.create({ data: { organization_id: ctx.organizationId, host: 'pending.smile.test', verification_token: 't', status: 'pending' } });
    await invalidateHosts();
    expect(await resolveHost('https://app.smile.test')).toMatchObject({ kind: 'custom', organization_id: ctx.organizationId });
    expect(await resolveHost('https://pending.smile.test')).toBeNull();
    expect(await resolveHost('http://localhost:5173')).toBeNull();
  });

  it('allows clinic origins for CORS and refuses others', async () => {
    expect(await isAllowedOrigin('http://localhost:5173')).toBe(true);
    expect(await isAllowedOrigin('http://smile.localhost:5173')).toBe(true);
    expect(await isAllowedOrigin('https://app.smile.test')).toBe(true);
    expect(await isAllowedOrigin('https://evil.test')).toBe(false);
    const preflight = await request(app).options('/api/v1/patients').set('Origin', 'http://smile.localhost:5173').set('Access-Control-Request-Method', 'GET');
    expect(preflight.headers['access-control-allow-origin']).toBe('http://smile.localhost:5173');
    const refused = await request(app).options('/api/v1/patients').set('Origin', 'https://evil.test').set('Access-Control-Request-Method', 'GET');
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('builds e-mail links on the clinic address: custom domain, else subdomain, else the main address', async () => {
    expect(await appUrlFor(ctx.organizationId)).toBe('https://app.smile.test');
    await prisma.tenantDomain.updateMany({ where: { organization_id: ctx.organizationId }, data: { status: 'disabled' } });
    expect(await appUrlFor(ctx.organizationId)).toBe('http://smile.localhost:5173');
    mutableEnv.TENANT_SUBDOMAINS = false;
    expect(await appUrlFor(ctx.organizationId)).toBe('http://localhost:5173');
    expect(await appUrlFor(null)).toBe('http://localhost:5173');
    mutableEnv.TENANT_SUBDOMAINS = true;
  });

  it('forgets a deleted clinic as an origin', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'deleted' } });
    await invalidateHosts();
    expect(await isAllowedOrigin('http://smile.localhost:5173')).toBe(false);
    expect(await appUrlFor(ctx.organizationId)).toBe('http://localhost:5173');
  });
});
