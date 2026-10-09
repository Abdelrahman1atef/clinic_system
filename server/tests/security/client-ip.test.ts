import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 026 (R9, FR-013): the client address used for audit entries comes only from the configured trusted-proxy hop
 * count (`TRUST_PROXY=0` under test) — a forged `X-Forwarded-For` header from outside the proxy is ignored, and
 * the request's own socket address is recorded instead.
 */
describe('client address (R9, FR-013)', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
  });
  afterAll(disconnectDb);

  it('ignores a forged X-Forwarded-For header with TRUST_PROXY=0', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '1.2.3.4')
      .set('User-Agent', 'client-ip-test/1.0')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);

    const entry = await waitForAudit({ action: 'login', user_id: ctx.userId, user_agent: 'client-ip-test/1.0' });
    expect(entry.ip_address).not.toBe('1.2.3.4');
  });
});
