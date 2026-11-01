import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { startAudit } from '../setup/audit';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 061 T001c (MVP v1.61 §12 rule 42 with 057's rule 41): a fixed-price plan's phase invoice is checked at issue too. The patient becomes an
 * exempt citizen between two phase invoices: the draft made while taxed is refused (409 `invoice.vat_changed`), Refresh re-reads the
 * header terms (a `plan_agreement` line has no service, so only the header moves, the line is never repriced), it issues at 0 %, the plan's
 * remaining net is unchanged by the VAT change, and a credit note frees only the net.
 */
describe('billing: VAT at issue on a fixed-price plan (061 T001c)', () => {
  let ctx: CycleContext;
  let serviceId: string;

  const send = (method: 'post' | 'get', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };
  const figures = async (planId: string) => (await send('get', ctx.receptionist.token, `treatment-plans/${planId}/invoices`)).body.data.agreement;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 60, default_price: 350, dental_kind: 'crown' } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 15, vat_exempt_citizens: true } });
  });
  afterAll(disconnectDb);

  it('taxed draft, patient becomes an exempt citizen: refused, refreshed to 0 %, issued; remaining net unchanged; a credit note frees only the net', async () => {
    const country = (await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId } })).country ?? 'SA';
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-VATPLAN-1', first_name: 'Plan', last_name: 'Vat', phone: '+966500006199', nationality: 'EG' },
    });
    const made = await send('post', ctx.doctor.token, 'treatment-plans', { patient_id: patient.id, title: 'Crowns' });
    const planId = made.body.data.id as string;
    const one = await send('post', ctx.doctor.token, `treatment-plans/${planId}/phases`, { name: 'Prepare' });
    const two = await send('post', ctx.doctor.token, `treatment-plans/${planId}/phases`, { name: 'Fit' });
    for (const phase of [one, two]) await send('post', ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
    await send('post', ctx.doctor.token, `treatment-plans/${planId}/present`);
    const accepted = await send('post', ctx.doctor.token, `treatment-plans/${planId}/accept`, {
      acknowledgment_method: 'verbal',
      pricing_mode: 'fixed_plan',
      billing_schedule: 'by_phase',
      agreed_total: '1000',
      phase_amounts: [{ phase_id: one.body.data.id, amount: '400' }, { phase_id: two.body.data.id, amount: '600' }],
    });
    expect(accepted.status).toBe(200);

    const bill = await send('post', ctx.receptionist.token, `treatment-plans/${planId}/invoices`, { scope: 'phase', phase_id: one.body.data.id });
    expect(bill.status).toBe(201);
    const id = bill.body.data.id as string;
    expect(bill.body.data).toMatchObject({ tax_amount: '60.00', total: '460.00' });
    const before = await figures(planId);

    // The patient becomes an exempt citizen (nationality = the branch country) before the invoice is issued.
    await prisma.patient.update({ where: { id: patient.id }, data: { nationality: country } });
    const refused = await send('post', ctx.accountant.token, `invoices/${id}/issue`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msg('invoice.vat_changed'));
    expect(refused.body.error).toEqual(expect.objectContaining({ code: 'vat_changed' }));
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id } })).status).toBe('draft');

    const refreshed = await send('post', ctx.accountant.token, `invoices/${id}/refresh`);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data).toMatchObject({ vat_exempt_reason: 'citizen', tax_amount: '0.00', total: '400.00' });
    expect(refreshed.body.data.items).toHaveLength(1);
    expect(refreshed.body.data.items[0]).toMatchObject({ line_kind: 'plan_agreement', unit_price: '400.00' }); // never repriced

    const issued = await send('post', ctx.accountant.token, `invoices/${id}/issue`);
    expect(issued.status).toBe(200);
    expect(issued.body.data).toMatchObject({ status: 'issued', tax_amount: '0.00', total: '400.00' });

    const after = await figures(planId);
    expect(after).toMatchObject({ agreed_total: '1000.00', billed_net: before.billed_net, remaining_to_bill: before.remaining_to_bill });
    expect(after.remaining_to_bill).toBe('600.00');
    expect(after.vat_billed).toBe('0.00');

    // A credit note of 100 on an invoice with no VAT frees exactly 100 net.
    const credit = await send('post', ctx.accountant.token, `invoices/${id}/credit-notes`, { patient_amount: 100, reason: 'Part not done' });
    expect(credit.status).toBe(201);
    expect(await figures(planId)).toMatchObject({ billed_net: '300.00', remaining_to_bill: '700.00', vat_billed: '0.00' });
  });
});
