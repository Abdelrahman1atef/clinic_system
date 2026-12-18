import { isOwnHost } from '../../src/middleware/security.middleware';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, createUserWithRoles, bearer, sameSite, sessionCookieOf, ADMIN_EMAIL, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { invalidateHosts } from '../../src/shared/cache';

/**
 * 034 (T016; MVP v1.30 §25 L12–L14, §6 rule 27): the address name (format, reserved, once a day, former names kept),
 * the public branding reads of a clinic address, and the hand-over — no session ever on another clinic's address.
 */
const mutableEnv = env as unknown as Record<string, unknown>;
const saved = { TENANT_SUBDOMAINS: env.TENANT_SUBDOMAINS, APP_BASE_DOMAIN: env.APP_BASE_DOMAIN, CLIENT_URL: env.CLIENT_URL, CORS_ORIGINS: env.CORS_ORIGINS };
const ADDRESS = '/api/v1/organization/address';
let ctx: SeededContext;
let ownerToken: string;
let adminToken: string;
let otherOrgId: string;

const origin = (slug: string) => `http://${slug}.localhost:5173`;

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  Object.assign(mutableEnv, { TENANT_SUBDOMAINS: true, APP_BASE_DOMAIN: 'localhost', CLIENT_URL: 'http://localhost:5173' });
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { slug: 'smile', name: 'Smile Dental', name_ar: 'سمايل' } });
  otherOrgId = (await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Bright Clinic', slug: 'bright' } })).id;
  await invalidateHosts();
  ownerToken = await loginAs(app);
  adminToken = (await createUserWithRoles(app, ctx, ['admin'])).token;
});
afterAll(async () => {
  Object.assign(mutableEnv, saved);
  await invalidateHosts();
  await disconnectDb();
});

describe('the address name', () => {
  it('is read by Owners and Admins, changed by Owners only', async () => {
    const res = await request(app).get(ADDRESS).set(bearer(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ slug: 'smile', host: 'http://smile.localhost:5173', former: [], can_change_at: null, subdomains_enabled: true });
    expect((await request(app).put(ADDRESS).set(bearer(adminToken)).send({ slug: 'smile-two' })).status).toBe(403);
  });

  it('refuses a bad format, a reserved word and a name in use', async () => {
    for (const slug of ['ab', '-smile', 'smile-', 'Smile Dental', 'x'.repeat(41)]) {
      expect((await request(app).put(ADDRESS).set(bearer(ownerToken)).send({ slug })).status).toBe(400);
    }
    const reserved = await request(app).put(ADDRESS).set(bearer(ownerToken)).send({ slug: 'admin' });
    expect(reserved.status).toBe(400);
    expect(JSON.stringify(reserved.body)).toContain('reserved');
    expect((await request(app).put(ADDRESS).set(bearer(ownerToken)).send({ slug: 'bright' })).status).toBe(400);
  });

  it('changes once a day, keeps the former name and makes it redirect', async () => {
    const res = await request(app).put(ADDRESS).set(bearer(ownerToken)).send({ slug: 'smile-dental' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ slug: 'smile-dental', host: 'http://smile-dental.localhost:5173', former: [expect.objectContaining({ slug: 'smile' })] });
    expect(res.body.data.can_change_at).not.toBeNull();
    const again = await request(app).put(ADDRESS).set(bearer(ownerToken)).send({ slug: 'smile-three' });
    expect(again.status).toBe(429);
    const host = await request(app).get('/api/public/tenant-host').query({ host: 'smile.localhost:5173' });
    expect(host.status).toBe(200);
    expect(host.body.data).toMatchObject({ slug: 'smile-dental', redirect_to: 'http://smile-dental.localhost:5173' });
    // The former name is never given to another clinic.
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { slug_changed_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) } });
    expect((await request(app).put(ADDRESS).set(bearer(ownerToken)).send({ slug: 'smile' })).status).toBe(400);
  });
});

