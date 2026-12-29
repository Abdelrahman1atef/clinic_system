import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 022 US1 (MVP v1.17 §12 rule 12, §20 *Services*): the price list, its categories, the billing settings and the
 * providers' own fees. Every role reads; Owner and Admin write (Services Write).
 */
describe('billing: price list, categories, settings, fees', () => {
  let ctx: CycleContext;
  let otherOrgServiceId: string;

  const services = (token: string, query = '') => request(app).get(`/api/v1/services${query}`).set(bearer(token));
  const createService = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/services').set(bearer(token)).send(body);
  const updateService = (token: string, id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/services/${id}`).set(bearer(token)).send(body);
  const codes = (rows: { code: string | null }[]) => rows.map((r) => r.code);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000078' } });
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH' } });
    otherOrgServiceId = (await prisma.service.create({ data: { branch_id: branch.id, organization_id: other.id, name: 'Foreign', code: 'X-1' } })).id;
  });
  afterAll(disconnectDb);

  describe('services', () => {
    let categoryId: string;
    let crownId: string;

    it('creates a service in a category with a code, Arabic name, VAT flag and price', async () => {
      categoryId = (await request(app).post('/api/v1/service-categories').set(bearer(ctx.ownerToken)).send({ name: 'Prosthetics', name_ar: 'التركيبات' })).body.data.id;
      const res = await createService(ctx.ownerToken, {
        code: 'CRN-01', name: 'Zirconia crown', name_ar: 'تاج زركون', default_price: '1500.5', duration: 60, line_kind: 'procedure', vat_exempt: false, category_id: categoryId,
      });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('messages.service_saved'));
      expect(res.body.data).toMatchObject({
        code: 'CRN-01', name: 'Zirconia crown', name_ar: 'تاج زركون', default_price: '1500.50', status: 'active', line_kind: 'procedure', vat_exempt: false,
        category: { id: categoryId, name: 'Prosthetics', name_ar: 'التركيبات' },
      });
      crownId = res.body.data.id;
    });

    it('keeps the code unique per organisation (409 on code), whatever its case; another organisation may reuse it', async () => {
      const clash = await createService(ctx.ownerToken, { code: 'crn-01', name: 'Another crown', default_price: 10 });
      expect(clash.status).toBe(409);
      expect(clash.body.message).toBe(msg('service.code_taken'));
      // Reusing the own code on an edit is fine.
      expect((await updateService(ctx.ownerToken, crownId, { code: 'CRN-01', default_price: 1600 })).status).toBe(200);
      // A second service cannot take it by edit either.
      const second = await createService(ctx.ownerToken, { code: 'CRN-02', name: 'Second crown', default_price: 1 });
      expect((await updateService(ctx.ownerToken, second.body.data.id, { code: 'CRN-01' })).status).toBe(409);
      const foreign = await prisma.service.findUnique({ where: { id: otherOrgServiceId } });
      expect(foreign?.code).toBe('X-1');
      expect((await createService(ctx.ownerToken, { code: 'X-1', name: 'Own X', default_price: 5 })).status).toBe(201);
    });

    it('validates price (non-negative, 2 decimals), status, line kind and the category', async () => {
      expect((await createService(ctx.ownerToken, { name: 'Bad', default_price: -1 })).status).toBe(422);
      expect((await createService(ctx.ownerToken, { name: 'Bad', default_price: '10.123' })).status).toBe(422);
      expect((await createService(ctx.ownerToken, { name: 'Bad', line_kind: 'consultation' })).status).toBe(422);
      expect((await createService(ctx.ownerToken, { name: 'Bad', status: 'gone' })).status).toBe(422);
      expect((await createService(ctx.ownerToken, { default_price: 5 })).status).toBe(422);
      const missingCategory = await createService(ctx.ownerToken, { name: 'Bad', category_id: otherOrgServiceId });
      expect(missingCategory.status).toBe(422);
    });

    it('deactivates by DELETE and hides inactive services unless include_inactive; filters by category and text', async () => {
      const del = await request(app).delete(`/api/v1/services/${crownId}`).set(bearer(ctx.ownerToken));
      expect(del.status).toBe(200);
      expect(del.body.data.status).toBe('inactive');
      expect(await prisma.service.count({ where: { id: crownId } })).toBe(1);

      expect(codes((await services(ctx.receptionist.token)).body.data.items)).not.toContain('CRN-01');
      expect(codes((await services(ctx.receptionist.token, '?include_inactive=true')).body.data.items)).toContain('CRN-01');
      expect((await updateService(ctx.ownerToken, crownId, { status: 'active' })).body.data.status).toBe('active');

      const byCategory = await services(ctx.ownerToken, `?category_id=${categoryId}`);
      expect(codes(byCategory.body.data.items)).toEqual(['CRN-01']);
      expect(codes((await services(ctx.ownerToken, '?q=crn-0')).body.data.items).sort()).toEqual(['CRN-01', 'CRN-02']);
      expect(codes((await services(ctx.ownerToken, `?q=${encodeURIComponent('زركون')}`)).body.data.items)).toEqual(['CRN-01']);
    });

    it('lets every role read and only Owner and Admin write (Services Write)', async () => {
      for (const token of [ctx.doctor.token, ctx.receptionist.token, ctx.accountant.token]) {
        expect((await services(token)).status).toBe(200);
        expect((await createService(token, { name: 'No', default_price: 1 })).status).toBe(403);
        expect((await updateService(token, crownId, { default_price: 1 })).status).toBe(403);
        expect((await request(app).delete(`/api/v1/services/${crownId}`).set(bearer(token))).status).toBe(403);
      }
    });

    it('never touches another organisation\'s service (404)', async () => {
      expect((await updateService(ctx.ownerToken, otherOrgServiceId, { default_price: 1 })).status).toBe(404);
      expect((await request(app).delete(`/api/v1/services/${otherOrgServiceId}`).set(bearer(ctx.ownerToken))).status).toBe(404);
    });

    it('records create, update and deactivate in the audit log', async () => {
      await waitForAudit({ action: 'create', entity_type: 'service', entity_id: crownId });
      const updated = await waitForAudit({ action: 'update', entity_type: 'service', entity_id: crownId });
      expect(updated.changes).toBeTruthy();
      await waitForAudit({ action: 'delete', entity_type: 'service', entity_id: crownId });
    });
  });

  describe('service categories', () => {
    it('lists, adds and edits categories with a name unique per organisation (409 on name)', async () => {
      const added = await request(app).post('/api/v1/service-categories').set(bearer(ctx.ownerToken)).send({ name: 'Surgery', sort_order: 2 });
      expect(added.status).toBe(201);
      const clash = await request(app).post('/api/v1/service-categories').set(bearer(ctx.ownerToken)).send({ name: 'surgery' });
      expect(clash.status).toBe(409);
      expect(clash.body.message).toBe(msg('service.category_name_taken'));
      const edited = await request(app).put(`/api/v1/service-categories/${added.body.data.id}`).set(bearer(ctx.ownerToken)).send({ name_ar: 'الجراحة', sort_order: 0 });
      expect(edited.body.data).toMatchObject({ name: 'Surgery', name_ar: 'الجراحة', sort_order: 0 });
      const list = await request(app).get('/api/v1/service-categories').set(bearer(ctx.receptionist.token));
      expect(list.status).toBe(200);
      expect(list.body.data.map((c: { name: string }) => c.name)).toEqual(['Prosthetics', 'Surgery']);
      expect((await request(app).put('/api/v1/service-categories/00000000-0000-4000-8000-000000000000').set(bearer(ctx.ownerToken)).send({ name: 'X' })).status).toBe(404);
      await waitForAudit({ action: 'create', entity_type: 'service_category', entity_id: added.body.data.id });
    });

    it('refuses a write from a receptionist', async () => {
      expect((await request(app).post('/api/v1/service-categories').set(bearer(ctx.receptionist.token)).send({ name: 'No' })).status).toBe(403);
    });
  });

  describe('billing settings', () => {
    const get = (token: string) => request(app).get('/api/v1/billing-settings').set(bearer(token));
    const put = (token: string, body: Record<string, unknown>) => request(app).put('/api/v1/billing-settings').set(bearer(token)).send(body);

    it('reads the defaults with currency, tax id, branch country and the providers', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { tax_id: '300123456700003' } });
      const res = await get(ctx.ownerToken);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        vat_rate: '15.00', vat_exempt_citizens: true, default_new_consultation_fee: '0.00', default_follow_up_fee: '0.00', payment_terms_days: 0,
        currency: 'SAR', tax_id: '300123456700003', country: 'SA',
      });
      expect(res.body.data.providers.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id]));
    });

    it('hides the providers and their fees from a caller without Billing Settings Write', async () => {
      const res = await get(ctx.receptionist.token);
      expect(res.status).toBe(200);
      expect(res.body.data.vat_rate).toBe('15.00');
      expect(res.body.data).not.toHaveProperty('providers');
    });

    it('updates the named settings and audits the change', async () => {
      // The follow-up fee is whole (owner decision 2026-12-29): the consultation fee beside it keeps its currency's decimals.
      const res = await put(ctx.ownerToken, { vat_rate: '5', vat_exempt_citizens: false, default_new_consultation_fee: 150, default_follow_up_fee: 80, payment_terms_days: 30 });
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(msg('messages.billing_settings_saved'));
      expect(res.body.data).toMatchObject({ vat_rate: '5.00', vat_exempt_citizens: false, default_new_consultation_fee: '150.00', default_follow_up_fee: '80.00', payment_terms_days: 30 });
      const row = await waitForAudit({ action: 'update', entity_type: 'billing_settings', entity_id: ctx.organizationId });
      expect(row.changes).toMatchObject({ vat_rate: { before: '15.00', after: '5.00' }, payment_terms_days: { before: 0, after: 30 } });
      // A partial update keeps the rest.
      expect((await put(ctx.ownerToken, { payment_terms_days: 7 })).body.data).toMatchObject({ vat_rate: '5.00', payment_terms_days: 7 });
    });

    it('validates ranges', async () => {
      expect((await put(ctx.ownerToken, { vat_rate: 101 })).status).toBe(422);
      expect((await put(ctx.ownerToken, { vat_rate: -1 })).status).toBe(422);
      expect((await put(ctx.ownerToken, { default_follow_up_fee: -5 })).status).toBe(422);
      // Whole numbers only, and the refusal is the field's own: a follow-up priced at 75.50 is not a price this clinic can set, on the ladder or here.
      expect((await put(ctx.ownerToken, { default_follow_up_fee: '75.50' })).status).toBe(422);
      expect((await get(ctx.ownerToken)).body.data.default_follow_up_fee).toBe('80.00');
      expect((await put(ctx.ownerToken, { payment_terms_days: 366 })).status).toBe(422);
      expect((await put(ctx.ownerToken, { payment_terms_days: 1.5 })).status).toBe(422);
    });

    it('refuses writes from other roles', async () => {
      for (const token of [ctx.receptionist.token, ctx.doctor.token, ctx.accountant.token]) expect((await put(token, { vat_rate: 1 })).status).toBe(403);
    });

    it('allows a doctor with Services Write to add services without granting billing administration', async () => {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'services', action: 'write' } });
      const grant = { role_id: ctx.roles.doctor, permission_id: permission.id };
      await prisma.rolePermission.create({ data: { ...grant, scope: 'all' } });
      try {
        expect((await createService(ctx.doctor.token, { name: 'Doctor service', default_price: 10 })).status).toBe(201);
        expect((await get(ctx.doctor.token)).body.data).not.toHaveProperty('providers');
        expect((await put(ctx.doctor.token, { vat_rate: 1 })).status).toBe(403);
        const fees = await request(app).put(`/api/v1/users/${ctx.doctor.id}/fees`).set(bearer(ctx.doctor.token)).send({ follow_up_fee: 50 });
        expect(fees.status).toBe(403);
      } finally {
        await prisma.rolePermission.deleteMany({ where: grant });
      }
    });

    // 039 (MVP v1.35 §12 rule 33, owner decisions 1–2): payment before the waiting room — on by default, the full patient share.
    it('reads and saves the payment before the waiting room (on, full patient share by default), audited', async () => {
      expect((await get(ctx.receptionist.token)).body.data).toMatchObject({ checkin_payment_required: true, checkin_payment_rule: 'full_share' });
      const res = await put(ctx.ownerToken, { checkin_payment_required: false, checkin_payment_rule: 'any_amount' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ checkin_payment_required: false, checkin_payment_rule: 'any_amount' });
      const row = await waitForAudit({ action: 'update', entity_type: 'billing_settings', entity_id: ctx.organizationId, changes: { path: ['checkin_payment_rule', 'after'], equals: 'any_amount' } });
      expect(row.changes).toMatchObject({ checkin_payment_required: { before: true, after: false }, checkin_payment_rule: { before: 'full_share', after: 'any_amount' } });
      // A partial update keeps them; they switch back on.
      expect((await put(ctx.ownerToken, { payment_terms_days: 3 })).body.data).toMatchObject({ checkin_payment_required: false, checkin_payment_rule: 'any_amount' });
      expect((await put(ctx.ownerToken, { checkin_payment_required: true, checkin_payment_rule: 'full_share' })).body.data).toMatchObject({ checkin_payment_required: true, checkin_payment_rule: 'full_share' });
    });

    it('refuses an unknown rule and a switch that is not true or false (422)', async () => {
      expect((await put(ctx.ownerToken, { checkin_payment_rule: 'half' })).status).toBe(422);
      expect((await put(ctx.ownerToken, { checkin_payment_required: 'sometimes' })).status).toBe(422);
      expect((await get(ctx.ownerToken)).body.data).toMatchObject({ checkin_payment_required: true, checkin_payment_rule: 'full_share' });
    });
  });

  describe('provider fees', () => {
    const putFees = (token: string, id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/users/${id}/fees`).set(bearer(token)).send(body);

    it('sets a provider\'s own fees and clears them back to the default with null', async () => {
      const res = await putFees(ctx.ownerToken, ctx.doctor.id, { new_consultation_fee: 300, follow_up_fee: '120.5' });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ id: ctx.doctor.id, new_consultation_fee: '300.00', follow_up_fee: '120.50' });
      const row = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.doctor.id });
      expect(row.changes).toMatchObject({ new_consultation_fee: { after: '300.00' } });
      const shown = (await request(app).get('/api/v1/billing-settings').set(bearer(ctx.ownerToken))).body.data.providers.find((p: { id: string }) => p.id === ctx.doctor.id);
      expect(shown).toMatchObject({ new_consultation_fee: '300.00', follow_up_fee: '120.50' });
      const cleared = await putFees(ctx.ownerToken, ctx.doctor.id, { follow_up_fee: null });
      expect(cleared.body.data).toEqual({ id: ctx.doctor.id, new_consultation_fee: '300.00', follow_up_fee: null });
    });

    it('refuses a non-provider (422) and a negative fee (422)', async () => {
      const res = await putFees(ctx.ownerToken, ctx.receptionist.id, { new_consultation_fee: 10 });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('user.not_provider'));
      expect((await putFees(ctx.ownerToken, ctx.doctor.id, { follow_up_fee: -1 })).status).toBe(422);
    });

    it('refuses other roles', async () => {
      expect((await putFees(ctx.receptionist.token, ctx.doctor.id, { follow_up_fee: 1 })).status).toBe(403);
      expect((await putFees(ctx.doctor.token, ctx.doctor.id, { follow_up_fee: 1 })).status).toBe(403);
    });
  });
});
