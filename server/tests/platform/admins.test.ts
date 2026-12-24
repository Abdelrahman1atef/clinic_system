import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { outbox } from '../../src/shared/mailer';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import * as totp from '../../src/shared/totp';
import {
  PLATFORM_API, PLATFORM_PASSWORD, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo, type TestAdmin,
} from '../setup/platform';

/**
 * 027 T038 (FR-025, FR-026, data-model.md *PlatformAdmin* state machine): inviting, role changes, deactivation, the
 * last-owner guard and the authenticator reset between owners.
 */
let owner: TestAdmin;
let session: PlatformSessionInfo;

const as = (s: PlatformSessionInfo = session) => ({
  get: (path: string) => request(app).get(`${PLATFORM_API}${path}`).set(platformBearer(s.token)),
  post: (path: string, body: object = {}) => request(app).post(`${PLATFORM_API}${path}`).set(platformBearer(s.token)).send(body),
  patch: (path: string, body: object = {}) => request(app).patch(`${PLATFORM_API}${path}`).set(platformBearer(s.token)).send(body),
});

const inviteToken = (): string => {
  const mail = [...outbox].reverse().find((m) => m.text.includes('accept-invite?token='));
  if (!mail) throw new Error('no invitation e-mail');
  return /token=([\w-]+)/.exec(mail.text)![1];
};

