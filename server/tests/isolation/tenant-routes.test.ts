import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, loginAs, bearer, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { markOverdue } from '../../src/modules/billing/billing.service';
import { parseDate } from '../../src/shared/time';

/**
 * 027 T019 (FR-001–FR-004, SC-001, MVP v1.22 §25 P16): organisation B's owner holds A's ids in the path, the query and
 * the body of the routes 027 touches — every answer is "not found" (or an empty list), and A's rows are unchanged.
 */
const seedOrg = async (label: string): Promise<SeededContext> => {
  const email = `owner-${label}@isolation.test`;
  const organization = await prisma.organization.create({ data: { name: `Isolation ${label}`, email, phone: '+966500000001' } });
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
