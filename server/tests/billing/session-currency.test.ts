import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/** 022 research R14: the organisation's currency travels in the login payload so no billing page needs a request. */
describe('billing: session currency', () => {
  beforeAll(async () => {
    await resetDb();
    await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('carries the organisation currency in user.organization', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.clinic', password: 'Password123' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.organization).toMatchObject({ currency: 'SAR' });
  });
});
