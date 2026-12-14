import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Line { description: string; unit_price: string; quantity: number; total: string; planned_procedure_id: string | null; procedure_id: string | null }
interface PlanInvoice { id: string; status: string; treatment_plan_id: string | null; encounter_id: string | null; subtotal: string; total: string; items: Line[]; skipped?: { planned_procedure_id: string; reason: string }[] }
interface PlanFigures { invoices: { id: string; status: string }[]; billed: string; paid: string; remaining: string; currency: string }

/**
 * 022 US6 (MVP v1.17 §12 rule 13, §21 Billing 6): invoicing a treatment plan — scope plan / phase / items at the accepted
 * prices, the plan status gate, items already invoiced skipped, the visit invoice and the plan invoice never billing the same
 * work twice, the plan page's billed / paid / remaining, several invoices per plan, and a plan amended after part of it was invoiced.
 */
describe('billing: plan invoices', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let serviceId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const owner = () => ctx.ownerToken;

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-PLI-${seq}`, first_name: 'Plan', last_name: `Patient${seq}`, phone: `+9665000072${String(seq).padStart(2, '0')}` } });
  };

  interface Built { planId: string; patientId: string; phases: { id: string; items: { id: string }[] }[] }

  /** A plan of the given item prices per phase, presented and accepted (or left as a draft). */
  const buildPlan = async (prices: number[][], accept = true, patientId?: string): Promise<Built> => {
    const patient = patientId ?? (await newPatient()).id;
    const plan = await post(owner(), 'treatment-plans', { patient_id: patient, title: 'Plan to invoice' });
    expect(plan.status).toBe(201);
    const phases: Built['phases'] = [];
    for (const [index, list] of prices.entries()) {
      const phase = await post(owner(), `treatment-plans/${plan.body.data.id}/phases`, { name: `Phase ${index + 1}` });
      const items: { id: string }[] = [];
      for (const [n, price] of list.entries()) {
        const item = await post(owner(), `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId, name: `Item ${index + 1}.${n + 1}`, estimated_price: price });
        expect(item.status).toBe(201);
        items.push({ id: item.body.data.id });
      }
      phases.push({ id: phase.body.data.id, items });
    }
    if (accept) {
      await post(owner(), `treatment-plans/${plan.body.data.id}/present`);
      const accepted = await post(owner(), `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' });
      expect(accepted.status).toBe(200);
    }
    return { planId: plan.body.data.id, patientId: patient, phases };
  };

  const invoicePlan = (token: string, planId: string, body: Record<string, unknown>) => post(token, `treatment-plans/${planId}/invoices`, body);
  const figures = async (token: string, planId: string) => (await get(token, `treatment-plans/${planId}/invoices`)).body.data as PlanFigures;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Plan service', duration: 30, default_price: 100 } })).id;
  });
  afterAll(disconnectDb);

  describe('scopes', () => {
    it('plan scope invoices every open item at its accepted price: a draft with the plan and the item links, VAT on top', async () => {
      const plan = await buildPlan([[100, 200], [300]]);
      const res = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      expect(res.status).toBe(201);
      const invoice = res.body.data as PlanInvoice;
      expect(invoice).toMatchObject({ status: 'draft', treatment_plan_id: plan.planId, encounter_id: null, subtotal: '600.00', total: '690.00' });
      expect(invoice.items.map((i) => [i.description, i.unit_price, i.quantity])).toEqual([['Item 1.1', '100.00', 1], ['Item 1.2', '200.00', 1], ['Item 2.1', '300.00', 1]]);
      expect(invoice.items.map((i) => i.planned_procedure_id)).toEqual(plan.phases.flatMap((p) => p.items.map((i) => i.id)));
      expect(invoice.skipped).toEqual([]);
    });

    it('uses the item final price (estimate less its discount) and leaves cancelled items out', async () => {
      const plan = await buildPlan([[100, 200]], false);
      await request(app).put(`/api/v1/planned-procedures/${plan.phases[0].items[0].id}`).set(bearer(owner())).send({ discount: 20 });
      await request(app).put(`/api/v1/planned-procedures/${plan.phases[0].items[1].id}`).set(bearer(owner())).send({ notes: 'second' });
      await post(owner(), `treatment-plans/${plan.planId}/present`);
      await post(owner(), `treatment-plans/${plan.planId}/accept`, { acknowledgment_method: 'verbal' });
      await prisma.plannedProcedure.update({ where: { id: plan.phases[0].items[1].id }, data: { status: 'cancelled' } });
      const res = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      expect(res.status).toBe(201);
      expect(res.body.data.items.map((i: Line) => [i.description, i.unit_price])).toEqual([['Item 1.1', '80.00']]);
    });

    it('phase scope invoices that phase only, and a phase of another plan is refused', async () => {
      const plan = await buildPlan([[100], [250, 50]]);
      const res = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'phase', phase_id: plan.phases[1].id });
      expect(res.status).toBe(201);
      expect(res.body.data.subtotal).toBe('300.00');
      expect(res.body.data.items).toHaveLength(2);

      const other = await buildPlan([[10]]);
      expect((await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'phase', phase_id: other.phases[0].id })).status).toBe(422);
      expect((await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'phase' })).status).toBe(422);
    });

    it('items scope invoices the chosen items only; an item of another plan is refused', async () => {
      const plan = await buildPlan([[100, 200, 300]]);
      const chosen = [plan.phases[0].items[0].id, plan.phases[0].items[2].id];
      const res = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'items', planned_procedure_ids: chosen });
      expect(res.status).toBe(201);
      expect(res.body.data.subtotal).toBe('400.00');

      const other = await buildPlan([[10]]);
      expect((await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'items', planned_procedure_ids: [other.phases[0].items[0].id] })).status).toBe(422);
      expect((await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'items', planned_procedure_ids: [] })).status).toBe(422);
      expect((await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'bogus' })).status).toBe(422);
    });
  });

  describe('status gate and permissions', () => {
    it('a draft, a presented or a cancelled plan cannot be invoiced (409); an unknown plan is 404', async () => {
      const draft = await buildPlan([[100]], false);
      const gate = await invoicePlan(ctx.accountant.token, draft.planId, { scope: 'plan' });
      expect(gate.status).toBe(409);
      expect(gate.body.message).toBe(msg('invoice.plan_not_billable'));

      await post(owner(), `treatment-plans/${draft.planId}/present`);
      expect((await invoicePlan(ctx.accountant.token, draft.planId, { scope: 'plan' })).status).toBe(409);

      const cancelled = await buildPlan([[100]]);
      await post(owner(), `treatment-plans/${cancelled.planId}/cancel`, { reason: 'Changed mind' });
      expect((await invoicePlan(ctx.accountant.token, cancelled.planId, { scope: 'plan' })).status).toBe(409);

      expect((await invoicePlan(ctx.accountant.token, '6f1d2c3b-0000-4000-8000-000000000000', { scope: 'plan' })).status).toBe(404);
    });

    it('an inactive patient gets no new plan invoice (409 errors.patient_inactive)', async () => {
      const plan = await buildPlan([[100]]);
      await prisma.patient.update({ where: { id: plan.patientId }, data: { status: 'inactive' } });
      const res = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('errors.patient_inactive'));
    });

    it('a doctor may invoice their own plan; an assistant lacks Invoices Create and Invoices Read', async () => {
      const plan = await buildPlan([[100]]);
      await prisma.treatmentPlan.update({ where: { id: plan.planId }, data: { provider_id: ctx.doctor.id } });
      expect((await invoicePlan(ctx.doctor.token, plan.planId, { scope: 'plan' })).status).toBe(201);

      const another = await buildPlan([[100]]);
      expect((await invoicePlan(assistant.token, another.planId, { scope: 'plan' })).status).toBe(403);
      expect((await get(assistant.token, `treatment-plans/${another.planId}/invoices`)).status).toBe(403);
    });

    it('records the invoice creation in the audit trail', async () => {
      const plan = await buildPlan([[100]]);
      const res = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      const row = await waitForAudit({ entity_type: 'invoice', entity_id: res.body.data.id, action: 'create' });
      expect(row.user_id).toBe(ctx.accountant.id);
    });
  });

  describe('items already invoiced', () => {
    it('are skipped and listed; when nothing is left the answer is 409', async () => {
      const plan = await buildPlan([[100, 200]]);
      const first = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'items', planned_procedure_ids: [plan.phases[0].items[0].id] });
      expect(first.status).toBe(201);

      const second = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      expect(second.status).toBe(201);
      expect(second.body.data.items.map((i: Line) => i.unit_price)).toEqual(['200.00']);
      expect(second.body.data.skipped).toEqual([expect.objectContaining({ planned_procedure_id: plan.phases[0].items[0].id, reason: 'already_invoiced' })]);

      const third = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      expect(third.status).toBe(409);
      expect(third.body.message).toBe(msg('invoice.nothing_to_invoice'));
    });

    it('a cancelled invoice frees its items again', async () => {
      const plan = await buildPlan([[100]]);
      const first = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      expect((await post(ctx.accountant.token, `invoices/${first.body.data.id}/cancel`, { reason: 'Mistake' })).status).toBe(200);
      expect((await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' })).status).toBe(201);
    });

    it('the visit invoice leaves out a procedure whose planned item is already on a plan invoice', async () => {
      const plan = await buildPlan([[150]]);
      const itemId = plan.phases[0].items[0].id;
      expect((await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' })).status).toBe(201);

      const visit = await startVisit(app, owner(), { patient_id: plan.patientId, chief_complaint: 'Pain' });
      const procedure = await post(owner(), `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '150.00', planned_procedure_id: itemId });
      expect(procedure.status).toBe(201);
      expect((await request(app).put(`/api/v1/encounters/${visit.id}/classification`).set(bearer(owner())).send({ as: 'consultation' })).status).toBe(200);
      const done = await post(owner(), `encounters/${visit.id}/complete`);
      const invoiceId = done.body.data.invoice_id as string | undefined;
      if (invoiceId) {
        const invoice = (await get(ctx.accountant.token, `invoices/${invoiceId}`)).body.data as PlanInvoice;
        expect(invoice.items.some((i) => i.procedure_id === procedure.body.data.id)).toBe(false);
      }
    });

    it('the plan invoice leaves out an item whose visit procedure is already on a visit invoice', async () => {
      const plan = await buildPlan([[150, 90]]);
      const itemId = plan.phases[0].items[0].id;
      const visit = await startVisit(app, owner(), { patient_id: plan.patientId, chief_complaint: 'Pain' });
      const procedure = await post(owner(), `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '150.00', planned_procedure_id: itemId });
      expect(procedure.status).toBe(201);
      expect((await request(app).put(`/api/v1/encounters/${visit.id}/classification`).set(bearer(owner())).send({ as: 'consultation' })).status).toBe(200);
      const done = await post(owner(), `encounters/${visit.id}/complete`);
      expect(done.body.data.invoice_id).toEqual(expect.any(String));

      const res = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      expect(res.status).toBe(201);
      expect(res.body.data.items.map((i: Line) => i.unit_price)).toEqual(['90.00']);
      expect(res.body.data.skipped).toEqual([expect.objectContaining({ planned_procedure_id: itemId, reason: 'already_invoiced' })]);
    });
  });

  describe('GET /treatment-plans/:id/invoices', () => {
    it('lists the plan invoices with billed, paid and remaining; several invoices per plan add up', async () => {
      const plan = await buildPlan([[100], [200]]);
      expect(await figures(ctx.accountant.token, plan.planId)).toMatchObject({ invoices: [], billed: '0.00', paid: '0.00', remaining: '0.00', currency: expect.any(String) });

      const a = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'phase', phase_id: plan.phases[0].id });
      const b = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'phase', phase_id: plan.phases[1].id });
      // Drafts are not billed yet.
      expect(await figures(ctx.accountant.token, plan.planId)).toMatchObject({ billed: '0.00', remaining: '0.00' });
      expect((await figures(ctx.accountant.token, plan.planId)).invoices).toHaveLength(2);

      await post(ctx.accountant.token, `invoices/${a.body.data.id}/issue`);
      await post(ctx.accountant.token, `invoices/${b.body.data.id}/issue`);
      await post(ctx.accountant.token, `invoices/${a.body.data.id}/payments`, { amount: '50.00', payment_method: 'cash' });
      expect(await figures(ctx.accountant.token, plan.planId)).toMatchObject({ billed: '345.00', paid: '50.00', remaining: '295.00' });
    });

    it('a cancelled invoice is not billed; the doctor reads the figures without the invoice list', async () => {
      const plan = await buildPlan([[100]]);
      const a = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      await post(ctx.accountant.token, `invoices/${a.body.data.id}/issue`);
      await prisma.invoice.update({ where: { id: a.body.data.id }, data: { status: 'cancelled', cancelled_at: new Date(), cancellation_reason: 'Wrong plan' } }); // FIN-14: set directly
      expect(await figures(ctx.accountant.token, plan.planId)).toMatchObject({ billed: '0.00', remaining: '0.00' });

      const doctor = await get(ctx.doctor.token, `treatment-plans/${plan.planId}/invoices`);
      expect(doctor.status).toBe(200);
      expect(doctor.body.data).toMatchObject({ invoices: [], billed: '0.00' });
    });
  });

  describe('the doctor named on a plan invoice (reception notes N8, §15 attribution)', () => {
    it("a plan invoice names its plan's provider in the list and on the invoice; a hand-made invoice names nobody", async () => {
      const plan = await buildPlan([[100]]);
      await prisma.treatmentPlan.update({ where: { id: plan.planId }, data: { provider_id: ctx.doctor.id } });
      const invoice = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'plan' });
      expect(invoice.status).toBe(201);
      const manual = await post(ctx.receptionist.token, 'invoices', { patient_id: plan.patientId });
      expect(manual.status).toBe(201);

      const list = await get(ctx.receptionist.token, `invoices?patient_id=${plan.patientId}`);
      expect(list.status).toBe(200);
      const rows = list.body.data.items as { id: string; provider: { id: string } | null }[];
      expect(rows.find((r) => r.id === invoice.body.data.id)?.provider).toMatchObject({ id: ctx.doctor.id, name: 'doctor User' });
      expect(rows.find((r) => r.id === manual.body.data.id)?.provider).toBeNull();

      const detail = await get(ctx.receptionist.token, `invoices/${invoice.body.data.id}`);
      expect(detail.body.data.provider).toMatchObject({ id: ctx.doctor.id });
      expect(manual.body.data.provider).toBeNull();
    });
  });

  describe('a plan amended after part of it was invoiced', () => {
    it('keeps the invoiced items on their invoices; the amendment is invoiceable for what was not billed', async () => {
      const plan = await buildPlan([[100, 200]]);
      const first = await invoicePlan(ctx.accountant.token, plan.planId, { scope: 'items', planned_procedure_ids: [plan.phases[0].items[0].id] });
      expect(first.status).toBe(201);

      const amended = await post(owner(), `treatment-plans/${plan.planId}/amend`);
      expect(amended.status).toBe(201);
      await post(owner(), `treatment-plans/${amended.body.data.id}/present`);
      expect((await post(owner(), `treatment-plans/${amended.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
      const newPhase = amended.body.data.phases[0].id as string;
      const extra = await post(owner(), `treatment-phases/${newPhase}/procedures`, { service_id: serviceId, name: 'Added later', estimated_price: 40 });
      expect(extra.status).toBe(201);

      const res = await invoicePlan(ctx.accountant.token, amended.body.data.id, { scope: 'plan' });
      expect(res.status).toBe(201);
      // Item 1.1 (copy of the invoiced one) is not billed twice; its sibling and the new item are.
      expect(res.body.data.items.map((i: Line) => i.description).sort()).toEqual(['Added later', 'Item 1.2']);
      expect(res.body.data.skipped).toEqual([expect.objectContaining({ reason: 'already_invoiced' })]);

      const original = await get(ctx.accountant.token, `invoices/${first.body.data.id}`);
      expect(original.body.data.items.map((i: Line) => i.description)).toEqual(['Item 1.1']);
    });
  });
});