describe('public reads of a clinic address', () => {
  it('names the clinic and hides unknown or deleted addresses', async () => {
    const res = await request(app).get('/api/public/tenant-host').query({ host: 'smile-dental.localhost' });
    expect(res.body.data).toEqual({ slug: 'smile-dental', name: 'Smile Dental', name_ar: 'سمايل', has_logo: false });
    expect(res.headers['cache-control']).toContain('max-age=60');
    const unknown = await request(app).get('/api/public/tenant-host').query({ host: 'nobody.localhost' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toMatchObject({ code: 'unknown_address', main_url: 'http://localhost:5173' });
    expect((await request(app).get('/api/public/tenant-host').query({ host: 'localhost:5173' })).body.data).toEqual({ main: true });
    expect((await request(app).get('/api/public/tenant-host').query({ host: 'bad host' })).status).toBe(400);
    expect((await request(app).get('/api/public/tenant-logo/smile-dental')).status).toBe(404);
  });

  it('answers a clinic address with CORS', async () => {
    const res = await request(app).get('/api/public/tenant-host').set('Origin', origin('smile-dental')).query({ host: 'smile-dental.localhost' });
    expect(res.headers['access-control-allow-origin']).toBe(origin('smile-dental'));
  });
});

describe('the hand-over', () => {
  beforeEach(async () => {
    const keys = await redis.keys('auth:handoff:*');
    if (keys.length) await redis.del(...keys);
  });

  it('signs in normally on the main address and on the clinic’s own address', async () => {
    const main = await request(app).post('/api/v1/auth/login').set('Origin', 'http://localhost:5173').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(main.status).toBe(200);
    expect(main.body.data.token).toBeDefined();
    const own = await request(app).post('/api/v1/auth/login').set('Origin', origin('smile-dental')).send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(own.body.data.token).toBeDefined();
  });

  it('on another clinic’s address answers a hand-over with no session, redeemed once on the right address', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Origin', origin('bright')).send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.token).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
    const url = res.body.data.handoff.url as string;
    expect(url.startsWith('http://smile-dental.localhost:5173/auth/handoff#code=')).toBe(true);
    const code = url.split('#code=')[1];

    const wrongPlace = await request(app).post('/api/v1/auth/handoff/redeem').set({ ...sameSite(), Origin: origin('bright') }).send({ code });
    expect(wrongPlace.status).toBe(401);
    // A code tried on the wrong address is spent.
    const res2 = await request(app).post('/api/v1/auth/login').set('Origin', origin('bright')).send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const code2 = (res2.body.data.handoff.url as string).split('#code=')[1];
    const redeemed = await request(app).post('/api/v1/auth/handoff/redeem').set({ ...sameSite(), Origin: origin('smile-dental') }).send({ code: code2 });
    expect(redeemed.status).toBe(200);
    expect(redeemed.body.data.token).toBeDefined();
    expect(sessionCookieOf(redeemed)).toBeTruthy();
    expect((await request(app).post('/api/v1/auth/handoff/redeem').set({ ...sameSite(), Origin: origin('smile-dental') }).send({ code: code2 })).status).toBe(401);
  });

  // todo-later 652: the page never signs anyone in from a link alone - it asks who the code is for (a peek that spends nothing) and signs in on *Continue*
  it('can be peeked without being spent: who it signs in, then the same code still redeems once', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Origin', origin('bright')).send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const code = (res.body.data.handoff.url as string).split('#code=')[1];
    const peek = () => request(app).post('/api/v1/auth/handoff/peek').set({ ...sameSite(), Origin: origin('smile-dental') }).send({ code });
    for (let i = 0; i < 2; i += 1) {
      const seen = await peek();
      expect(seen.status).toBe(200);
      expect(seen.body.data).toMatchObject({ email: ADMIN_EMAIL });
      expect(typeof seen.body.data.name).toBe('string');
      expect(seen.headers['set-cookie']).toBeUndefined(); // a peek opens no session
      expect(seen.body.data.token).toBeUndefined();
    }
    const redeemed = await request(app).post('/api/v1/auth/handoff/redeem').set({ ...sameSite(), Origin: origin('smile-dental') }).send({ code });
    expect(redeemed.status).toBe(200);
    expect((await peek()).status).toBe(401); // spent
  });

  it('refuses a peek from the wrong address, from a script without the same-site header, and for a code that never existed', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Origin', origin('bright')).send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const code = (res.body.data.handoff.url as string).split('#code=')[1];
    expect((await request(app).post('/api/v1/auth/handoff/peek').set({ ...sameSite(), Origin: origin('bright') }).send({ code })).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/handoff/peek').set({ Origin: origin('smile-dental') }).send({ code })).status).toBe(403);
    expect((await request(app).post('/api/v1/auth/handoff/peek').set({ ...sameSite(), Origin: origin('smile-dental') }).send({ code: 'A'.repeat(43) })).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/handoff/peek').set({ ...sameSite(), Origin: origin('smile-dental') }).send({ code: 'short' })).status).toBe(400);
  });

  it('refuses a refresh from another clinic’s address', async () => {
    const login = await request(app).post('/api/v1/auth/login').set('Origin', 'http://localhost:5173').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const cookie = sessionCookieOf(login);
    // C2-09: a clinic address is only accepted from its OWN host - the request is addressed to bright's host, as the browser on that address would send it.
    const refused = await request(app).post('/api/v1/auth/refresh').set({ ...sameSite(), Origin: origin('bright'), Host: 'bright.localhost:5173', Cookie: cookie });
    expect(refused.status).toBe(401);
    expect(refused.body.error).toMatchObject({ code: 'wrong_host' });
    // C2-09: the refusal did not spend the cookie - the right address still refreshes with it.
    const right = await request(app).post('/api/v1/auth/refresh').set({ ...sameSite(), Origin: 'http://localhost:5173', Cookie: cookie });
    expect(right.status).toBe(200);
  });

  it('lets a deleted clinic’s address hand nobody a session', async () => {
    await prisma.organization.update({ where: { id: otherOrgId }, data: { status: 'deleted' } });
    await invalidateHosts();
    expect((await request(app).get('/api/public/tenant-host').query({ host: 'bright.localhost' })).status).toBe(404);
  });
});

/**
 * Audit C2-09: the same-site guard of refresh, logout and switch accepted ANY live clinic origin, so script on one clinic's address (an XSS on a sibling
 * subdomain) could drive them on another clinic's host; `logout {all}` had no host check; credentialed CORS was allowed for custom domains.
 */
describe('a clinic address is only accepted from its own host (C2-09)', () => {
  const ROUTES = ['/api/v1/auth/refresh', '/api/v1/auth/logout'];

  // The describe above deleted the second clinic; this one needs its address live again to tell "another live clinic" from "an unknown origin".
  beforeAll(async () => {
    await prisma.organization.update({ where: { id: otherOrgId }, data: { status: 'active' } });
    await invalidateHosts();
  });

  it.each(ROUTES)('%s refuses another clinic address as the origin (403) and a refresh does not spend the cookie', async (route) => {
    const login = await request(app).post('/api/v1/auth/login').set('Origin', 'http://localhost:5173').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const cookie = sessionCookieOf(login);
    // Addressed to the first clinic's host, but the page that sent it runs on the second clinic's address.
    const forged = await request(app).post(route).set({ ...sameSite(), Origin: origin('bright'), Host: 'smile-dental.localhost:5173', Cookie: cookie });
    expect(forged.status).toBe(403);
    // Its own origin and the configured one still work, and the session was not touched.
    const own = await request(app).post('/api/v1/auth/refresh').set({ ...sameSite(), Origin: origin('smile-dental'), Host: 'smile-dental.localhost:5173', Cookie: cookie });
    expect(own.status).toBe(200);
  });

  it('the own-origin check compares the host and port, never the scheme (a wrong TRUST_PROXY hop count must not sign everyone out)', () => {
    const asked = (host: string) => ({ host }) as never;
    expect(isOwnHost(asked('bright.localhost:5173'), 'https://bright.localhost:5173')).toBe(true);
    expect(isOwnHost(asked('bright.localhost:5173'), 'http://bright.localhost:5173')).toBe(true);
    expect(isOwnHost(asked('BRIGHT.localhost:5173'), 'http://bright.localhost:5173')).toBe(true);
    expect(isOwnHost(asked('bright.localhost:5173'), 'http://other.localhost:5173')).toBe(false);
    expect(isOwnHost(asked('bright.localhost:5173'), 'http://bright.localhost:5999')).toBe(false);
    expect(isOwnHost(asked('bright.localhost:5173'), 'not a url')).toBe(false);
  });

  it('logout of every device is refused from a foreign address and ends nothing', async () => {
    const login = await request(app).post('/api/v1/auth/login').set('Origin', 'http://localhost:5173').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const cookie = sessionCookieOf(login);
    const refused = await request(app).post('/api/v1/auth/logout').set({ ...sameSite(), Origin: origin('bright'), Host: 'bright.localhost:5173', Cookie: cookie }).send({ all: true });
    expect(refused.status).toBe(401);
    expect(refused.body.error).toMatchObject({ code: 'wrong_host' });
    const still = await request(app).post('/api/v1/auth/refresh').set({ ...sameSite(), Origin: 'http://localhost:5173', Cookie: cookie });
    expect(still.status).toBe(200);
  });

  it('an active custom domain may read the API cross-origin but never with credentials; a clinic subdomain keeps them', async () => {
    await prisma.tenantDomain.create({ data: { organization_id: ctx.organizationId, host: 'app.smile-c2-09.test', verification_token: 't', status: 'active', verified_at: new Date() } });
    await invalidateHosts();
    // The credentialed policy is the clinic API's: probe a clinic route that answers without a session.
    const clinic = await request(app).get('/health').set('Origin', 'https://app.smile-c2-09.test');
    expect(clinic.headers['access-control-allow-origin']).toBe('https://app.smile-c2-09.test');
    expect(clinic.headers['access-control-allow-credentials']).toBeUndefined();
    const sub = await request(app).get('/health').set('Origin', origin('smile-dental'));
    expect(sub.headers['access-control-allow-origin']).toBe(origin('smile-dental'));
    expect(sub.headers['access-control-allow-credentials']).toBe('true');
  });
});
