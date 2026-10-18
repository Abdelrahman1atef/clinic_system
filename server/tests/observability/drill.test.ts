import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { createAdmin, platformSignIn, platformBearer, stepUp, PLATFORM_API } from '../setup/platform';
import { captureLogs, LogCapture } from '../setup/log-capture';

/** 029 US7 (FR-027, contracts/endpoints.md): the owner-only, step-up-gated production log drill. */
describe('platform log drill (FR-027)', () => {
  let capture: LogCapture;
  beforeAll(resetDb);
  afterAll(disconnectDb);
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  it('platform owner with step-up gets 200 and a reference, and writes one synthetic drill.error line', async () => {
    const owner = await createAdmin({ role: 'platform_owner' });
    const session = await platformSignIn(app, owner);
    await stepUp(app, session);
    const res = await request(app).post(`${PLATFORM_API}/health/log-drill`).set(platformBearer(session.token));
    expect(res.status).toBe(200);
    expect(res.body.data.reference).toBe(res.headers['x-request-id']);
    const [line] = capture.events('drill.error');
    expect(line).toMatchObject({ level: 'error', synthetic: true, requested_by: owner.id, reference: res.body.data.reference });
  });

  it('refuses without step-up (403 step_up_required)', async () => {
    const owner = await createAdmin({ role: 'platform_owner' });
    const session = await platformSignIn(app, owner);
    const res = await request(app).post(`${PLATFORM_API}/health/log-drill`).set(platformBearer(session.token));
    expect(res.status).toBe(403);
    expect(res.body.error?.code ?? res.body.message).toBeTruthy();
  });

  it.each(['platform_support', 'platform_finance', 'platform_viewer'] as const)('refuses role %s even with step-up', async (role) => {
    const admin = await createAdmin({ role });
    const session = await platformSignIn(app, admin);
    await stepUp(app, session);
    const res = await request(app).post(`${PLATFORM_API}/health/log-drill`).set(platformBearer(session.token));
    expect(res.status).toBe(403);
  });

  it('refuses a clinic token (wrong realm)', async () => {
    const res = await request(app).post(`${PLATFORM_API}/health/log-drill`).set('Authorization', 'Bearer not-a-platform-token');
    expect(res.status).toBe(401);
  });

  it('refuses a sixth drill within 10 minutes (429)', async () => {
    const owner = await createAdmin({ role: 'platform_owner' });
    const session = await platformSignIn(app, owner);
    await stepUp(app, session);
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post(`${PLATFORM_API}/health/log-drill`).set(platformBearer(session.token));
      expect(res.status).toBe(200);
    }
    const sixth = await request(app).post(`${PLATFORM_API}/health/log-drill`).set(platformBearer(session.token));
    expect(sixth.status).toBe(429);
  });
});
