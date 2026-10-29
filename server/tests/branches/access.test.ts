import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import bcrypt from 'bcryptjs';

/**
 * 047 (MVP v1.45 §6 rule 35; audit 2026-10-25 TEN-02; owner decisions 2026-10-27): a member works in the branches they are
 * assigned to. Work lists and actions stop at them; the patient file stays clinic-wide; `branches:access_all` (Owner, Admin,
 * Accountant) works everywhere; the set is read per request, and the header's switcher picks the active branch.
 */
describe('branch access (§6 rule 35)', () => {
  let ctx: CycleContext;
  /** The second branch. */
  let north: string;
  /** A receptionist who works in the north branch only. */
  let northDesk: { id: string; token: string };
  /** A patient registered in the north branch, with an appointment there today. */
  let northPatient: string;
  let northAppointment: string;
  /** An appointment of the main branch today. */
  let mainAppointment: string;

  const get = (path: string, token: string, headers: Record<string, string> = {}) => request(app).get(`/api/v1${path}`).set(bearer(token)).set(headers);
  const post = (path: string, token: string, body: object = {}, headers: Record<string, string> = {}) =>
    request(app).post(`/api/v1${path}`).set(bearer(token)).set(headers).send(body);
  const put = (path: string, token: string, body: object) => request(app).put(`/api/v1${path}`).set(bearer(token)).send(body);
  const ids = (res: request.Response) => (res.body.data.items ?? res.body.data).map((row: { id: string }) => row.id);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    north = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', name_ar: 'الشمال', code: 'NORTH' } })).id;
    const email = 'north-desk@test.clinic';
    const user = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: north, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'North', last_name: 'Desk',
        user_roles: { create: [{ role_id: ctx.roles.receptionist }] },
      },
    });
    northDesk = { id: user.id, token: await loginAs(app, email) };
    northPatient = (
      await prisma.patient.create({ data: { branch_id: north, patient_number: 'P-NORTH-1', first_name: 'Layla', last_name: 'North', phone: '+966500007001' } })
    ).id;
    northAppointment = (await createAppointment(ctx, { branchId: north, patientId: northPatient, startTime: '11:00' })).id;
    mainAppointment = (await createAppointment(ctx, { startTime: '09:00' })).id;
  });
  afterAll(disconnectDb);

  describe('a member limited to their branch', () => {
    it('reads their own branch\'s work lists only', async () => {
      const board = await get('/appointments/today', ctx.receptionist.token);
      expect(board.status).toBe(200);
      const list = await get(`/appointments?date=${today()}`, ctx.receptionist.token);
      expect(ids(list)).toContain(mainAppointment);
      expect(ids(list)).not.toContain(northAppointment);
    });

    it('is refused another branch named in the address, as if it did not exist (404)', async () => {
      for (const path of [`/appointments?date=${today()}&branch_id=${north}`, `/appointments/today?branch_id=${north}`, `/waitlist?branch_id=${north}`]) {
        const res = await get(path, ctx.receptionist.token);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe(msg('errors.branch_not_found'));
      }
    });

    it('cannot act on another branch\'s appointment (404 "not one of yours"), and nothing changes', async () => {
      const res = await post(`/appointments/${northAppointment}/check-in`, ctx.receptionist.token);
      expect(res.status).toBe(404);
      expect(res.body.message).toBe(msg('errors.appointment_not_found'));
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: northAppointment } })).status).toBe('scheduled');
    });

    it('cannot file a waitlist entry under another branch', async () => {
      const res = await post('/waitlist', ctx.receptionist.token, { patient_id: ctx.patientId, branch_id: north });
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual([{ field: 'branch_id', message: msg('errors.branch_not_found') }]);
    });

    it('still sees the whole patient file: search, the record and the patient\'s appointments from every branch', async () => {
      const search = await get('/patients/search?q=Layla', ctx.receptionist.token);
      expect(search.status).toBe(200);
      expect(ids(search)).toEqual([northPatient]);
      expect((await get(`/patients/${northPatient}`, ctx.receptionist.token)).status).toBe(200);
      expect((await get(`/appointments/${northAppointment}`, ctx.receptionist.token)).status).toBe(200);
      const hub = await get(`/appointments?patient_id=${northPatient}`, ctx.receptionist.token);
      expect(hub.status).toBe(200);
      expect(ids(hub)).toEqual([northAppointment]);
    });

    it('a switcher header naming a branch they do not work in falls back to their default branch', async () => {
      const list = await get(`/appointments?date=${today()}`, ctx.receptionist.token, { 'X-Branch-Id': north });
      expect(ids(list)).toContain(mainAppointment);
      expect(ids(list)).not.toContain(northAppointment);
    });

    it('a doctor of the main branch cannot start a visit on a north appointment', async () => {
      await prisma.appointment.update({ where: { id: northAppointment }, data: { status: 'checked_in', check_in_time: new Date() } });
      try {
        const res = await post('/encounters', ctx.doctor.token, { appointment_id: northAppointment });
        expect(res.status).toBe(404);
        expect(await prisma.encounter.count({ where: { appointment_id: northAppointment } })).toBe(0);
      } finally {
        await prisma.appointment.update({ where: { id: northAppointment }, data: { status: 'scheduled', check_in_time: null } });
      }
    });
  });

  describe('branches:access_all', () => {
    it('is granted to Owner, Admin and Accountant by default, and the session lists every branch for them', async () => {
      const grants = await prisma.rolePermission.findMany({
        where: { permission: { resource: 'branches', action: 'access_all' }, role: { organization_id: ctx.organizationId } },
        select: { role: { select: { slug: true } } },
      });
      expect(grants.map((g) => g.role.slug).sort()).toEqual(['accountant', 'admin', 'owner']);
      const owner = await post('/auth/login', '', { email: 'admin@test.clinic', password: ADMIN_PASSWORD });
      expect(owner.body.data.user.branches.map((b: { id: string }) => b.id).sort()).toEqual([ctx.branchId, north].sort());
      const desk = await post('/auth/login', '', { email: 'north-desk@test.clinic', password: ADMIN_PASSWORD });
      expect(desk.body.data.user.branches.map((b: { id: string }) => b.id)).toEqual([north]);
    });

    it('lets the Owner read and act in any branch', async () => {
      const list = await get(`/appointments?date=${today()}&branch_id=${north}`, ctx.ownerToken);
      expect(list.status).toBe(200);
      expect(ids(list)).toEqual([northAppointment]);
      const switched = await get(`/appointments?date=${today()}`, ctx.ownerToken, { 'X-Branch-Id': north });
      expect(ids(switched)).toEqual([northAppointment]);
    });
  });

  describe('assigning branches (Users Write)', () => {
    it('applies at once, without a new sign-in, and the switcher then picks the active branch', async () => {
      const res = await put(`/users/${ctx.receptionist.id}`, ctx.ownerToken, { branch_ids: [ctx.branchId, north] });
      expect(res.status).toBe(200);
      expect([...res.body.data.branch_ids].sort()).toEqual([ctx.branchId, north].sort());
      expect(res.body.data.branch_id).toBe(ctx.branchId);
      const switched = await get(`/appointments?date=${today()}`, ctx.receptionist.token, { 'X-Branch-Id': north });
      expect(ids(switched)).toEqual([northAppointment]);
      expect((await get(`/appointments?date=${today()}&branch_id=${north}`, ctx.receptionist.token)).status).toBe(200);
    });

    it('takes a branch away at once too', async () => {
      expect((await put(`/users/${ctx.receptionist.id}`, ctx.ownerToken, { branch_ids: [ctx.branchId] })).status).toBe(200);
      expect((await get(`/appointments?date=${today()}&branch_id=${north}`, ctx.receptionist.token)).status).toBe(404);
    });

    it('refuses a default branch outside the member\'s branches (422 user.default_branch_missing), changing nothing', async () => {
      const res = await put(`/users/${ctx.receptionist.id}`, ctx.ownerToken, { branch_ids: [north], branch_id: ctx.branchId });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('user.default_branch_missing'));
      const user = await get(`/users/${ctx.receptionist.id}`, ctx.ownerToken);
      expect(user.body.data.branch_ids).toEqual([ctx.branchId]);
    });

    it('moving the default branch alone moves the member (the old branch leaves the set)', async () => {
      const res = await put(`/users/${northDesk.id}`, ctx.ownerToken, { branch_id: ctx.branchId });
      expect(res.status).toBe(200);
      expect(res.body.data.branch_ids).toEqual([ctx.branchId]);
      await put(`/users/${northDesk.id}`, ctx.ownerToken, { branch_id: north });
    });

    it('creates a member in several branches, and refuses another clinic\'s branch before creating anything', async () => {
      const body = { email: 'two-branches@test.clinic', password: 'Strong123', first_name: 'Two', last_name: 'Branches', role_ids: [ctx.roles.receptionist] };
      const created = await post('/users', ctx.ownerToken, { ...body, branch_id: north, branch_ids: [north, ctx.branchId] });
      expect(created.status).toBe(201);
      expect([...created.body.data.branch_ids].sort()).toEqual([ctx.branchId, north].sort());
      const stranger = '00000000-0000-4000-8000-000000000047';
      const refused = await post('/users', ctx.ownerToken, { ...body, email: 'stranger@test.clinic', branch_id: north, branch_ids: [north, stranger] });
      expect(refused.status).toBe(400);
      expect(await prisma.user.count({ where: { email: 'stranger@test.clinic' } })).toBe(0);
    });
  });
});
