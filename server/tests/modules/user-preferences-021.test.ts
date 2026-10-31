import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { cleanPreferences, isAllowedPreference, PERIO_SEGMENTS } from '../../src/modules/user/user.constants';

/** 021 data-model *Preferences* (MVP v1.16 §6 rule 9, research R30): enum, boolean, subset and custom-order keys. */
const CUSTOM = PERIO_SEGMENTS.map((segment, i) => ({ segment, direction: i % 2 === 0 ? 'md' : 'dm' }));

const VALID: Record<string, unknown[]> = {
  perio_probing_order: ['standard', 'bern', 'right_to_left', 'custom'],
  perio_probing_custom: [CUSTOM, [...CUSTOM].reverse()],
  perio_entry_mode: ['passes', 'pairs'],
  perio_indices: [[], ['plaque'], ['plaque', 'pi_gi', 'implant_indices', 'recession']],
  perio_graph_mirror: [true, false],
  hide_wisdom_teeth: [true, false],
  voice_dictation: [true, false],
  sidebar_collapsed: [true, false],
  bill_alert_sound: [true, false],
  chart_layers: [[], ['ortho'], ['pulp', 'bone', 'ortho']],
  chart_summary_grouping: ['jaw', 'quadrant', 'sextant'],
};

const INVALID: Record<string, unknown[]> = {
  perio_probing_order: ['zigzag', true, ['standard']],
  perio_probing_custom: [
    'custom',
    CUSTOM.slice(0, 7), // 7 entries
    [...CUSTOM, CUSTOM[0]], // 9 entries
    [...CUSTOM.slice(0, 7), { segment: CUSTOM[0].segment, direction: 'md' }], // a segment twice
    CUSTOM.map((s) => ({ ...s, direction: 'up' })),
    CUSTOM.map((s) => ({ ...s, segment: 'upper' })),
    CUSTOM.map((s) => ({ ...s, extra: 1 })),
    CUSTOM.map((s) => s.segment),
  ],
  perio_entry_mode: ['both', 1],
  perio_indices: ['plaque', ['plaque', 'tartar'], ['plaque', 'plaque'], [1], { plaque: true }],
  perio_graph_mirror: ['true', 1, 0],
  hide_wisdom_teeth: ['yes', []],
  voice_dictation: ['on', 1],
  sidebar_collapsed: ['collapsed', 1],
  bill_alert_sound: ['loud', 1],
  chart_layers: ['ortho', ['enamel'], ['bone', 'bone']],
  chart_summary_grouping: ['arch', false],
};

describe('typed preference rules', () => {
  it.each(Object.entries(VALID))('accepts every allowed value of %s', (key, values) => {
    for (const value of values) expect({ value, ok: isAllowedPreference(key as never, value) }).toEqual({ value, ok: true });
  });

  it.each(Object.entries(INVALID))('rejects values outside the rules of %s', (key, values) => {
    for (const value of values) expect({ value, ok: isAllowedPreference(key as never, value) }).toEqual({ value, ok: false });
  });

  it('cleanPreferences keeps valid typed values and drops the rest', () => {
    expect(
      cleanPreferences({
        perio_indices: ['plaque', 'recession'], chart_layers: ['enamel'], voice_dictation: true, hide_wisdom_teeth: 'yes',
        perio_probing_custom: CUSTOM, perio_probing_order: 'custom', tooth_label_mode: 'fdi',
      })
    ).toEqual({ perio_indices: ['plaque', 'recession'], voice_dictation: true, perio_probing_custom: CUSTOM, perio_probing_order: 'custom', tooth_label_mode: 'fdi' });
  });
});

describe('PATCH /api/v1/users/me/preferences — 021 keys', () => {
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

  it('stores every new key and returns the merged, cleaned object', async () => {
    const body = {
      perio_probing_order: 'custom', perio_probing_custom: CUSTOM, perio_entry_mode: 'pairs', perio_indices: ['plaque', 'recession'],
      perio_graph_mirror: true, hide_wisdom_teeth: true, voice_dictation: false, sidebar_collapsed: true, chart_layers: ['pulp', 'ortho'],
      chart_summary_grouping: 'sextant',
    };
    const res = await request(app).patch(URL).set(bearer(token)).send(body);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(body);
    expect((await request(app).get(URL).set(bearer(token))).body.data).toEqual(body);
  });

  it.each(Object.entries(INVALID))('refuses %s outside its rules with one field error', async (key, values) => {
    for (const value of values) {
      const res = await request(app).patch(URL).set(bearer(token)).send({ [key]: value });
      expect({ value, status: res.status }).toEqual({ value, status: 400 });
      expect(res.body.error.map((e: { field: string }) => e.field)).toEqual([key]);
    }
  });

  it('reports each offending key once when several are wrong', async () => {
    const res = await request(app).patch(URL).set(bearer(token)).send({ perio_indices: ['tartar'], chart_layers: ['pulp'], voice_dictation: 'on' });
    expect(res.status).toBe(400);
    expect(res.body.error.map((e: { field: string }) => e.field).sort()).toEqual(['perio_indices', 'voice_dictation']);
  });

  it('removes a key sent as null and keeps false as a stored value', async () => {
    const res = await request(app).patch(URL).set(bearer(token)).send({ perio_probing_custom: null, perio_graph_mirror: false });
    expect(res.status).toBe(200);
    expect(res.body.data.perio_probing_custom).toBeUndefined();
    expect(res.body.data.perio_graph_mirror).toBe(false);
  });

  it('audits a changed list with its before and after, and records nothing for an equal list', async () => {
    await prisma.user.update({ where: { id: ctx.userId }, data: { preferences: { chart_layers: ['pulp'] } } });
    await request(app).patch(URL).set(bearer(token)).set('User-Agent', 'jest-prefs-021/1.0').send({ chart_layers: ['pulp', 'bone'] });
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.userId, user_agent: 'jest-prefs-021/1.0' });
    expect(entry.changes).toEqual({ 'preferences.chart_layers': { before: ['pulp'], after: ['pulp', 'bone'] } });

    await request(app).patch(URL).set(bearer(token)).set('User-Agent', 'jest-prefs-021-noop/1.0').send({ chart_layers: ['pulp', 'bone'] });
    expect(await expectNoAudit({ entity_type: 'user', user_agent: 'jest-prefs-021-noop/1.0' })).toBe(0);
  });

  it('travels with the login payload', async () => {
    await request(app).patch(URL).set(bearer(token)).send({ hide_wisdom_teeth: true, perio_indices: ['pi_gi'] });
    const login = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(login.body.data.user.preferences).toMatchObject({ hide_wisdom_teeth: true, perio_indices: ['pi_gi'] });
  });
});
