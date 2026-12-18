import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import bcrypt from 'bcryptjs';
import { bustStatus } from '../../src/shared/tenant-status';
import { ADMIN_PASSWORD, bearer, loginAs, provisionRoles, seedOrgBranchAdmin, setUpBilling, type SeededContext } from '../setup/auth';

/**
 * 063 T022 (constitution 1.3.0 isolation by construction; matrix per role is covered by tests/rbac/matrix.test.ts): a clinic never sees another
 * clinic's e-invoicing settings, unit or documents; a suspended clinic reads but cannot change anything.
 */
describe('clinic e-invoicing: isolation (063)', () => {
  let a: SeededContext;
  let tokenA: string;
  const TAX = { vat_number: '399999999900003', legal_name: 'Clinic A', address_building: '1234', address_street: 'Street', address_district: 'District', address_city: 'Riyadh', address_postal: '12345' };
  const api = (method: 'get' | 'put' | 'post', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/einvoicing/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };

  beforeAll(async () => {
    await resetDb();
    a = await seedOrgBranchAdmin();
    tokenA = await loginAs(app);
    await api('put', tokenA, 'settings', TAX);
    await api('post', tokenA, 'onboarding/start');
  });
  afterAll(disconnectDb);

  it('a second clinic sees no settings, no unit and no document of the first', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other', email: 'other@test.clinic', phone: '+966500000001', ...setUpBilling() } });
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Main', code: 'OTH', is_main: true } });
    const roles = await provisionRoles(other.id);
    await prisma.user.create({
      data: { organization_id: other.id, branch_id: branch.id, email: 'owner@other.clinic', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Other', last_name: 'Owner', user_roles: { create: [{ role_id: roles.owner }] } },
    });
    const tokenB = await loginAs(app, 'owner@other.clinic');

    const own = await api('get', tokenA, 'status');
    expect(own.body.data.unit).toMatchObject({ status: 'registered' });
    const theirs = await api('get', tokenB, 'status');
    expect(theirs.status).toBe(200);
    expect(theirs.body.data.settings).toBeNull();
    expect(theirs.body.data.unit).toBeNull();
    // the rows live under the first clinic only, and the other clinic cannot set up on top of them
    const rows = await prisma.eInvoiceUnit.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].organization_id).toBe(a.organizationId);
    expect((await api('get', tokenB, 'documents')).body.data.total).toBe(0);
    // a document id of another clinic is a 404, not a leak
    const doc = await prisma.eInvoiceDocument.findFirst();
    expect(doc).toBeNull();
    expect((await api('get', tokenB, 'documents/00000000-0000-4000-8000-0000000000ad')).status).toBe(404);
  });

  it('a suspended clinic reads its status but cannot change settings or the switch', async () => {
    await prisma.organization.update({ where: { id: a.organizationId }, data: { status: 'suspended' } });
    await bustStatus(a.organizationId);
    try {
      expect((await api('get', tokenA, 'status')).status).toBe(200);
      expect((await api('put', tokenA, 'settings', { legal_name: 'Changed' })).status).toBe(403);
      expect((await api('put', tokenA, 'switch', { enabled: false })).status).toBe(403);
    } finally {
      await prisma.organization.update({ where: { id: a.organizationId }, data: { status: 'active' } });
      await bustStatus(a.organizationId);
    }
  });
});
