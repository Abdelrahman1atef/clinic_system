import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, loginAs, bearer, setUpBilling, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { markOverdue } from '../../src/modules/billing/billing.service';
import { parseDate } from '../../src/shared/time';
import { createAdmin } from '../setup/platform';

/**
 * 027 T019 (FR-001–FR-004, SC-001, MVP v1.22 §25 P16): organisation B's owner holds A's ids in the path, the query and
 * the body of the routes 027 touches — every answer is "not found" (or an empty list), and A's rows are unchanged.
 */
const seedOrg = async (label: string): Promise<SeededContext> => {
  const email = `owner-${label}@isolation.test`;
  // 049 (MVP v1.47 §5 SR3): both clinics issue invoices below — their billing settings are confirmed.
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Isolation ${label}`, email, phone: '+966500000001', ...setUpBilling() } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: `Main ${label}`, code: `M-${label}`, is_main: true } });
  const roles = await provisionRoles(organization.id);
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: `Owner${label}`, last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles };
};

describe('two-organisation isolation on the routes 027 touches', () => {
  let a: SeededContext;
  let b: SeededContext;
  let tokenA: string;
  let tokenB: string;
  let patientA: string;
  let customRoleA: string;

  const as = (token: string) => ({
    get: (url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token)),
    put: (url: string, body: object = {}) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body),
    post: (url: string, body: object = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body),
    del: (url: string) => request(app).delete(`/api/v1/${url}`).set(bearer(token)),
  });

  beforeAll(async () => {
    await resetDb();
    a = await seedOrg('A');
    b = await seedOrg('B');
    tokenA = await loginAs(app, 'owner-A@isolation.test', ADMIN_PASSWORD);
    tokenB = await loginAs(app, 'owner-B@isolation.test', ADMIN_PASSWORD);
    patientA = (
      await prisma.patient.create({
        data: { branch_id: a.branchId, patient_number: 'P-ISO-1', first_name: 'Alia', last_name: 'Only', phone: '+966500001234', phone_normalized: '+966500001234', gender: 'female', date_of_birth: new Date('1990-01-01') },
      })
    ).id;
    customRoleA = (await prisma.role.create({ data: { organization_id: a.organizationId, name: 'A custom', slug: 'a-custom' } })).id;
  });
  afterAll(disconnectDb);

  describe("B's owner with A's ids", () => {
    it.each([
      ['branch read', (c: ReturnType<typeof as>) => c.get(`branches/${a.branchId}`)],
      ['branch update', (c: ReturnType<typeof as>) => c.put(`branches/${a.branchId}`, { name: 'Hijacked' })],
      ['branch delete', (c: ReturnType<typeof as>) => c.del(`branches/${a.branchId}`)],
      ['patient read', (c: ReturnType<typeof as>) => c.get(`patients/${patientA}`)],
      ['patient update', (c: ReturnType<typeof as>) => c.put(`patients/${patientA}`, { first_name: 'Hijacked' })],
      ['patient delete', (c: ReturnType<typeof as>) => c.del(`patients/${patientA}`)],
      ['role read', (c: ReturnType<typeof as>) => c.get(`roles/${customRoleA}`)],
      ['role update', (c: ReturnType<typeof as>) => c.put(`roles/${customRoleA}`, { name: 'Hijacked' })],
      ['role permissions', (c: ReturnType<typeof as>) => c.put(`roles/${customRoleA}/permissions`, { permissions: [] })],
      ['role delete', (c: ReturnType<typeof as>) => c.del(`roles/${customRoleA}`)],
      ['user read', (c: ReturnType<typeof as>) => c.get(`users/${a.userId}`)],
      ['user update', (c: ReturnType<typeof as>) => c.put(`users/${a.userId}`, { first_name: 'Hijacked' })],
      ['user delete', (c: ReturnType<typeof as>) => c.del(`users/${a.userId}`)],
      ['provider schedule of A with A\'s branch', (c: ReturnType<typeof as>) => c.put(`providers/${a.userId}/schedule`, { branch_id: a.branchId, entries: [] })],
      ['provider schedule of B with A\'s branch', (c: ReturnType<typeof as>) => c.put(`providers/${b.userId}/schedule`, { branch_id: a.branchId, entries: [] })],
    ])('%s → 404', async (_name, call) => {
      const res = await call(as(tokenB));
      expect(res.status).toBe(404);
    });

    it('lists show nothing of A', async () => {
      const client = as(tokenB);
      const branches = (await client.get('branches')).body.data as Array<{ id: string }>;
      expect(branches.map((r) => r.id)).toEqual([b.branchId]);
      const users = (await client.get('users')).body.data as Array<{ id: string }>;
      expect(users.map((r) => r.id)).not.toContain(a.userId);
      const roles = (await client.get('roles')).body.data as Array<{ id: string }>;
      expect(roles.map((r) => r.id)).not.toContain(customRoleA);
    });

    it("a patient search by A's patient's phone finds nobody", async () => {
      const res = await as(tokenB).get('patients/search?q=%2B966500001234');
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain('Alia');
    });
  });

  describe("A's rows are unchanged after B's attempts", () => {
    it('the branch, patient, role and user are exactly as seeded', async () => {
      expect((await prisma.branch.findUniqueOrThrow({ where: { id: a.branchId } })).name).toBe('Main A');
      expect((await prisma.branch.findUniqueOrThrow({ where: { id: a.branchId } })).status).toBe('active');
      const patient = await prisma.patient.findUniqueOrThrow({ where: { id: patientA } });
      expect(patient.first_name).toBe('Alia');
      expect(patient.status).toBe('active');
      expect((await prisma.role.findUniqueOrThrow({ where: { id: customRoleA } })).name).toBe('A custom');
      const user = await prisma.user.findUniqueOrThrow({ where: { id: a.userId } });
      expect(user.first_name).toBe('OwnerA');
      expect(user.status).toBe('active');
      expect(await prisma.providerSchedule.count({ where: { user_id: { in: [a.userId, b.userId] } } })).toBe(0);
    });

    it("A's owner still reads their own rows", async () => {
      const client = as(tokenA);
      expect((await client.get(`branches/${a.branchId}`)).status).toBe(200);
      expect((await client.get(`patients/${patientA}`)).status).toBe(200);
      expect((await client.get(`roles/${customRoleA}`)).status).toBe(200);
      expect((await client.get(`users/${a.userId}`)).status).toBe(200);
    });
  });

  // 028 T107: the clinic routes 028 adds or changes — B's owner never reaches A's sessions, factors, announcements, plan or specialties.
  describe('the 028 clinic routes', () => {
    let sessionA: string;
    let announcementA: string;
    let specialtyId: string;

    beforeAll(async () => {
      const admin = await createAdmin({ role: 'platform_support' });
      sessionA = (
        await prisma.supportSession.create({
          data: {
            organization_id: a.organizationId, platform_admin_id: admin.id, target_user_id: a.userId, mode: 'read_only', ticket_reference: 'ISO-1', reason: 'isolation',
            minutes: 30, status: 'pending',
          },
        })
      ).id;
      announcementA = (
        await prisma.announcement.create({
          data: {
            title: 'Only A', title_ar: 'لـ A فقط', body: 'Only for clinic A', body_ar: 'لعيادة A فقط', audience: { organization_ids: [a.organizationId] },
            starts_at: new Date(Date.now() - 3_600_000), ends_at: new Date(Date.now() + 3_600_000), created_by: admin.id,
          },
        })
      ).id;
      specialtyId = (
        await prisma.specialty.create({
          data: { slug: 'iso-only-a', name: 'Iso Only A', name_ar: 'تخصص A', status: 'available', module_keys: [] },
        })
      ).id;
      await prisma.organizationSpecialty.create({ data: { organization_id: a.organizationId, specialty_id: specialtyId, is_primary: false } });
    });

    it.each([
      ['support session approve', (c: ReturnType<typeof as>) => c.post(`support-access/sessions/${sessionA}/approve`)],
      ['support session decline', (c: ReturnType<typeof as>) => c.post(`support-access/sessions/${sessionA}/decline`)],
      ['support session end', (c: ReturnType<typeof as>) => c.post(`support-access/sessions/${sessionA}/end`)],
      ['factor reset of A\'s user', (c: ReturnType<typeof as>) => c.post(`users/${a.userId}/factor/reset`)],
      ['dismiss of an announcement for A only', (c: ReturnType<typeof as>) => c.post(`announcements/${announcementA}/dismiss`)],
    ])('%s → 404', async (_name, call) => {
      const res = await call(as(tokenB));
      expect(res.status).toBe(404);
    });

    it("A's session and announcement are unchanged after B's attempts", async () => {
      expect((await prisma.supportSession.findUniqueOrThrow({ where: { id: sessionA } })).status).toBe('pending');
      expect(await prisma.announcementDismissal.count({ where: { announcement_id: announcementA } })).toBe(0);
    });

    it("B's plan, support settings and specialties show nothing of A", async () => {
      const client = as(tokenB);
      const mine = await client.get('specialties/mine');
      expect(mine.status).toBe(200);
      expect(JSON.stringify(mine.body)).not.toContain('iso-only-a');
      const plan = await client.get('plan');
      expect(plan.status).toBe(200);
      expect(JSON.stringify(plan.body)).not.toContain(a.organizationId);
      const support = await client.get('support-access');
      expect(support.status).toBe(200);
      expect(JSON.stringify(support.body)).not.toContain(sessionA);
    });

    it("A's plan limit does not stop B's creations (guarded creations are per organisation)", async () => {
      const before = (await prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId } })).plan_id;
      const free = await prisma.plan.create({ data: { code: 'iso-tiny', name: 'Tiny', name_ar: 'صغير', limits: { users: 1 }, module_keys: [] } });
      await prisma.organization.update({ where: { id: a.organizationId }, data: { plan_id: free.id } });
      const created = await as(tokenB).post('users', {
        email: 'second-b@isolation.test', first_name: 'Second', last_name: 'B', password: ADMIN_PASSWORD, branch_id: b.branchId, role_ids: [b.roles.owner],
      });
      expect(created.status).toBe(201);
      const refused = await as(tokenA).post('users', {
        email: 'second-a@isolation.test', first_name: 'Second', last_name: 'A', password: ADMIN_PASSWORD, branch_id: a.branchId, role_ids: [a.roles.owner],
      });
      expect(refused.body.error.code).toBe('plan_limit_reached');
      await prisma.organization.update({ where: { id: a.organizationId }, data: { plan_id: before } });
    });
  });

  describe('the overdue run is limited to the organisation it is given (D-3)', () => {
    it("marks only that organisation's invoices", async () => {
      const issue = async (client: ReturnType<typeof as>, patient: string) => {
        const draft = await client.post('invoices', { patient_id: patient, items: [{ description: 'Filling', unit_price: 100 }] });
        expect(draft.status).toBe(201);
        expect((await client.post(`invoices/${draft.body.data.id}/issue`)).status).toBe(200);
        await prisma.invoice.update({ where: { id: draft.body.data.id }, data: { due_date: parseDate('2020-01-01') } });
        return draft.body.data.id as string;
      };
      const patientB = (
        await prisma.patient.create({ data: { branch_id: b.branchId, patient_number: 'P-ISO-2', first_name: 'Bilal', last_name: 'Only', phone: '+966500004321' } })
      ).id;
      const invoiceA = await issue(as(tokenA), patientA);
      const invoiceB = await issue(as(tokenB), patientB);

      expect(await markOverdue(b.organizationId)).toBe(1);
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceB } })).status).toBe('overdue');
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceA } })).status).toBe('issued');

      expect(await markOverdue(a.organizationId)).toBe(1);
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceA } })).status).toBe('overdue');
    });
  });
});
