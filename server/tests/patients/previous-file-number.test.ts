import request from 'supertest';
import { putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';

/** 026 US5 (T049, D21, FR-048, §7 rule 14): `previous_file_number` on create/update (≤ 50, trimmed) and exact search. */
describe('patient previous_file_number', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('is set on create, trimmed', async () => {
    const res = await request(app).post('/api/v1/patients').set(bearer(token)).send({
      branch_id: ctx.branchId, first_name: 'Had', last_name: 'File', phone: '+966500050001', gender: 'male', date_of_birth: '1990-01-01',
      previous_file_number: '  F-00099  ',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.previous_file_number).toBe('F-00099');
  });

  it('is rejected over 50 characters', async () => {
    const res = await request(app).post('/api/v1/patients').set(bearer(token)).send({
      branch_id: ctx.branchId, first_name: 'Too', last_name: 'Long', phone: '+966500050002', gender: 'male', date_of_birth: '1990-01-01',
      previous_file_number: 'x'.repeat(51),
    });
    expect(res.status).toBe(400);
  });

  it('can be set on update', async () => {
    const create = await request(app).post('/api/v1/patients').set(bearer(token)).send({
      branch_id: ctx.branchId, first_name: 'Edit', last_name: 'Later', phone: '+966500050003', gender: 'male', date_of_birth: '1990-01-01',
    });
    const res = await putFresh(app, `/api/v1/patients/${create.body.data.id}`, token, { previous_file_number: 'F-00123' });
    expect(res.status).toBe(200);
    expect(res.body.data.previous_file_number).toBe('F-00123');
  });

  it('is found by exact, case-insensitive search', async () => {
    const res = await request(app).get('/api/v1/patients/search').set(bearer(token)).query({ q: 'f-00099' });
    expect(res.status).toBe(200);
    expect(res.body.data.some((p: { previous_file_number: string | null }) => p.previous_file_number === 'F-00099')).toBe(true);
  });

  it('a partial file number does not match (exact only)', async () => {
    const res = await request(app).get('/api/v1/patients/search').set(bearer(token)).query({ q: 'F-000' });
    expect(res.status).toBe(200);
    expect(res.body.data.some((p: { previous_file_number: string | null }) => p.previous_file_number === 'F-00099')).toBe(false);
  });
});
