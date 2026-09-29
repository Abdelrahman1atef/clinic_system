import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';
import { cleanPreferences } from '../../src/modules/user/user.constants';

/** MVP v1.6 §6 rule 9 (014 FR-045): per-user interface preferences, self-service only. */
describe('cleanPreferences', () => {
  it('keeps only known keys with allowed values', () => {
    expect(cleanPreferences({ tooth_label_mode: 'fdi', chart_work_view: 'nope', colour: 'red', last_booking_source: 'phone' })).toEqual({
      tooth_label_mode: 'fdi',
      last_booking_source: 'phone',
    });
  });

  it('accepts time_format 12h and 24h only', () => {
    expect(cleanPreferences({ time_format: '24h' })).toEqual({ time_format: '24h' });
    expect(cleanPreferences({ time_format: '12h' })).toEqual({ time_format: '12h' });
    expect(cleanPreferences({ time_format: '13h' })).toEqual({});
  });

  it('reads anything that is not a plain object as no preferences', () => {
    expect(cleanPreferences(null)).toEqual({});
    expect(cleanPreferences('fdi')).toEqual({});
    expect(cleanPreferences(['fdi'])).toEqual({});
  });
});

describe('/api/v1/users/me/preferences', () => {
  let ctx: SeededContext;
  let token: string;
  const URL = '/api/v1/users/me/preferences';

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('starts empty and refuses anonymous callers', async () => {
    const res = await request(app).get(URL).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({});
    expect((await request(app).get(URL)).status).toBe(401);
    expect((await request(app).patch(URL).send({ tooth_label_mode: 'fdi' })).status).toBe(401);
  });

  it('sets values, returns the cleaned merge, and removes a key sent as null', async () => {
    const set = await request(app).patch(URL).set(bearer(token)).send({ tooth_label_mode: 'fdi', chart_work_view: 'planned' });
    expect(set.status).toBe(200);
    expect(set.body.data).toEqual({ tooth_label_mode: 'fdi', chart_work_view: 'planned' });

    const merged = await request(app).patch(URL).set(bearer(token)).send({ last_booking_source: 'phone', chart_work_view: null });
    expect(merged.body.data).toEqual({ tooth_label_mode: 'fdi', last_booking_source: 'phone' });
    expect((await request(app).get(URL).set(bearer(token))).body.data).toEqual(merged.body.data);
  });

  it('stores time_format and refuses other values', async () => {
    const ok = await request(app).patch(URL).set(bearer(token)).send({ time_format: '24h' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.time_format).toBe('24h');
    const bad = await request(app).patch(URL).set(bearer(token)).send({ time_format: '13h' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.map((e: { field: string }) => e.field)).toEqual(['time_format']);
    await request(app).patch(URL).set(bearer(token)).send({ time_format: null });
  });

  it('stores chart_style, refuses other values, removes it on null and audits the change (016)', async () => {
    const ok = await request(app).patch(URL).set(bearer(token)).send({ chart_style: 'advanced' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.chart_style).toBe('advanced');
    for (const value of ['fancy', 1]) {
      const bad = await request(app).patch(URL).set(bearer(token)).send({ chart_style: value });
      expect(bad.status).toBe(400);
      expect(bad.body.error.map((e: { field: string }) => e.field)).toEqual(['chart_style']);
    }
    const login = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(login.body.data.user.preferences).toMatchObject({ chart_style: 'advanced' });

    await request(app).patch(URL).set(bearer(token)).set('User-Agent', 'jest-prefs-style/1.0').send({ chart_style: 'basic' });
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.userId, user_agent: 'jest-prefs-style/1.0' });
    expect(entry.changes).toEqual({ 'preferences.chart_style': { before: 'advanced', after: 'basic' } });

    const cleared = await request(app).patch(URL).set(bearer(token)).send({ chart_style: null });
    expect(cleared.body.data.chart_style).toBeUndefined();
  });

  it('refuses unknown keys, values outside the list and an empty body with one field error per key', async () => {
    const bad = await request(app).patch(URL).set(bearer(token)).send({ colour: 'red', tooth_label_mode: 'roman' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.map((e: { field: string }) => e.field).sort()).toEqual(['colour', 'tooth_label_mode']);

    const empty = await request(app).patch(URL).set(bearer(token)).send({});
    expect(empty.status).toBe(400);
    expect(empty.body.error.map((e: { field: string }) => e.field)).toEqual(['preferences']);

    const array = await request(app).patch(URL).set(bearer(token)).send(['fdi']);
    expect(array.status).toBe(400);
  });

  it('drops keys stored outside the rules when reading', async () => {
    await prisma.user.update({ where: { id: ctx.userId }, data: { preferences: { tooth_label_mode: 'palmer', junk: 1, chart_work_view: 'sideways' } } });
    const res = await request(app).get(URL).set(bearer(token));
    expect(res.body.data).toEqual({ tooth_label_mode: 'palmer' });
  });

  it('records one audit entry with a per-key diff, and none when nothing changed', async () => {
    await prisma.user.update({ where: { id: ctx.userId }, data: { preferences: { tooth_label_mode: 'universal' } } });
    await request(app).patch(URL).set(bearer(token)).set('User-Agent', 'jest-prefs/1.0').send({ tooth_label_mode: 'fdi' });
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.userId, user_agent: 'jest-prefs/1.0' });
    expect(entry.user_id).toBe(ctx.userId);
    expect(entry.changes).toEqual({ 'preferences.tooth_label_mode': { before: 'universal', after: 'fdi' } });

    await request(app).patch(URL).set(bearer(token)).set('User-Agent', 'jest-prefs-noop/1.0').send({ tooth_label_mode: 'fdi' });
    expect(await expectNoAudit({ entity_type: 'user', user_agent: 'jest-prefs-noop/1.0' })).toBe(0);
  });

  it('is open to every system role, and one user never touches another', async () => {
    const users = [];
    for (const slug of SYSTEM_ROLE_SLUGS) users.push({ slug, ...(await createUserWithRoles(app, ctx, [slug])) });
    for (const u of users) {
      const res = await request(app).patch(URL).set(bearer(u.token)).send({ last_booking_source: 'referral' });
      expect({ slug: u.slug, status: res.status }).toEqual({ slug: u.slug, status: 200 });
    }
    await request(app).patch(URL).set(bearer(users[0].token)).send({ last_booking_source: 'online' });
    const other = await prisma.user.findUnique({ where: { id: users[1].userId }, select: { preferences: true } });
    expect(other?.preferences).toEqual({ last_booking_source: 'referral' });
  });

  it('travels with the login payload and stays out of admin user views', async () => {
    await request(app).patch(URL).set(bearer(token)).send({ tooth_label_mode: 'palmer' });
    const login = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(login.body.data.user.preferences).toMatchObject({ tooth_label_mode: 'palmer' });
    expect(login.body.data.user.password_hash).toBeUndefined();

    const admin = await request(app).get(`/api/v1/users/${ctx.userId}`).set(bearer(token));
    expect(admin.status).toBe(200);
    expect(admin.body.data.preferences).toBeUndefined();
    const list = await request(app).get('/api/v1/users').set(bearer(token));
    expect(list.body.data.every((u: Record<string, unknown>) => !('preferences' in u))).toBe(true);
  });
});