beforeAll(() => setLimitOverride('platform-signin', 10_000));
beforeEach(async () => {
  await resetDb();
  outbox.length = 0;
  owner = await createAdmin({ role: 'platform_owner' });
  session = await platformSignIn(app, owner);
  await stepUp(app, session);
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('listing', () => {
  it('lists administrators without any secret', async () => {
    await createAdmin({ role: 'platform_viewer' });
    const res = await as().get('/admins');
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.items[0]).toEqual(
      expect.objectContaining({ id: expect.any(String), name: expect.any(String), email: expect.any(String), role: expect.any(String), status: expect.any(String) })
    );
    expect(JSON.stringify(res.body)).not.toMatch(/password|totp_secret|recovery|hash/i);
  });
});

describe('invite → accept → set up the authenticator', () => {
  it('walks the state machine invited → active (#694: no factor step between them)', async () => {
    const invited = await as().post('/admins', { name: 'New Support', email: 'New.Support@platform.test', role: 'platform_support' });
    expect(invited.status).toBe(201);
    expect(invited.body.data).toMatchObject({ role: 'platform_support', status: 'invited', email: 'new.support@platform.test' });
    expect(outbox.filter((m) => m.to === 'new.support@platform.test')).toHaveLength(1);

    // Not able to sign in before accepting.
    const early = await request(app).post(`${PLATFORM_API}/auth/login`).send({ email: 'new.support@platform.test', password: PLATFORM_PASSWORD });
    expect(early.status).toBe(401);

    const token = inviteToken();
    const accepted = await request(app).post(`${PLATFORM_API}/auth/accept-invite`).send({ token, password: 'Fresh-Operator9' });
    expect(accepted.status).toBe(200);
    // #694: the password the invitee chose is the whole credential. The invitation ends signed in and `active`, with no set-up step to land on - a
    // `pending_factor` row would be a state nothing could clear, since every guarded route reads `active`.
    expect(typeof accepted.body.data.access_token).toBe('string');
    expect(accepted.body.data.challenge).toBeUndefined();
    expect(accepted.body.data.challenge_token).toBeUndefined();
    expect((await prisma.platformAdmin.findFirstOrThrow({ where: { email: 'new.support@platform.test' } })).status).toBe('active');

    // The invitation is single use.
    expect((await request(app).post(`${PLATFORM_API}/auth/accept-invite`).send({ token, password: 'Fresh-Operator9' })).status).toBe(401);

    // Signed in, and a support role still cannot read the administrator list.
    expect((await request(app).get(`${PLATFORM_API}/admins`).set(platformBearer(accepted.body.data.access_token))).status).toBe(403);
    // #694: the invitation ends in a session the way a sign-in does, so it records the sign-in too - the console's list is where an owner reads who has
    // been in.
    expect((await prisma.platformAdmin.findFirstOrThrow({ where: { email: 'new.support@platform.test' } })).last_login_at).not.toBeNull();
  });

  it('refuses a duplicate e-mail (any case), a bad role and a weak invited password', async () => {
    expect((await as().post('/admins', { name: 'Dup', email: owner.email.toUpperCase(), role: 'platform_viewer' })).status).toBe(409);
    expect((await as().post('/admins', { name: 'Bad', email: 'bad@platform.test', role: 'platform_god' })).status).toBe(400);
    expect((await as().post('/admins', { name: '', email: 'bad@platform.test', role: 'platform_viewer' })).status).toBe(400);
    await as().post('/admins', { name: 'Weak', email: 'weak@platform.test', role: 'platform_viewer' });
    const res = await request(app).post(`${PLATFORM_API}/auth/accept-invite`).send({ token: inviteToken(), password: 'abc' });
    expect(res.status).toBe(400);
  });

  it('expires an invitation after 60 minutes', async () => {
    await as().post('/admins', { name: 'Late', email: 'late@platform.test', role: 'platform_viewer' });
    const token = inviteToken();
    const key = (await redis.keys('platform:invite:*'))[0];
    expect(await redis.ttl(key)).toBeLessThanOrEqual(3600);
    expect(await redis.ttl(key)).toBeGreaterThan(3500);
    await redis.del(key);
    expect((await request(app).post(`${PLATFORM_API}/auth/accept-invite`).send({ token, password: 'Fresh-Operator9' })).status).toBe(401);
  });

  it('needs a step-up to invite', async () => {
    const other = await platformSignIn(app, owner);
    expect((await as(other).post('/admins', { name: 'X', email: 'x@platform.test', role: 'platform_viewer' })).status).toBe(403);
  });
});

describe('role and status changes', () => {
  it('changes a role and ends that administrator\'s sessions at once', async () => {
    const target = await createAdmin({ role: 'platform_viewer' });
    const targetSession = await platformSignIn(app, target);
    expect((await as(targetSession).get('/auth/me')).status).toBe(200);

    const res = await as().patch(`/admins/${target.id}`, { role: 'platform_finance' });
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe('platform_finance');
    expect((await as(targetSession).get('/auth/me')).status).toBe(401);
    expect((await prisma.platformAdmin.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('platform_finance');
  });

  it('deactivates, ends sessions, and reactivates straight to active (#694)', async () => {
    const target = await createAdmin({ role: 'platform_support' });
    const targetSession = await platformSignIn(app, target);
    expect((await as().patch(`/admins/${target.id}`, { status: 'deactivated' })).body.data.status).toBe('deactivated');
    expect((await as(targetSession).get('/auth/me')).status).toBe(401);
    expect((await request(app).post(`${PLATFORM_API}/auth/login`).send({ email: target.email, password: PLATFORM_PASSWORD })).status).toBe(401);

    // #694: there is no authenticator set-up to reactivate into; the account comes back usable, and the password signs it in.
    expect((await as().patch(`/admins/${target.id}`, { status: 'active' })).body.data.status).toBe('active');
    const login = await request(app).post(`${PLATFORM_API}/auth/login`).send({ email: target.email, password: PLATFORM_PASSWORD });
    expect(login.status).toBe(200);
    expect(typeof login.body.data.access_token).toBe('string');
  });

  it('protects the last active owner from demotion and deactivation', async () => {
    const demote = await as().patch(`/admins/${owner.id}`, { role: 'platform_viewer' });
    expect(demote.status).toBe(409);
    expect(demote.body.message).toMatch(/last/i);
    expect((await as().patch(`/admins/${owner.id}`, { status: 'deactivated' })).status).toBe(409);

    // With a second active owner, either is allowed.
    const second = await createAdmin({ role: 'platform_owner' });
    expect((await as().patch(`/admins/${second.id}`, { role: 'platform_viewer' })).status).toBe(200);
    expect((await as().patch(`/admins/${owner.id}`, { role: 'platform_viewer' })).status).toBe(409);
  });

  it('answers 404 for an unknown administrator and 400 for an empty change', async () => {
    expect((await as().patch('/admins/00000000-0000-4000-8000-000000000099', { role: 'platform_viewer' })).status).toBe(404);
    expect((await as().patch(`/admins/${owner.id}`, {})).status).toBe(400);
  });
});

describe('authenticator reset', () => {
  it('lets another owner reset it: the factor is cleared, sessions end and the password signs in (#694)', async () => {
    const target = await createAdmin({ role: 'platform_support' });
    const targetSession = await platformSignIn(app, target);
    outbox.length = 0;
    const res = await as().post(`/admins/${target.id}/reset-factor`);
    expect(res.status).toBe(200);
    // #694: the status stays `active` - there is no set-up to send the account back to. What the reset still does, and what the owner relied on when
    // a device was lost, is clear the stored factor and end every session.
    expect(res.body.data.status).toBe('active');
    const stored = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: target.id } });
    expect(stored.totp_secret).toBeNull();
    expect(stored.recovery_codes).toEqual([]);
    expect((await as(targetSession).get('/auth/me')).status).toBe(401);
    expect(outbox.some((m) => m.to === target.email)).toBe(true);
    const login = await request(app).post(`${PLATFORM_API}/auth/login`).send({ email: target.email, password: PLATFORM_PASSWORD });
    expect(login.status).toBe(200);
    expect(typeof login.body.data.access_token).toBe('string');
  });

  it('refuses to reset one\'s own authenticator', async () => {
    const res = await as().post(`/admins/${owner.id}/reset-factor`);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/own/i);
  });
});
