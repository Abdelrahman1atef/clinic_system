import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { nextDate, pastDate } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import { seedTenant, type Tenant } from './fixtures';

/**
 * Hotfix bugfix/tenant-isolation (the 2026-10-08 product overview, Appendix B, finding 1): every route that takes a branch
 * id from the client — as a query filter, in a body, or in the path — answers another organisation's branch as if it did
 * not exist, and still serves a branch of the caller's own organisation.
 */
describe('tenant isolation: client-supplied branch ids', () => {
  let a: Tenant;
  let b: Tenant;
  /** A second branch of organisation A — the same-organisation case goes through the real lookup, not the default. */
  let a2: string;
  let aPatientId: string;
  let bWaitlistId: string;
  const day = nextDate(1, 3);

  const get = (path: string, token = a.token) => request(app).get(`/api/v1${path}`).set(bearer(token));
  const post = (path: string, body: object, token = a.token) => request(app).post(`/api/v1${path}`).set(bearer(token)).send(body);
  const put = (path: string, body: object, token = a.token) => request(app).put(`/api/v1${path}`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    a = await seedTenant(app, 'Alpha');
    b = await seedTenant(app, 'Beta');
    a2 = (await prisma.branch.create({ data: { organization_id: a.organizationId, name: 'Alpha North', code: 'NORTH' } })).id;
    aPatientId = (
      await prisma.patient.create({ data: { branch_id: a.branchId, patient_number: 'P-00001', first_name: 'Sara', last_name: 'Alpha', phone: '+966500000101' } })
    ).id;
    const bPatient = await prisma.patient.create({
      data: { branch_id: b.branchId, patient_number: 'P-00001', first_name: 'Sara', last_name: 'Beta', phone: '+966500000202' },
    });
    await prisma.appointment.create({
      data: {
        branch_id: b.branchId, patient_id: bPatient.id, provider_id: b.userId, appointment_number: 'APT-00001', date: new Date(`${day}T00:00:00.000Z`),
        start_time: '09:00', end_time: '09:30', duration: 30, created_by: b.userId,
      },
    });
    bWaitlistId = (
      await prisma.waitlistEntry.create({ data: { branch_id: b.branchId, patient_id: bPatient.id, preferred_date: new Date(`${pastDate()}T00:00:00.000Z`) } })
    ).id;
  });
  afterAll(disconnectDb);

  /** Reads and writes that name a branch to read from: another organisation's is a 404. */
  const scoped: Array<[string, (branch: string) => request.Test]> = [
    ['GET /patients', (branch) => get(`/patients?branch_id=${branch}`)],
    ['GET /patients/search', (branch) => get(`/patients/search?q=Sara&branch_id=${branch}`)],
    ['POST /patients/search', (branch) => post('/patients/search', { branch_id: branch })],
    ['GET /appointments', (branch) => get(`/appointments?date=${day}&branch_id=${branch}`)],
    ['GET /appointments/calendar', (branch) => get(`/appointments/calendar?date=${day}&branch_id=${branch}`)],
    ['GET /appointments/slots', (branch) => get(`/appointments/slots?provider_id=${a.userId}&date=${day}&branch_id=${branch}`)],
    ['GET /appointments/next-available', (branch) => get(`/appointments/next-available?provider_id=${a.userId}&branch_id=${branch}`)],
    ['GET /appointments/today', (branch) => get(`/appointments/today?branch_id=${branch}`)],
    ['GET /appointments/today/stats', (branch) => get(`/appointments/today/stats?branch_id=${branch}`)],
    ['GET /billing/cash-summary', (branch) => get(`/billing/cash-summary?branch_id=${branch}`)],
    // 050 (MVP v1.48 §12 rule 37): one person's collections of a branch.
    ['GET /billing/collections', (branch) => get(`/billing/collections?branch_id=${branch}`)],
    ['GET /providers', (branch) => get(`/providers?branch_id=${branch}`)],
    ['GET /providers/:id/schedule', (branch) => get(`/providers/${a.userId}/schedule?branch_id=${branch}`)],
    ['PUT /providers/:id/schedule', (branch) => put(`/providers/${a.userId}/schedule`, { branch_id: branch, entries: [] })],
    ['GET /waitlist', (branch) => get(`/waitlist?branch_id=${branch}`)],
    ['GET /branches/:id', (branch) => get(`/branches/${branch}`)],
    ['GET /branches/:id/rooms', (branch) => get(`/branches/${branch}/rooms`)],
    ['GET /branches/:id/holidays', (branch) => get(`/branches/${branch}/holidays`)],
    ['GET /branches/:id/working-hours', (branch) => get(`/branches/${branch}/working-hours`)],
    ['POST /branches/:id/holidays/copy (source_branch_id)', (branch) => post(`/branches/${a.branchId}/holidays/copy`, { source_branch_id: branch })],
  ];

  it.each(scoped)('%s answers 404 for a branch of another organisation', async (_route, call) => {
    const res = await call(b.branchId);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.branch_not_found'));
  });

  it.each(scoped)('%s still serves another branch of the caller\'s own organisation', async (_route, call) => {
    const res = await call(a2);
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);
  });

  it('never answers from the other organisation\'s cached list of the day', async () => {
    // Organisation B reads its own day first, which caches the branch's list under the branch id.
    const own = await get(`/appointments?date=${day}`, b.token);
    expect(own.status).toBe(200);
    expect(own.body.data.items).toHaveLength(1);
    const res = await get(`/appointments?date=${day}&branch_id=${b.branchId}`);
    expect(res.status).toBe(404);
    expect(res.body.data).toBeUndefined();
  });

  it('never searches the other organisation\'s patients, even after it searched them itself', async () => {
    expect((await get('/patients/search?q=Sara', b.token)).body.data).toHaveLength(1);
    const res = await get(`/patients/search?q=Sara&branch_id=${b.branchId}`);
    expect(res.status).toBe(404);
    const own = await get('/patients/search?q=Sara');
    expect(own.status).toBe(200);
    expect(own.body.data.map((p: { last_name: string }) => p.last_name)).toEqual(['Alpha']);
  });

  it('leaves the other organisation\'s waitlist untouched (no expiry written through a foreign branch id)', async () => {
    await get(`/waitlist?branch_id=${b.branchId}`);
    expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: bWaitlistId } })).status).toBe('waiting');
  });

  // 050 (MVP v1.48 §12 rule 37): a full Payments Read names any member of its own organisation — another clinic's is unknown.
  it('never reads the collections of another organisation\'s member (404)', async () => {
    const res = await get(`/billing/collections?received_by=${b.userId}`);
    expect(res.status).toBe(404);
    expect(res.body.data).toBeUndefined();
    expect((await get(`/billing/collections?received_by=${a.userId}`)).status).toBe(200);
  });

  it('refuses a malformed branch filter on the patient list and quick search (400)', async () => {
    expect((await get('/patients?branch_id=not-a-uuid')).status).toBe(400);
    expect((await get('/patients/search?q=Sara&branch_id=not-a-uuid')).status).toBe(400);
  });

  describe('writes that store a branch id', () => {
    const userBody = (branch_id: string, email: string) => ({
      branch_id, email, password: 'Strong123', first_name: 'Nada', last_name: 'Staff', role_ids: [a.roles.receptionist],
    });

    const expectBranchFieldError = (res: request.Response) => {
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual([{ field: 'branch_id', message: msg('errors.branch_not_found') }]);
    };

    it('POST /users refuses a branch of another organisation and accepts one of its own', async () => {
      expectBranchFieldError(await post('/users', userBody(b.branchId, 'nada-b@test.clinic')));
      expect(await prisma.user.count({ where: { email: 'nada-b@test.clinic' } })).toBe(0);
      const ok = await post('/users', userBody(a2, 'nada-a@test.clinic'));
      expect(ok.status).toBe(201);
      expect(ok.body.data.branch_id).toBe(a2);
    });

    it('PUT /users/:id refuses to move a user to another organisation\'s branch', async () => {
      const user = await prisma.user.findFirstOrThrow({ where: { email: 'nada-a@test.clinic' } });
      expectBranchFieldError(await put(`/users/${user.id}`, { branch_id: b.branchId }));
      expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).branch_id).toBe(a2);
      const ok = await put(`/users/${user.id}`, { branch_id: a.branchId });
      expect(ok.status).toBe(200);
      expect(ok.body.data.branch_id).toBe(a.branchId);
    });

    it('POST /waitlist refuses to file an entry under another organisation\'s branch', async () => {
      expectBranchFieldError(await post('/waitlist', { patient_id: aPatientId, branch_id: b.branchId }));
      expect(await prisma.waitlistEntry.count({ where: { branch_id: b.branchId, patient_id: aPatientId } })).toBe(0);
      const ok = await post('/waitlist', { patient_id: aPatientId, branch_id: a2 });
      expect(ok.status).toBe(201);
      expect(ok.body.data.branch_id).toBe(a2);
    });

    it('POST /patients refuses another organisation\'s branch (unchanged rule)', async () => {
      expectBranchFieldError(await post('/patients', { branch_id: b.branchId, first_name: 'Omar', last_name: 'X', phone: '+966500000303', gender: 'male', date_of_birth: '1990-01-01' }));
    });

    it('POST /appointments refuses another organisation\'s branch (unchanged rule)', async () => {
      const res = await post('/appointments', { branch_id: b.branchId, patient_id: aPatientId, provider_id: a.userId, date: day, start_time: '09:00' });
      expect(res.status).toBe(404);
      expect(res.body.message).toBe(msg('errors.branch_not_found'));
    });
  });
});
