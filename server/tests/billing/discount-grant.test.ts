import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msgWith } from '../setup/i18n';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { currentVersion } from '../setup/fresh-put';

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

  // 079: a guarded write names the version it read. An invoice header save does; the line routes under it do not.
  const send = async (method: 'post' | 'put' | 'get' | 'delete', token: string, url: string, body?: Record<string, unknown>) => {
    const payload = method === 'put' && url.startsWith('invoices/') ? { ...body, expected_updated_at: await currentVersion(app, token, `/api/v1/${url}`) } : (body ?? {});
    return request(app)[method](`/api/v1/${url}`).set(bearer(token)).send(payload);
  };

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
      expect(invoice.body.data.items).toEqual([
        expect.objectContaining({ line_kind: 'consultation', unit_price: '0.00', discount: '0.00' }),
        expect.objectContaining({ description: 'Polish', discount: '20.00' }),
      ]);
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

  // Audit FIN-06 (owner decision D4, planner rule 2026-11-01): a price cut or a deleted line is a discount of that amount, measured
  // cumulatively against the line's reference price (here: the service's default price); a free-text line has no reference.
  describe('FIN-06: a price cut or a deleted line is a discount', () => {
    let serviceId: string;
    const serviceDraft = async (qty = 1) => {
      seq += 1;
      const patient = await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-DSC-S${seq}`, first_name: 'Cut', last_name: `Case${seq}`, phone: `+9665000086${String(seq).padStart(2, '0')}` },
      });
      const res = await send('post', ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ service_id: serviceId, quantity: qty }] });
      expect(res.status).toBe(201);
      return res.body.data as { id: string; items: { id: string; unit_price: string }[] };
    };

    beforeAll(async () => {
      serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Reference service', duration: 30, default_price: 1000, dental_kind: 'filling' } })).id;
    });

    it('a free-text line (no service, procedure or plan) is repriced and deleted by the desk freely; taking its VAT off needs the grant', async () => {
      const inv = await draft(ctx.receptionist.token);
      const line = inv.items[0].id;
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { unit_price: '400.00' })).status).toBe(200);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { vat_exempt: true })).status).toBe(403);
      expect((await send('put', ctx.accountant.token, `invoice-items/${line}`, { vat_exempt: true })).status).toBe(200);
      expect((await send('delete', ctx.receptionist.token, `invoice-items/${line}`)).status).toBe(200);
    });

    it('a catalogue line the user added: a lower unit price needs the grant (403, also when added), a mistaken line is deleted and a quantity lowered freely', async () => {
      const inv = await serviceDraft(3);
      const line = inv.items[0].id;
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { unit_price: '400.00' })).status).toBe(403);
      expect((await prisma.invoiceItem.findUniqueOrThrow({ where: { id: line } })).unit_price.toString()).toBe('1000');
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { quantity: 1 })).status).toBe(200);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { unit_price: '1200.00' })).status).toBe(200);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { description: 'Reworded' })).status).toBe(200);
      expect((await send('post', ctx.receptionist.token, `invoices/${inv.id}/items`, { service_id: serviceId, unit_price: '400.00' })).status).toBe(403);
      expect((await send('post', ctx.receptionist.token, `invoices/${inv.id}/items`, { service_id: serviceId })).status).toBe(201);
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-DSC-CM', first_name: 'Create', last_name: 'Manual', phone: '+966500008598' } });
      expect((await send('post', ctx.receptionist.token, 'invoices', { patient_id: patient.id, items: [{ service_id: serviceId, unit_price: '400.00' }] })).status).toBe(403);
      expect((await send('delete', ctx.receptionist.token, `invoice-items/${line}`)).status).toBe(200);
    });

    it('with the grant the cuts add up against the reference: four 5 % steps reach the 20 % maximum, the fifth is refused; Services Write sets it', async () => {
      await setCap(20);
      try {
        const inv = await serviceDraft();
        const line = inv.items[0].id;
        const acct = ctx.accountant.token;
        for (const price of ['950.00', '900.00', '850.00', '800.00']) expect((await send('put', acct, `invoice-items/${line}`, { unit_price: price })).status).toBe(200);
        const over = await send('put', acct, `invoice-items/${line}`, { unit_price: '750.00' });
        expect(over.status).toBe(422);
        expect((await prisma.invoiceItem.findUniqueOrThrow({ where: { id: line } })).unit_price.toString()).toBe('800');
        expect((await send('put', admin.token, `invoice-items/${line}`, { unit_price: '500.00' })).status).toBe(200);
        // A new line added below the default is held to the same maximum.
        expect((await send('post', acct, `invoices/${inv.id}/items`, { service_id: serviceId, unit_price: '700.00' })).status).toBe(422);
        expect((await send('post', acct, `invoices/${inv.id}/items`, { service_id: serviceId, unit_price: '850.00' })).status).toBe(201);
      } finally {
        await setCap(null);
      }
    });

    it('a visit line (from a procedure): a delete counts against the procedure price - 403 for the desk, over the maximum for the accountant, free for the admin', async () => {
      await setCap(10);
      try {
        const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Polish' });
        await prisma.encounter.update({ where: { id: visit.id }, data: { visit_category: 'follow_up' } });
        expect((await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Polish', unit_price: '80.00' })).status).toBe(201);
        const done = await send('post', ctx.doctor.token, `encounters/${visit.id}/complete`);
        const invoice = await send('get', ctx.accountant.token, `invoices/${done.body.data.invoice_id}`);
        const line = (invoice.body.data.items as { id: string; description: string }[]).find((i) => i.description === 'Polish')?.id as string;
        expect((await send('delete', ctx.receptionist.token, `invoice-items/${line}`)).status).toBe(403);
        expect((await send('delete', ctx.accountant.token, `invoice-items/${line}`)).status).toBe(422);
        expect((await send('delete', admin.token, `invoice-items/${line}`)).status).toBe(200);
      } finally {
        await setCap(null);
      }
    });

    it('switching the service of a line keeps no old price below the new default: from another service or from a free-text line (403), at the new default (200)', async () => {
      const dear = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Dear service', duration: 30, default_price: 500, dental_kind: 'filling' } });
      const cheap = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Cheap service', duration: 30, default_price: 100, dental_kind: 'filling' } });
      seq += 1;
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-DSC-W${seq}`, first_name: 'Switch', last_name: `Case${seq}`, phone: `+9665000087${String(seq).padStart(2, '0')}` } });
      const made = await send('post', ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ service_id: cheap.id }, { description: 'Mouthwash', unit_price: '100.00' }] });
      expect(made.status).toBe(201);
      const [fromService, fromFreeText] = (made.body.data.items as { id: string }[]).map((i) => i.id);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${fromService}`, { service_id: dear.id })).status).toBe(403);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${fromFreeText}`, { service_id: dear.id })).status).toBe(403);
      expect((await prisma.invoiceItem.findUniqueOrThrow({ where: { id: fromService } })).service_id).toBe(cheap.id);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${fromService}`, { service_id: dear.id, unit_price: '500.00' })).status).toBe(200);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${fromFreeText}`, { service_id: dear.id, unit_price: '500.00' })).status).toBe(200);
    });

    it('the consultation line cannot be re-kinded into a catalogue line to pass under a cheap service price: refused for the desk (403)', async () => {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 300, follow_up_fee: 0 } });
      const cheap = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Fifty service', duration: 30, default_price: 50, dental_kind: 'filling' } });
      // A patient of its own: an earlier follow-up of the shared one would make this arrival a free follow-up (no consultation line).
      const fresh = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-DSC-RK', first_name: 'Rekind', last_name: 'Case', phone: '+966500008597' } });
      const apt = await createAppointment(ctx, { status: 'checked_in', startTime: '07:15', patientId: fresh.id });
      const made = await send('post', ctx.receptionist.token, `appointments/${apt.id}/invoice`);
      expect([200, 201]).toContain(made.status);
      const invoice = (made.body.data.invoice ?? made.body.data) as { items: { id: string; line_kind: string }[] };
      const consultation = invoice.items.find((i) => i.line_kind === 'consultation');
      expect(consultation).toBeDefined();
      const res = await send('put', ctx.receptionist.token, `invoice-items/${(consultation as { id: string }).id}`, { line_kind: 'procedure', service_id: cheap.id, unit_price: '50.00' });
      expect(res.status).toBe(403);
      const row = await prisma.invoiceItem.findUniqueOrThrow({ where: { id: (consultation as { id: string }).id } });
      expect(row.line_kind).toBe('consultation');
      expect(row.unit_price.toString()).toBe('300');
    });

    it('061: the VAT flag of a service line follows its service - the request cannot flip it', async () => {
      const inv = await serviceDraft();
      const line = inv.items[0].id;
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { vat_exempt: true })).status).toBe(200);
      expect((await prisma.invoiceItem.findUniqueOrThrow({ where: { id: line } })).vat_exempt).toBe(false);
    });

    it('switching a line to a VAT-exempt service is not a discount: the service sets the flag and the desk may do it (061)', async () => {
      const exempt = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Exempt service', duration: 30, default_price: 1000, dental_kind: 'filling', vat_exempt: true } });
      const inv = await serviceDraft();
      const line = inv.items[0].id;
      expect((await send('put', ctx.receptionist.token, `invoice-items/${line}`, { service_id: exempt.id })).status).toBe(200);
      expect((await prisma.invoiceItem.findUniqueOrThrow({ where: { id: line } })).vat_exempt).toBe(true);
    });
  });
});
