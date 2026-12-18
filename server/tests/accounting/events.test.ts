import request from 'supertest';
import app from '../../src/app';
import appDb from '../../src/config/db';
import { captureAccountingSource } from '../../src/modules/accounting/accounting.service';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { bearer, createUserWithRoles, provisionRoles } from '../setup/auth';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';

beforeAll(seedReferenceRows);
afterAll(disconnectDb);

it('lists reviewed events within tenant and branch scope and audits authorized retry', async () => {
  const createClinic = async (name: string) => {
    const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name } });
    const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
    const roles = await provisionRoles(organization.id);
    await prisma.tenantFeatureOverride.create({ data: { organization_id: organization.id, key: 'core.accounting', enabled: true,
      reason: 'Accounting event API test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' } });
    await bust(organization.id);
    const owner = await createUserWithRoles(app, { organizationId: organization.id, branchId: branch.id, userId: branch.id,
      roleId: roles.owner, roles }, ['owner']);
    const book = await prisma.accountingBook.create({ data: { organization_id: organization.id, currency: 'SAR', minor_digits: 2,
      timezone: 'Asia/Riyadh', fiscal_start_month: 1, cutover_day: new Date('2026-12-01'), stock_method: 'fifo', activated_at: new Date() } });
    await prisma.accountingPeriod.create({ data: { organization_id: organization.id, book_id: book.id,
      start_day: new Date('2026-12-01'), status: 'published' } });
    const event = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => captureAccountingSource(tx, {
      organization_id: organization.id, book_id: book.id, source_kind: 'invoice', source_id: `issued-${name}`,
      event_kind: 'issued', source_version: 1, predecessor_id: null, effective_day: new Date('2026-12-01'),
      payload: { branch_id: branch.id }, payload_hash: `hash-${name}`,
    })));
    return { organization, branch, roles, owner, event };
  };
  const clinic = await createClinic('Accounting event API clinic');
  const foreign = await createClinic('Foreign accounting event clinic');
  const list = await request(app).get('/api/v1/accounting/events?status=review').set(bearer(clinic.owner.token)).expect(200);
  expect(list.body.data.items).toEqual([expect.objectContaining({ id: clinic.event.id, source_id: 'issued-Accounting event API clinic', status: 'review' })]);

  await request(app).post(`/api/v1/accounting/events/${foreign.event.id}/retry`).set(bearer(clinic.owner.token)).expect(404);
  const retried = await request(app).post(`/api/v1/accounting/events/${clinic.event.id}/retry`).set(bearer(clinic.owner.token)).expect(200);
  expect(retried.body.data).toEqual({ id: clinic.event.id, status: 'pending' });
  expect(await prisma.auditLog.count({ where: { organization_id: clinic.organization.id, entity_type: 'accounting_source_event', entity_id: clinic.event.id } })).toBe(1);

  const receptionist = await createUserWithRoles(app, { organizationId: clinic.organization.id, branchId: clinic.branch.id,
    userId: clinic.branch.id, roleId: clinic.roles.receptionist, roles: clinic.roles }, ['receptionist']);
  await request(app).get('/api/v1/accounting/events').set(bearer(receptionist.token)).expect(403);
});
