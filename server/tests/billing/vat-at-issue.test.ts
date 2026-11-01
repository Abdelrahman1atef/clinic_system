import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { startAudit, waitForAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

interface Invoice {
  id: string;
  status: string;
  invoice_number: string | null;
  total: string;
  tax_amount: string;
  vat_rate: string;
  vat_exempt_reason: string;
  items: { id: string; vat_exempt: boolean; service_id: string | null }[];
}

/**
 * 061 (MVP v1.61 §12 rules 15–17; owner decision 2026-10-31 "VAT option b"): at Issue the tax terms are read again — the clinic's
 * VAT rate, the citizen exemption (patient nationality against the branch country) and each service line's `vat_exempt`. A draft whose
 * terms changed is refused with 409 `invoice.vat_changed` and nothing is issued; Refresh re-reads them on every draft kind and the
 * issue then succeeds with the new VAT. Amounts never change silently.
 */
describe('billing: VAT checked again at issue (061)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const read = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as Invoice;
  const issue = (id: string) => post(ctx.accountant.token, `invoices/${id}/issue`);
  const refresh = (id: string) => post(ctx.accountant.token, `invoices/${id}/refresh`);
  const setOrg = (data: Record<string, unknown>) => prisma.organization.update({ where: { id: ctx.organizationId }, data });

  const patient = async (nationality: string | null = 'EG') => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-VAT-${seq}`, first_name: 'Vat', last_name: `P${seq}`, phone: `+9665000061${String(seq).padStart(2, '0')}`, nationality },
    });
  };
  const draft = async (patient_id: string, items: Record<string, unknown>[] = [{ description: 'Filling', unit_price: 100 }]) => {
    const res = await post(ctx.accountant.token, 'invoices', { patient_id, items });
    expect(res.status).toBe(201);
    return res.body.data as Invoice;
  };
  /** The refusal: 409, the translated message, `details` naming what changed — and the draft untouched, no number taken. */
  const expectRefused = async (id: string) => {
    const res = await issue(id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('invoice.vat_changed'));
    expect(res.body.error).toEqual(expect.objectContaining({ code: 'vat_changed', before: expect.any(Object), after: expect.any(Object) }));
    const after = await read(id);
    expect(after.status).toBe('draft');
    expect(after.invoice_number).toBeNull();
    return res.body.error as { before: Record<string, unknown>; after: Record<string, unknown> };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    await startAudit();
  });
  afterAll(disconnectDb);

  it('unchanged terms: the draft is issued as before', async () => {
    const inv = await draft((await patient()).id);
    const res = await issue(inv.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'issued', tax_amount: '15.00', total: '115.00' });
  });

  it('the patient became a citizen between draft and issue: refused; refresh removes the VAT; then issued', async () => {
    const p = await patient('EG');
    const inv = await draft(p.id);
    expect(inv).toMatchObject({ vat_exempt_reason: 'none', tax_amount: '15.00' });
    await prisma.patient.update({ where: { id: p.id }, data: { nationality: 'SA' } });

    const details = await expectRefused(inv.id);
    expect(details.before).toMatchObject({ vat_exempt_reason: 'none' });
    expect(details.after).toMatchObject({ vat_exempt_reason: 'citizen' });
    expect(await read(inv.id)).toMatchObject({ tax_amount: '15.00', total: '115.00' }); // nothing changed silently

    expect((await refresh(inv.id)).body.data).toMatchObject({ vat_exempt_reason: 'citizen', tax_amount: '0.00', total: '100.00' });
    const res = await issue(inv.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'issued', tax_amount: '0.00', total: '100.00' });
  });

  it('the clinic VAT rate changed: refused; refresh takes the new rate; then issued', async () => {
    const inv = await draft((await patient()).id);
    await setOrg({ vat_rate: '5' });
    try {
      const details = await expectRefused(inv.id);
      expect(Number(details.before.vat_rate)).toBe(15);
      expect(Number(details.after.vat_rate)).toBe(5);
      expect((await refresh(inv.id)).body.data).toMatchObject({ vat_rate: '5.00', tax_amount: '5.00', total: '105.00' });
      expect((await issue(inv.id)).body.data).toMatchObject({ status: 'issued', total: '105.00' });
    } finally {
      await setOrg({ vat_rate: '15' });
    }
  });

  it('a service became VAT-exempt: refused for a manual draft; refresh re-snapshots its line even though lines are not rebuilt', async () => {
    const service = await prisma.service.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, name: 'Scaling', default_price: '100', status: 'active', line_kind: 'procedure', vat_exempt: false },
    });
    const inv = await draft((await patient()).id, [{ service_id: service.id, description: 'Scaling', unit_price: 100 }, { description: 'Hand-added line', unit_price: 40 }]);
    expect(inv).toMatchObject({ tax_amount: '21.00', total: '161.00' });
    await prisma.service.update({ where: { id: service.id }, data: { vat_exempt: true } });

    const details = await expectRefused(inv.id);
    const serviceLine = inv.items.find((i) => i.service_id === service.id);
    expect(details.after).toEqual({ lines: [{ id: serviceLine?.id, vat_exempt: true }] });
    expect(details.before).toEqual({ lines: [{ id: serviceLine?.id, vat_exempt: false }] });

    const refreshed = (await refresh(inv.id)).body.data as Invoice;
    expect(refreshed.items.find((i) => i.service_id === service.id)?.vat_exempt).toBe(true);
    expect(refreshed.items.find((i) => i.service_id === null)?.vat_exempt).toBe(false); // a line without a service is untouched
    expect(refreshed).toMatchObject({ tax_amount: '6.00', total: '146.00' });
    expect((await issue(inv.id)).status).toBe(200);
  });

  it('a check-in invoice goes through the same check', async () => {
    const p = await patient('EG');
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId: p.id, providerId: ctx.doctor.id, startTime: '08:00' });
    const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    expect(created.status).toBe(201);
    const id = created.body.data.invoice.id as string;
    await prisma.patient.update({ where: { id: p.id }, data: { nationality: 'SA' } });

    const res = await post(ctx.receptionist.token, `invoices/${id}/issue`);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('invoice.vat_changed'));
    expect((await post(ctx.receptionist.token, `invoices/${id}/refresh`)).status).toBe(200);
    expect((await post(ctx.receptionist.token, `invoices/${id}/issue`)).status).toBe(200);
  });

  it('a zero-total draft is checked too', async () => {
    const p = await patient('EG');
    const inv = await draft(p.id, [{ description: 'Free review', unit_price: 0 }]);
    await prisma.patient.update({ where: { id: p.id }, data: { nationality: 'SA' } });
    await expectRefused(inv.id);
  });
  describe('the tax of a service line follows its service (owner decision 2026-10-31)', () => {
    const makeService = (vat_exempt: boolean) =>
      prisma.service.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, name: `Svc ${seq++}`, default_price: '100', status: 'active', line_kind: 'procedure', vat_exempt } });

    it('creating or updating a service line ignores the flag sent; a line without a service keeps its own', async () => {
      const exempt = await makeService(true);
      const taxed = await makeService(false);
      const inv = await draft((await patient()).id, [{ service_id: taxed.id, description: 'Taxed', unit_price: 100, vat_exempt: true }]);
      expect(inv.items[0]).toMatchObject({ service_id: taxed.id, vat_exempt: false });

      const added = await post(ctx.accountant.token, `invoices/${inv.id}/items`, { service_id: exempt.id, description: 'Exempt', unit_price: 50, vat_exempt: false });
      expect(added.status).toBe(201);
      expect(added.body.data).toMatchObject({ vat_exempt: true });

      const flipped = await request(app).put(`/api/v1/invoice-items/${inv.items[0].id}`).set(bearer(ctx.accountant.token)).send({ vat_exempt: true });
      expect(flipped.status).toBe(200);
      expect(flipped.body.data).toMatchObject({ vat_exempt: false });

      const own = await post(ctx.accountant.token, `invoices/${inv.id}/items`, { description: 'Own flag', unit_price: 10, vat_exempt: true });
      expect(own.body.data).toMatchObject({ service_id: null, vat_exempt: true });
    });
  });

  describe('the issued invoice keeps the terms it was checked against (FR-006, FR-007)', () => {
    it('later changes to the nationality, the rate and a service never change it; the issue audit entry carries the checked terms', async () => {
      const service = await prisma.service.create({
        data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, name: 'Freeze', default_price: '100', status: 'active', line_kind: 'procedure', vat_exempt: false },
      });
      const p = await patient('EG');
      const inv = await draft(p.id, [{ service_id: service.id, description: 'Freeze', unit_price: 100 }]);
      expect((await issue(inv.id)).status).toBe(200);
      const issued = await read(inv.id);

      await prisma.patient.update({ where: { id: p.id }, data: { nationality: 'SA' } });
      await prisma.service.update({ where: { id: service.id }, data: { vat_exempt: true } });
      await setOrg({ vat_rate: '5' });
      try {
        const after = await read(inv.id);
        expect(after).toMatchObject({ status: 'issued', invoice_number: issued.invoice_number, vat_rate: '15.00', vat_exempt_reason: 'none', tax_amount: '15.00', total: '115.00' });
        expect(after.items.map((i) => i.vat_exempt)).toEqual(issued.items.map((i) => i.vat_exempt));
      } finally {
        await setOrg({ vat_rate: '15' });
      }

      const entry = await waitForAudit({ entity_type: 'invoice', entity_id: inv.id, action: 'update', description: { contains: inv.id } });
      expect(entry.changes).toMatchObject({ status: { before: 'draft', after: 'issued' }, vat_terms: { after: { vat_rate: '15.00', vat_exempt_reason: 'none', exempt_lines: [] } } });
      expect(await prisma.auditLog.count({ where: { entity_type: 'invoice', entity_id: inv.id, changes: { path: ['status', 'after'], equals: 'issued' } } })).toBe(1);
    });

    it('a credit note takes the VAT of the invoice, not of today; cancelling a draft is not affected', async () => {
      const p = await patient('EG');
      const inv = await draft(p.id);
      expect((await issue(inv.id)).status).toBe(200);
      await prisma.patient.update({ where: { id: p.id }, data: { nationality: 'SA' } });

      const credited = await post(ctx.accountant.token, `invoices/${inv.id}/credit-notes`, { reason: 'Part not done', patient_amount: '57.50' });
      expect(credited.status).toBe(201);
      const note = await prisma.creditNote.findFirstOrThrow({ where: { invoice_id: inv.id }, orderBy: { created_at: 'desc' } });
      expect(note.patient_tax.toString()).toBe('7.5'); // 15 % of the credited net 50, never recomputed at 0 %

      const stale = await draft((await patient('EG')).id);
      await setOrg({ vat_rate: '5' });
      try {
        expect((await post(ctx.accountant.token, `invoices/${stale.id}/cancel`, { reason: 'Not needed' })).status).toBe(200);
      } finally {
        await setOrg({ vat_rate: '15' });
      }
    });
  });
});
