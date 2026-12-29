import express from 'express';
import request from 'supertest';
import app from '../../src/app';
import prisma from '../../src/config/db';
import i18next, { i18nMiddleware } from '../../src/config/i18n';
import redis from '../../src/config/redis';
import { freezeRecoveredInstallation } from '../../src/middleware/recovery.middleware';
import { closeAudit } from '../../src/modules/audit/audit.queue';
import { closeMessages } from '../../src/modules/message/message.queue';
import { forgetCache, type InstallationState } from '../../src/shared/installation-state/installation-state.repository';
import { LIVE } from '../../src/shared/installation-state/installation-state.rules';
import { errorResponse } from '../../src/utils/response';
import { msgWith } from '../setup/i18n';

/**
 * 079 WP-05 (#1017): the sentence a clinic reads when it writes to a recovered installation, as it leaves the server.
 *
 * The rules in `installation-state.rules.ts` have their own suite, and it stops at the key. The key was right and the sentence still said `{{at}}` and
 * `{{reason}}`, so these cases read the body. Only the row is supplied here: the read, the middleware, the catalogue and - in the second block - the whole
 * application are the shipped ones. No database is needed, because the freeze answers before any router.
 */
jest.mock('../../src/config/db', () => ({ __esModule: true, ...jest.requireActual('../../src/config/db'), default: { $queryRaw: jest.fn() } }));

const ARMED = '2026-12-28T06:06:04.390Z';
// Typed by the person who ran the restore, so it holds what people type: an apostrophe, a slash, angle brackets (#1112).
const REASON = "Dr. Sami's disk / replaced <new PC>";

const row = (over: Partial<InstallationState>): void => {
  (prisma.$queryRaw as unknown as jest.Mock).mockResolvedValue([{ ...LIVE, mode: 'recovered', armed_at: new Date(ARMED), session_epoch: new Date(ARMED), operator: 'Dr. Sami', reason: REASON, ...over }]);
};

beforeEach(() => {
  forgetCache();
  row({});
});
afterAll(async () => {
  forgetCache();
  // What the application opens on import. `disconnectDb` is not used, because the database client is the stand-in above.
  await closeAudit();
  await closeMessages();
  redis.disconnect();
});

/** The middleware alone, behind the real i18n. */
const small = () => {
  const only = express();
  only.use(i18nMiddleware.handle(i18next));
  only.use(freezeRecoveredInstallation);
  only.use((_req, res) => res.status(204).end());
  return only;
};

describe('the refusal of a recovered installation, as a person reads it', () => {
  it.each(['en', 'ar'] as const)('says when it was armed and why, in %s', async (lng) => {
    const res = await request(small()).post('/api/v1/patients').set('Accept-Language', lng);
    expect(res.status).toBe(503);
    expect(res.body.message).toBe(msgWith('errors.recovery_mode', { at: ARMED, reason: REASON }, lng));
    expect(res.body.message).not.toMatch(/\{\{|\}\}|&#|&lt;/);
    // The facts stay where a program reads them.
    expect(res.body.error).toEqual({ code: 'recovery_mode', armed_at: ARMED, reason: REASON });
  });

  it('prints no braces for a row that has neither fact', async () => {
    // Both columns are nullable. Nothing in the product writes such a row, and a person must still not be shown a template.
    row({ armed_at: null, reason: null });
    const res = await request(small()).post('/api/v1/patients');
    expect(res.status).toBe(503);
    expect(res.body.message).toContain('read-only until it is activated');
    expect(res.body.message).not.toMatch(/\{\{|\}\}|null|undefined/);
  });

  it('leaves the state it could not read to its own sentence, and serves reads', async () => {
    (prisma.$queryRaw as unknown as jest.Mock).mockRejectedValue(new Error('no table'));
    const res = await request(small()).post('/api/v1/patients');
    expect([res.status, res.body.error.code]).toEqual([503, 'recovery_state_unreadable']);
    expect(res.body.message).not.toMatch(/\{\{|\}\}/);
    forgetCache();
    row({});
    expect((await request(small()).get('/api/v1/patients')).status).toBe(204);
  });
});

describe('through the application itself', () => {
  it.each([
    ['an authenticated route', '/api/v1/patients'],
    ['a public one', '/api/public/signup'],
  ])('refuses a write to %s with the same sentence', async (_what, path) => {
    const res = await request(app).post(path).set('Accept-Language', 'ar').send({});
    expect(res.status).toBe(503);
    expect(res.body.message).toBe(msgWith('errors.recovery_mode', { at: ARMED, reason: REASON }, 'ar'));
  });
});

describe('the sentence of any answer', () => {
  it('carries a typed value as it was typed, because the body is JSON and not a page', async () => {
    const only = express();
    only.use(i18nMiddleware.handle(i18next));
    only.get('/', (_req, res) => errorResponse(res, 409, 'setup.consultation_fee_not_set', undefined, { name: "Dr. O'Brien / Sons" }));
    const res = await request(only).get('/');
    expect(res.type).toBe('application/json');
    expect(res.body.message).toBe(msgWith('setup.consultation_fee_not_set', { name: "Dr. O'Brien / Sons" }));
  });
});
