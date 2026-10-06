import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';

/**
 * Spec §10 FR-070, 021 research R24 / T104: `voice_dictation_enabled` is an organisation setting, off by default,
 * updatable by the Owner only, and carried in the login payload's organisation.
 */
describe('organization voice dictation setting (FR-070, 021 T104)', () => {
  let ctx: SeededContext;
  let ownerToken: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('is off by default and present in the login payload organisation', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.clinic', password: 'Password123' });
    expect(res.body.data.user.organization).toMatchObject({ voice_dictation_enabled: false });
  });

  it('lets the Owner turn it on', async () => {
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(ownerToken))
      .send({ voice_dictation_enabled: true });
    expect(res.status).toBe(200);
    expect(res.body.data.voice_dictation_enabled).toBe(true);

    const login = await request(app).post('/api/v1/auth/login').send({ email: 'admin@test.clinic', password: 'Password123' });
    expect(login.body.data.user.organization).toMatchObject({ voice_dictation_enabled: true });
  });

  it('refuses a non-Owner (e.g. Admin) with 403', async () => {
    const { token } = await createUserWithRoles(app, ctx, ['admin']);
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(token))
      .send({ voice_dictation_enabled: true });
    expect(res.status).toBe(403);
  });

  it('rejects a non-boolean value with 400', async () => {
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(ownerToken))
      .send({ voice_dictation_enabled: 'yes' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['voice_dictation_enabled']);
  });
});
