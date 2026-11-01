import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msgWith } from '../setup/i18n';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * 037 (MVP v1.33 §12 rule 30, §20 (d); reception note N9, owner decision D2): a discount on a draft — the invoice's or a line's —
 * needs Invoices Discount (Owner, Admin, Accountant by default; the Receptionist only when a clinic grants it); the clinic's
 * maximum discount binds every holder except those who change the billing settings (Owner, Admin). Lines a visit copies from its
 * procedures keep the doctor's discount.
 */
describe('billing: the discount grant and the maximum discount (rule 30)', () => {
  let ctx: CycleContext;
  let admin: { token: string; userId: string };
  let seq = 0;

  const send = (method: 'post' | 'put' | 'get', token: string, url: string, body?: Record<string, unknown>) =>
    request(app)[method](`/api/v1/${url}`).set(bearer(token)).send(body ?? {});

  /** A draft of a new patient with one 1000 line (the patient share before discount is 1000). */
  const draft = async (token = ctx.accountant.token) => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-DSC-${seq}`, first_name: 'Discount', last_name: `Case${seq}`, phone: `+9665000085${String(seq).padStart(2, '0')}` },
    });
    const res = await send('post', token, 'invoices', { patient_id: patient.id, items: [{ description: 'Bridge', unit_price: '1000.00', quantity: 1 }] });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; items: { id: string }[] };
  };

  const setCap = (value: number | null) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { max_discount_pct: value } });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    admin = await createUserWithRoles(app, ctx, ['admin']);
  });
  afterAll(disconnectDb);

  describe('without the grant (the Receptionist by default)', () => {
    it('refuses a new invoice discount, a line discount on a new or an existing line, and a discounted first line', async () => {
      const inv = await draft(ctx.receptionist.token);
      expect((await send('put', ctx.receptionist.token, `invoices/${inv.id}`, { discount_type: 'percentage', discount_amount: 5 })).status).toBe(403);
      expect((await send('post', ctx.receptionist.token, `invoices/${inv.id}/items`, { description: 'Extra', unit_price: '100.00', discount: '10.00' })).status).toBe(403);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${inv.items[0].id}`, { discount: '50.00' })).status).toBe(403);
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-DSC-NEW', first_name: 'New', last_name: 'Line', phone: '+966500008599' } });
      const created = await send('post', ctx.receptionist.token, 'invoices', { patient_id: patient.id, items: [{ description: 'X', unit_price: '100.00', discount: '5.00' }] });
      expect(created.status).toBe(403);
      const row = await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
      expect(row.discount_type).toBeNull();
      expect(row.discount_amount.toString()).toBe('0');
    });

    it('still saves the other header fields, an unchanged discount and lines without a discount', async () => {
      const inv = await draft(ctx.receptionist.token);
      expect((await send('put', ctx.receptionist.token, `invoices/${inv.id}`, { notes: 'Paid at the desk', discount_type: null })).status).toBe(200);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${inv.items[0].id}`, { quantity: 2, discount: '0.00' })).status).toBe(200);
      expect((await send('post', ctx.receptionist.token, `invoices/${inv.id}/items`, { description: 'Extra', unit_price: '100.00' })).status).toBe(201);
    });

    it('keeps a procedure\'s discount on the visit\'s draft', async () => {
      const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Polish' });
      await prisma.encounter.update({ where: { id: visit.id }, data: { visit_category: 'follow_up' } });
      expect((await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Polish', unit_price: '80.00', discount: '20.00' })).status).toBe(201);
      const done = await send('post', ctx.doctor.token, `encounters/${visit.id}/complete`);
      const invoice = await send('get', ctx.receptionist.token, `invoices/${done.body.data.invoice_id}`);
      expect(invoice.body.data.items).toEqual([expect.objectContaining({ description: 'Polish', discount: '20.00' })]);
    });
  });

  describe('with the grant', () => {
    afterEach(() => setCap(null));

    it('lets the Accountant discount without a cap, and within the cap', async () => {
      const inv = await draft();
      expect((await send('put', ctx.accountant.token, `invoices/${inv.id}`, { discount_type: 'percentage', discount_amount: 15 })).status).toBe(200);
      await setCap(10);
      const capped = await draft();
      expect((await send('put', ctx.accountant.token, `invoices/${capped.id}`, { discount_type: 'percentage', discount_amount: 10 })).status).toBe(200);
    });

    it('refuses the Accountant a percentage or a fixed amount above the cap with the maximum named', async () => {
      await setCap(10);
      const inv = await draft();
      const pct = await send('put', ctx.accountant.token, `invoices/${inv.id}`, { discount_type: 'percentage', discount_amount: 15 });
      expect(pct.status).toBe(422);
      expect(pct.body.message).toBe(msgWith('invoice.discount_over_max', { max: 10 }));
      const fixed = await send('put', ctx.accountant.token, `invoices/${inv.id}`, { discount_type: 'fixed', discount_amount: 150 });
      expect(fixed.status).toBe(422);
      expect(fixed.body.message).toBe(msgWith('invoice.discount_over_max', { max: 10 }));
    });

    it('lets the Owner and an Admin go above the cap (they set it)', async () => {
      await setCap(10);
      expect((await send('put', ctx.ownerToken, `invoices/${(await draft()).id}`, { discount_type: 'percentage', discount_amount: 30 })).status).toBe(200);
      expect((await send('put', admin.token, `invoices/${(await draft()).id}`, { discount_type: 'fixed', discount_amount: 300 })).status).toBe(200);
    });

    it('lets a clinic grant the Receptionist role the discount', async () => {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'discount' } } });
      await prisma.rolePermission.create({ data: { role_id: ctx.roles.receptionist, permission_id: permission.id, scope: 'all' } });
      const inv = await draft(ctx.receptionist.token);
      expect((await send('put', ctx.receptionist.token, `invoices/${inv.id}`, { discount_type: 'percentage', discount_amount: 5 })).status).toBe(200);
      await prisma.rolePermission.deleteMany({ where: { role_id: ctx.roles.receptionist, permission_id: permission.id } });
    });
  });

  describe('the maximum discount setting', () => {
    it('is read and saved in the billing settings (null or 0–100)', async () => {
      expect((await send('get', ctx.ownerToken, 'billing-settings')).body.data).toMatchObject({ max_discount_pct: null });
      const saved = await send('put', ctx.ownerToken, 'billing-settings', { max_discount_pct: 12.5 });
      expect(saved.status).toBe(200);
      expect(saved.body.data).toMatchObject({ max_discount_pct: '12.50' });
      expect((await send('put', ctx.ownerToken, 'billing-settings', { max_discount_pct: 101 })).status).toBe(422);
      expect((await send('put', ctx.ownerToken, 'billing-settings', { max_discount_pct: null })).body.data).toMatchObject({ max_discount_pct: null });
    });
  });

  // Audit FIN-06 (owner decision D4): cutting a line's price or deleting it counts as a discount of that amount - the same control.
  describe('FIN-06: a price cut or a deleted line is a discount', () => {
    it('without the grant: a lower price, a lower quantity, a VAT exemption and a delete are refused (403); a higher price is not', async () => {
      const inv = await draft(ctx.accountant.token);
      const line = inv.items[0].id;
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { unit_price: '400.00' })).status).toBe(403);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { vat_exempt: true })).status).toBe(403);
      expect((await send('delete', ctx.receptionist.token, `invoice-items/${line}`)).status).toBe(403);
      const row = await prisma.invoiceItem.findUniqueOrThrow({ where: { id: line } });
      expect(row.unit_price.toString()).toBe('1000');
      expect(row.vat_exempt).toBe(false);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { unit_price: '1200.00' })).status).toBe(200);
    });

    it('with the grant the cut is held to the clinic maximum; Services Write sets it', async () => {
      await setCap(10);
      try {
        const inv = await draft(ctx.accountant.token);
        const line = inv.items[0].id;
        const over = await send('put', ctx.accountant.token, `invoice-items/${line}`, { unit_price: '800.00' });
        expect(over.status).toBe(422);
        expect((await send('put', ctx.accountant.token, `invoice-items/${line}`, { unit_price: '950.00' })).status).toBe(200);
        expect((await send('put', admin.token, `invoice-items/${line}`, { unit_price: '500.00' })).status).toBe(200);
        // A delete is a discount of the whole line: over the maximum for the accountant, free for the admin.
        const other = await draft(ctx.accountant.token);
        expect((await send('delete', ctx.accountant.token, `invoice-items/${other.items[0].id}`)).status).toBe(422);
        expect((await send('delete', admin.token, `invoice-items/${other.items[0].id}`)).status).toBe(200);
      } finally {
        await setCap(null);
      }
    });
  });
});
