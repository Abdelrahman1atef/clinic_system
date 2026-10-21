import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';

describe('branch module (FR-011, FR-006)', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('rejects a branch without a code', async () => {
    const res = await request(app)
      .post('/api/v1/branches')
      .set(bearer(token))
      .send({ organization_id: ctx.organizationId, name: 'No Code' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['code']);
  });

  it('creates, lists, reads, updates and soft-deletes a branch', async () => {
    const created = await request(app)
      .post('/api/v1/branches')
      .set(bearer(token))
      .send({ organization_id: ctx.organizationId, name: 'North', name_ar: 'الشمال', code: 'NORTH', city: 'Riyadh' });
    expect(created.status).toBe(201);
    expect(created.body.message).toBe(msg('messages.branch_created'));
    const id = created.body.data.id as string;

    const list = await request(app).get('/api/v1/branches').set(bearer(token));
    expect(list.status).toBe(200);
    expect((list.body.data as { id: string }[]).map((b) => b.id)).toEqual(expect.arrayContaining([ctx.branchId, id]));

    const one = await request(app).get(`/api/v1/branches/${id}`).set(bearer(token));
    expect(one.body.data.name_ar).toBe('الشمال');

    const updated = await request(app).put(`/api/v1/branches/${id}`).set(bearer(token)).send({ city: 'Jeddah', status: 'active' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.city).toBe('Jeddah');

    const removed = await request(app).delete(`/api/v1/branches/${id}`).set(bearer(token));
    expect(removed.status).toBe(200);
    expect(removed.body.data.status).toBe('inactive');
    expect(removed.body.message).toBe(msg('messages.branch_deleted'));
  });

  it('returns 409 for a duplicate code inside the same organisation', async () => {
    const res = await request(app)
      .post('/api/v1/branches')
      .set(bearer(token))
      .send({ organization_id: ctx.organizationId, name: 'Dup', code: 'MAIN' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.branch_code_taken') });
  });

  it('rejects an invalid status and a bad country code', async () => {
    const res = await request(app)
      .put(`/api/v1/branches/${ctx.branchId}`)
      .set(bearer(token))
      .send({ status: 'closed', country: 'Saudi' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field).sort()).toEqual(['country', 'status']);
  });

  // Live walk 2026-10-20: "call us" was saved as the branch phone, and patient messages then read "please call us on call
  // us" ({{branch_phone}}, spec §13 rule 11). The branch and organisation phones follow the patient phone rule.
  it('refuses a branch or organisation phone that is not a phone number, and still lets it be cleared', async () => {
    const bad = await request(app).put(`/api/v1/branches/${ctx.branchId}`).set(bearer(token)).send({ phone: 'call us' });
    expect(bad.status).toBe(400);
    expect((bad.body.error as { field: string }[]).map((e) => e.field)).toEqual(['phone']);
    expect((await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token)).send({ phone: 'call us' })).status).toBe(400);
    expect((await request(app).put(`/api/v1/branches/${ctx.branchId}`).set(bearer(token)).send({ phone: '011 234 5678' })).status).toBe(200);
    expect((await request(app).put(`/api/v1/branches/${ctx.branchId}`).set(bearer(token)).send({ phone: '' })).status).toBe(200);
  });

  it('returns 404 for an unknown branch', async () => {
    const res = await request(app).get('/api/v1/branches/00000000-0000-4000-8000-000000000000').set(bearer(token));
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.branch_not_found'));
  });
});
