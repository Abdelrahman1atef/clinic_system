import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import { addMember, addService, create, list } from '../../src/modules/department/department.service';
import bcrypt from 'bcryptjs';

/**
 * 079 WP-12 T080-01 (G44, FR-040, SCALE-02): departments group staff, services and cost allocation inside one branch.
 *
 * The first case is the reason the feature is additive rather than a change to what clinics already see: an organisation
 * with no departments answers exactly as it did before this table existed. The two refusals are cross-branch leak guards,
 * so each proves the refusal rather than the happy path.
 */
const seedClinic = async (email: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Department ${email}`, email, phone: '+201000000050' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const other = await prisma.branch.create({ data: { organization_id: organization.id, name: 'North', code: 'NORTH' } });
  const roles = await provisionRoles(organization.id);
  const owner = await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, otherBranchId: other.id, ownerId: owner.id };
};

const asClinic = <T,>(organizationId: string, work: () => Promise<T>) => runAsOrganization(organizationId, work);
const actorOf = (organizationId: string, id: string) => ({ id, organization_id: organizationId });
const meta = { ip_address: null, user_agent: null };

beforeAll(resetDb);
afterAll(disconnectDb);

describe('departments (T080-01)', () => {
  it('answers exactly what a clinic without departments answered before', async () => {
    const org = await seedClinic('dept-none@test.clinic');
    await prisma.service.create({ data: { organization_id: org.organizationId, branch_id: org.branchId, name: 'Consultation', duration: 15, default_price: 100 } });

    const departments = await asClinic(org.organizationId, () => list(actorOf(org.organizationId, org.ownerId)));
    expect(departments).toEqual({ items: [] });

    const token = await loginAs(app, 'dept-none@test.clinic');
    const services = await request(app).get('/api/v1/services').set(bearer(token));
    expect(services.status).toBe(200);
    const first = services.body.data.items[0];
    expect(first).toMatchObject({ name: 'Consultation' });
    expect(Object.keys(first)).not.toContain('department_id');
    expect(Object.keys(first)).not.toContain('department');
  });

  it('refuses a membership in a branch the person does not work in, and accepts one in a branch they do', async () => {
    const org = await seedClinic('dept-member@test.clinic');
    const department = await asClinic(org.organizationId, () =>
      create({ branch_id: org.otherBranchId, name: 'Orthodontics' }, actorOf(org.organizationId, org.ownerId), meta));

    await expect(
      asClinic(org.organizationId, () => addMember(department.id, org.ownerId, actorOf(org.organizationId, org.ownerId), meta))
    ).rejects.toMatchObject({ status: 422, messageKey: 'errors.department_member_not_in_branch' });

    await prisma.userBranch.create({ data: { organization_id: org.organizationId, user_id: org.ownerId, branch_id: org.otherBranchId } });
    const joined = await asClinic(org.organizationId, () => addMember(department.id, org.ownerId, actorOf(org.organizationId, org.ownerId), meta));
    expect(joined.member_ids).toEqual([org.ownerId]);
  });

  it('lets a person hold two departments in one branch', async () => {
    const org = await seedClinic('dept-two@test.clinic');
    const first = await asClinic(org.organizationId, () => create({ branch_id: org.branchId, name: 'Front desk' }, actorOf(org.organizationId, org.ownerId), meta));
    const second = await asClinic(org.organizationId, () => create({ branch_id: org.branchId, name: 'Sterilisation' }, actorOf(org.organizationId, org.ownerId), meta));
    await asClinic(org.organizationId, () => addMember(first.id, org.ownerId, actorOf(org.organizationId, org.ownerId), meta));
    const joined = await asClinic(org.organizationId, () => addMember(second.id, org.ownerId, actorOf(org.organizationId, org.ownerId), meta));
    expect(joined.member_ids).toEqual([org.ownerId]);
    expect(await prisma.departmentMember.count({ where: { organization_id: org.organizationId, user_id: org.ownerId } })).toBe(2);
  });

  it('refuses a service from another branch', async () => {
    const org = await seedClinic('dept-service@test.clinic');
    const own = await prisma.service.create({ data: { organization_id: org.organizationId, branch_id: org.branchId, name: 'Filling', duration: 45, default_price: 400 } });
    const foreign = await prisma.service.create({ data: { organization_id: org.organizationId, branch_id: org.otherBranchId, name: 'North filling', duration: 45, default_price: 400 } });
    const department = await asClinic(org.organizationId, () => create({ branch_id: org.branchId, name: 'Restorative' }, actorOf(org.organizationId, org.ownerId), meta));

    await expect(
      asClinic(org.organizationId, () => addService(department.id, foreign.id, actorOf(org.organizationId, org.ownerId), meta))
    ).rejects.toMatchObject({ status: 422, messageKey: 'errors.department_service_other_branch' });

    const linked = await asClinic(org.organizationId, () => addService(department.id, own.id, actorOf(org.organizationId, org.ownerId), meta));
    expect(linked.service_ids).toEqual([own.id]);
  });

  it('answers through the route, and another clinic\'s department is not found', async () => {
    const org = await seedClinic('dept-route@test.clinic');
    const token = await loginAs(app, 'dept-route@test.clinic');

    const created = await request(app).post('/api/v1/departments').set(bearer(token)).send({ branch_id: org.branchId, name: 'Front desk' });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;

    const read = await request(app).get(`/api/v1/departments/${id}`).set(bearer(token));
    expect(read.status).toBe(200);
    expect(read.body.data).toMatchObject({ name: 'Front desk', branch_id: org.branchId, member_ids: [], service_ids: [] });

    const listed = await request(app).get(`/api/v1/departments?branch_id=${org.branchId}`).set(bearer(token));
    expect(listed.status).toBe(200);
    expect(listed.body.data.items.map((d: { name: string }) => d.name)).toEqual(['Front desk']);

    const other = await seedClinic('dept-route-other@test.clinic');
    const otherToken = await loginAs(app, 'dept-route-other@test.clinic');
    const foreign = await request(app).get(`/api/v1/departments/${id}`).set(bearer(otherToken));
    expect(foreign.status).toBe(404);
    expect(other.branchId).not.toBe(org.branchId);
  });
});
