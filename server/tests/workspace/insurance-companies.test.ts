import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 021 US19 (FR-120; MVP v1.16 §7 rule 13 and the `InsuranceCompany` entity, §20 *Insurance Companies* rows): the
 * organisation's insurance companies in English and Arabic. Every role reads them; Owner, Admin and Accountant
 * maintain them. A name is unique within the organisation; a company is deactivated, never deleted.
 */
describe('insurance companies', () => {
  let ctx: CycleContext;
  let adminToken: string;
  let assistantToken: string;
  let foreignId: string;

  const list = (token: string, query = '') => request(app).get(`/api/v1/insurance-companies${query}`).set(bearer(token));
  const create = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/insurance-companies').set(bearer(token)).send(body);
  const update = (token: string, id: string, body: Record<string, unknown>) =>
    request(app).put(`/api/v1/insurance-companies/${id}`).set(bearer(token)).send(body);
  const names = (rows: { name: string }[]) => rows.map((r) => r.name);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    adminToken = (await createUserWithRoles(app, ctx, ['admin'])).token;
    assistantToken = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000078' } });
    foreignId = (await prisma.insuranceCompany.create({ data: { organization_id: other.id, name: 'Tawuniya' } })).id;
  });
  afterAll(disconnectDb);

  it('adds a company with its English and Arabic names (Owner, Admin, Accountant)', async () => {
    const owner = await create(ctx.ownerToken, { name: '  Bupa Arabia ', name_ar: 'بوبا العربية' });
    expect(owner.status).toBe(201);
    expect(owner.body.message).toBe(msg('messages.insurance_company_added'));
    expect(owner.body.data).toEqual({
      id: expect.any(String), name: 'Bupa Arabia', name_ar: 'بوبا العربية', is_active: true, created_at: expect.any(String), updated_at: expect.any(String),
    });
    expect((await create(adminToken, { name: 'MedGulf' })).status).toBe(201);
    const accountant = await create(ctx.accountant.token, { name: 'Allianz', name_ar: 'أليانز', is_active: false });
    expect(accountant.status).toBe(201);
    expect(accountant.body.data).toMatchObject({ name: 'Allianz', is_active: false });
  });

  it('lists the active companies by name for every role; include_inactive adds the deactivated ones', async () => {
    for (const token of [ctx.ownerToken, ctx.doctor.token, assistantToken, ctx.receptionist.token, ctx.accountant.token]) {
      const res = await list(token);
      expect(res.status).toBe(200);
      expect(names(res.body.data)).toEqual(['Bupa Arabia', 'MedGulf']);
    }
    const all = await list(ctx.receptionist.token, '?include_inactive=true');
    expect(names(all.body.data)).toEqual(['Allianz', 'Bupa Arabia', 'MedGulf']);
    // Another organisation's companies never show.
    expect(names(all.body.data)).not.toContain('Tawuniya');
  });

  it('refuses a name the organisation already uses, whatever its case (409); another organisation may use it', async () => {
    const taken = await create(ctx.ownerToken, { name: 'bupa arabia' });
    expect(taken.status).toBe(409);
    expect(taken.body.message).toBe(msg('insurance_company.name_taken'));
    expect((await create(ctx.ownerToken, { name: 'Tawuniya' })).status).toBe(201);

    const medgulf = (await list(ctx.ownerToken)).body.data.find((c: { name: string }) => c.name === 'MedGulf');
    const renamed = await update(ctx.ownerToken, medgulf.id, { name: 'Allianz' });
    expect(renamed.status).toBe(409);
    // Keeping its own name is not a clash.
    expect((await update(ctx.ownerToken, medgulf.id, { name: 'MedGulf', name_ar: 'ميدغلف' })).status).toBe(200);
  });

  it('requires the English name; names are at most 150 characters', async () => {
    expect((await create(ctx.ownerToken, { name_ar: 'بلا اسم' })).status).toBe(400);
    expect((await create(ctx.ownerToken, { name: '   ' })).status).toBe(400);
    expect((await create(ctx.ownerToken, { name: 'x'.repeat(151) })).status).toBe(400);
    expect((await create(ctx.ownerToken, { name: 'Long Arabic', name_ar: 'س'.repeat(151) })).status).toBe(400);
    expect((await create(ctx.ownerToken, { name: 'Flag', is_active: 'maybe' })).status).toBe(400);
  });

  it('edits the names and deactivates or reactivates a company — it is never deleted', async () => {
    const bupa = (await list(ctx.ownerToken)).body.data.find((c: { name: string }) => c.name === 'Bupa Arabia');
    const edited = await update(ctx.accountant.token, bupa.id, { name_ar: 'بوبا', is_active: false });
    expect(edited.status).toBe(200);
    expect(edited.body.message).toBe(msg('messages.insurance_company_updated'));
    expect(edited.body.data).toMatchObject({ id: bupa.id, name: 'Bupa Arabia', name_ar: 'بوبا', is_active: false });
    expect(names((await list(ctx.receptionist.token)).body.data)).not.toContain('Bupa Arabia');

    expect((await update(adminToken, bupa.id, { is_active: true })).body.data.is_active).toBe(true);
    expect((await update(adminToken, bupa.id, { name_ar: null })).body.data.name_ar).toBeNull();

    const removed = await request(app).delete(`/api/v1/insurance-companies/${bupa.id}`).set(bearer(ctx.ownerToken));
    expect(removed.status).toBe(404);
    expect(await prisma.insuranceCompany.count({ where: { id: bupa.id } })).toBe(1);
  });

  it('lets only Owner, Admin and Accountant write (§20); a Doctor may not', async () => {
    const target = (await list(ctx.ownerToken)).body.data[0];
    for (const token of [ctx.doctor.token, assistantToken, ctx.receptionist.token]) {
      expect((await create(token, { name: `Refused ${randomUUID().slice(0, 6)}` })).status).toBe(403);
      expect((await update(token, target.id, { name_ar: 'لا' })).status).toBe(403);
    }
  });

  it('answers 404 for a company of another organisation or an unknown one', async () => {
    expect((await update(ctx.ownerToken, foreignId, { name_ar: 'لا' })).status).toBe(404);
    expect((await update(ctx.ownerToken, randomUUID(), { name_ar: 'لا' })).status).toBe(404);
    expect((await update(ctx.ownerToken, 'not-a-uuid', { name_ar: 'لا' })).status).toBe(400);
  });

  it('audits every add and edit through the registry', async () => {
    const created = await create(ctx.accountant.token, { name: 'Walaa', name_ar: 'ولاء' });
    const id = created.body.data.id as string;
    const createEntry = await waitForAudit({ action: 'create', entity_type: 'insurance_company', entity_id: id });
    expect(createEntry.user_id).toBe(ctx.accountant.id);

    await update(ctx.ownerToken, id, { is_active: false });
    const updateEntry = await waitForAudit({ action: 'update', entity_type: 'insurance_company', entity_id: id });
    expect(updateEntry.changes).toEqual({ is_active: { before: true, after: false } });
  });
});
