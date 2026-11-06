import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * 057 (MVP v1.57 §11, §12; owner decisions 2026-10-30 #3, #11, #12): the pricing agreement — chosen at acceptance, enforced when a fixed-price
 * plan is billed (never above the agreed total, a credit note or a cancelled invoice frees the amount, cash only, one invoice when two desks
 * press *Bill full amount* at once), visits that leave a fixed plan's work to the agreement, and per-session plans that bill exactly as before.
 */
describe('pricing agreement (057)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let serviceId: string;
  let slot = 0;

  const nextStart = () => `${String(8 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;
  const send = (method: 'post' | 'put' | 'get' | 'delete', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };
  const newPatient = async (nationality?: string) => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-AGR-${seq}`, first_name: 'Agree', last_name: `Patient${seq}`, phone: `+9665000581${String(seq).padStart(2, '0')}`, ...(nationality ? { nationality } : {}) } })).id;
  };

  /** A presented plan: phase 1 has one 350 item, phase 2 two (the defaults split an agreed 3,000 as 1,000 / 2,000). */
  const presentedPlan = async (patientId: string) => {
    const made = await send('post', ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title: 'Crowns' });
    const id = made.body.data.id as string;
    const one = await send('post', ctx.doctor.token, `treatment-plans/${id}/phases`, { name: 'Prepare' });
    const two = await send('post', ctx.doctor.token, `treatment-plans/${id}/phases`, { name: 'Fit' });
    const items: string[] = [];
    for (const phase of [one, two, two]) {
      const item = await send('post', ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
      items.push(item.body.data.id);
    }
    await send('post', ctx.doctor.token, `treatment-plans/${id}/present`);
    return { id, phases: [one.body.data.id as string, two.body.data.id as string], items };
  };
  const accept = (planId: string, body: Record<string, unknown> = {}) => send('post', ctx.doctor.token, `treatment-plans/${planId}/accept`, { acknowledgment_method: 'verbal', ...body });
  const bill = (planId: string, body: Record<string, unknown>) => send('post', ctx.receptionist.token, `treatment-plans/${planId}/invoices`, body);
  const readFigures = async (planId: string) => (await send('get', ctx.receptionist.token, `treatment-plans/${planId}/invoices`)).body.data.agreement;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 60, default_price: 350, dental_kind: 'crown' } })).id;
  });
  afterAll(disconnectDb);

  describe('choosing at acceptance', () => {
    it('no choice = per session: version 1 keeps the plan total as a reference, billing is unchanged', async () => {
      const plan = await presentedPlan(await newPatient());
      expect((await accept(plan.id)).status).toBe(200);
      const read = (await send('get', ctx.doctor.token, `treatment-plans/${plan.id}`)).body.data;
      expect(read).toMatchObject({ pricing_mode: 'per_session', agreement: { version: 1, pricing_mode: 'per_session', billing_schedule: null, phase_amounts: null, agreed_total: '1050.00' } });
    });

    it('fixed full: the agreed total defaults to the plan total and may differ from the items', async () => {
      const plan = await presentedPlan(await newPatient());
      expect((await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '3000' })).status).toBe(200);
      const read = (await send('get', ctx.doctor.token, `treatment-plans/${plan.id}`)).body.data;
      expect(read).toMatchObject({ pricing_mode: 'fixed_plan', agreement: { billing_schedule: 'full', agreed_total: '3000.00' } });
      const other = await presentedPlan(await newPatient());
      await accept(other.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full' });
      expect((await send('get', ctx.doctor.token, `treatment-plans/${other.id}`)).body.data.agreement.agreed_total).toBe('1050.00');
    });

    it('fixed by phase: defaults split in proportion; edited amounts must add up; bad input refuses the whole acceptance', async () => {
      const plan = await presentedPlan(await newPatient());
      const defaults = await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '3000' });
      expect(defaults.status).toBe(200);
      expect((await send('get', ctx.doctor.token, `treatment-plans/${plan.id}`)).body.data.agreement.phase_amounts).toEqual([
        { phase_id: plan.phases[0], amount: '1000.00' }, { phase_id: plan.phases[1], amount: '2000.00' },
      ]);

      const bad = await presentedPlan(await newPatient());
      const sum = await accept(bad.id, { pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '3000', phase_amounts: [{ phase_id: bad.phases[0], amount: '1000' }, { phase_id: bad.phases[1], amount: '1000' }] });
      expect(sum.status).toBe(400);
      expect(sum.body.message).toBeDefined();
      const missing = await accept(bad.id, { pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '3000', phase_amounts: [{ phase_id: bad.phases[0], amount: '3000' }] });
      expect(missing.status).toBe(400);
      expect((await accept(bad.id, { pricing_mode: 'fixed_plan', agreed_total: '3000' })).status).toBe(400);
      expect((await accept(bad.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '-5' })).status).toBe(400);
      expect((await accept(bad.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '10.123456' })).status).toBe(400);
      expect((await accept(bad.id, { pricing_mode: 'per_session', billing_schedule: 'full' })).status).toBe(400);
      // Every refusal left the plan presented — nothing was half-accepted.
      expect((await prisma.treatmentPlan.findUniqueOrThrow({ where: { id: bad.id } })).status).toBe('presented');
      expect(await prisma.planAgreement.count({ where: { treatment_plan_id: bad.id } })).toBe(0);
    });
  });

  describe('billing a fixed plan', () => {
    it('SC-001: 3,000 by phase (1,000 / 2,000): phase 1, again → 409, a credit note frees 400, phase 2, a third → 409', async () => {
      const patientId = await newPatient();
      const plan = await presentedPlan(patientId);
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '3000' });
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 0 } });

      const first = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[0] });
      expect(first.status).toBe(201);
      expect(first.body.data.items).toHaveLength(1);
      expect(first.body.data.items[0]).toMatchObject({ line_kind: 'plan_agreement', unit_price: '1000.00' });
      expect(first.body.data.file_type).toBe('cash');

      const again = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[0] });
      expect(again.status).toBe(409);
      expect(again.body.message).toContain('agreed price');

      // The invoice is issued and a credit note of 400 frees that part again.
      const invoiceId = first.body.data.id as string;
      expect((await send('post', ctx.receptionist.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
      const credit = await send('post', ctx.accountant.token, `invoices/${invoiceId}/credit-notes`, { patient_amount: 400, reason: 'Phase reduced' });
      expect(credit.status).toBe(201);
      const refill = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[0] });
      expect(refill.status).toBe(201);
      expect(refill.body.data.items[0].unit_price).toBe('400.00');

      const second = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[1] });
      expect(second.status).toBe(201);
      expect(second.body.data.items[0].unit_price).toBe('2000.00');
      expect((await bill(plan.id, { scope: 'phase', phase_id: plan.phases[1] })).status).toBe(409);

      // The read shows what is agreed, billed and left, phase by phase.
      const read = (await send('get', ctx.receptionist.token, `treatment-plans/${plan.id}/invoices`)).body.data;
      expect(read.agreement).toMatchObject({ agreed_total: '3000.00', billed_net: '3000.00', remaining_to_bill: '0.00' });
      expect(read.agreement.phases.map((p: { phase_id: string; billed: string }) => [p.phase_id, p.billed])).toEqual([[plan.phases[0], '1000.00'], [plan.phases[1], '2000.00']]);
    });

    it('full schedule: one invoice for the agreed total, then 409; the scope must follow the schedule; a cancelled invoice frees the amount', async () => {
      const plan = await presentedPlan(await newPatient());
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '2500' });
      const wrongScope = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[0] });
      expect(wrongScope.status).toBe(400);
      const items = await bill(plan.id, { scope: 'items', planned_procedure_ids: [plan.items[0]] });
      expect(items.status).toBe(400);

      const whole = await bill(plan.id, { scope: 'plan' });
      expect(whole.status).toBe(201);
      expect(whole.body.data.items[0]).toMatchObject({ line_kind: 'plan_agreement', unit_price: '2500.00' });
      expect((await bill(plan.id, { scope: 'plan' })).status).toBe(409);

      const cancelled = await send('post', ctx.accountant.token, `invoices/${whole.body.data.id}/cancel`, { reason: 'Entered by mistake' });
      expect(cancelled.status).toBe(200);
      const again = await bill(plan.id, { scope: 'plan' });
      expect(again.status).toBe(201);
      expect(again.body.data.items[0].unit_price).toBe('2500.00');
    });

    it('SC-003: two desks pressing Bill full amount at once produce one invoice', async () => {
      const plan = await presentedPlan(await newPatient());
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '1800' });
      const [a, b] = await Promise.all([bill(plan.id, { scope: 'plan' }), bill(plan.id, { scope: 'plan' })]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(await prisma.invoice.count({ where: { treatment_plan_id: plan.id, status: { not: 'cancelled' } } })).toBe(1);
    });

    it('concurrency: four desks pressing Bill phase 1 at once produce one invoice, and phase 1 plus phase 2 never pass the agreed total', async () => {
      const plan = await presentedPlan(await newPatient());
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '3000' });
      const race = await Promise.all([1, 2, 3, 4].map(() => bill(plan.id, { scope: 'phase', phase_id: plan.phases[0] })));
      expect(race.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      const second = await Promise.all([1, 2].map(() => bill(plan.id, { scope: 'phase', phase_id: plan.phases[1] })));
      expect(second.map((r) => r.status).sort()).toEqual([201, 409]);
      const live = await prisma.invoice.findMany({ where: { treatment_plan_id: plan.id, status: { not: 'cancelled' } }, include: { items: true } });
      expect(live).toHaveLength(2);
      const net = live.flatMap((i) => i.items).reduce((sum, item) => sum + Number(item.unit_price) * item.quantity, 0);
      expect(net).toBeLessThanOrEqual(3000);
    });

    it('cash only (#12): an insured patient is billed without an insurer share, and the line carries VAT as a service line would', async () => {
      const patientId = await newPatient();
      const company = await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Care Cover', email: 'c@test.clinic', phone: '+966500009999' } as never }).catch(() => null);
      if (company) {
        await prisma.patientCoverage.create({ data: { patient_id: patientId, insurance_company_id: company.id, file_type: 'insurance', policy_number: 'X1', valid_from: new Date('2020-01-01'), valid_until: new Date('2099-01-01'), copay_pct: 20 } as never }).catch(() => null);
      }
      const plan = await presentedPlan(patientId);
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '1000' });
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 15, vat_exempt_citizens: false } });
      const res = await bill(plan.id, { scope: 'plan' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ file_type: 'cash', insurer_total: '0.00' });
      expect(res.body.data.items[0].unit_price).toBe('1000.00');
      expect(Number(res.body.data.patient_total)).toBeGreaterThanOrEqual(1000);
    });
  });

  describe('VAT: the cap is on the net (owner review 2026-10-31)', () => {
    const taxOf = async (invoiceId: string) => {
      const row = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { items: true } });
      return { tax: Number(row.items[0].patient_tax) + Number(row.items[0].insurer_tax), total: Number(row.total) };
    };

    it('a partial credit note on an invoice with VAT frees exactly its net amount - the VAT is not deducted twice', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 15, vat_exempt_citizens: false } });
      const plan = await presentedPlan(await newPatient());
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '1000' });
      const whole = await bill(plan.id, { scope: 'plan' });
      expect(whole.status).toBe(201);
      expect((await send('post', ctx.receptionist.token, `invoices/${whole.body.data.id}/issue`)).status).toBe(200);
      expect(await taxOf(whole.body.data.id)).toEqual({ tax: 150, total: 1150 });
      // A credit note of 115 gross = 100 net + 15 VAT.
      const credit = await send('post', ctx.accountant.token, `invoices/${whole.body.data.id}/credit-notes`, { patient_amount: 115, reason: 'Part not done' });
      expect(credit.status).toBe(201);
      const after = await readFigures(plan.id);
      expect(after).toMatchObject({ agreed_total: '1000.00', billed_net: '900.00', remaining_to_bill: '100.00', vat_billed: '135.00', total_billed: '1035.00' });
      const refill = await bill(plan.id, { scope: 'plan' });
      expect(refill.status).toBe(201);
      expect(refill.body.data.items[0].unit_price).toBe('100.00');
      expect((await bill(plan.id, { scope: 'plan' })).status).toBe(409);
    });

    it('a cancelled invoice with VAT gives back its net to the cap - never the VAT as well', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 15, vat_exempt_citizens: false } });
      const plan = await presentedPlan(await newPatient());
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '1000' });
      const whole = await bill(plan.id, { scope: 'plan' });
      expect(whole.status).toBe(201);
      expect(await taxOf(whole.body.data.id)).toEqual({ tax: 150, total: 1150 });
      expect((await readFigures(plan.id)).remaining_to_bill).toBe('0.00');
      expect((await send('post', ctx.accountant.token, `invoices/${whole.body.data.id}/cancel`, { reason: 'Entered by mistake' })).status).toBe(200);
      expect(await readFigures(plan.id)).toMatchObject({ billed_net: '0.00', remaining_to_bill: '1000.00', vat_billed: '0.00' });
      const refill = await bill(plan.id, { scope: 'plan' });
      expect(refill.status).toBe(201);
      expect(refill.body.data.items[0].unit_price).toBe('1000.00');
    });

    it('an exempt citizen, then eligibility changes: each invoice follows the eligibility of its own day, earlier invoices stay, the cap stays on the net', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 15, vat_exempt_citizens: true } });
      const country = (await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId } })).country ?? 'SA';
      const patientId = await newPatient(country);
      const plan = await presentedPlan(patientId);
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '3000' });

      // Phase 1 while the patient is an exempt citizen: no VAT.
      const first = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[0] });
      expect(first.status).toBe(201);
      await send('post', ctx.receptionist.token, `invoices/${first.body.data.id}/issue`);
      expect(await taxOf(first.body.data.id)).toEqual({ tax: 0, total: 1000 });
      expect((await readFigures(plan.id)).vat_now).toMatchObject({ exempt: true, agreed_vat: '0.00', agreed_total_incl_vat: '3000.00' });

      // The eligibility changes (nationality): phase 2 carries VAT, phase 1 does not change, the cap is still on the net.
      await prisma.patient.update({ where: { id: patientId }, data: { nationality: 'EG' } });
      const second = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[1] });
      expect(second.status).toBe(201);
      await send('post', ctx.receptionist.token, `invoices/${second.body.data.id}/issue`);
      expect(await taxOf(second.body.data.id)).toEqual({ tax: 300, total: 2300 });
      expect(await taxOf(first.body.data.id)).toEqual({ tax: 0, total: 1000 });
      const figures = await readFigures(plan.id);
      expect(figures).toMatchObject({ billed_net: '3000.00', remaining_to_bill: '0.00', vat_billed: '300.00', total_billed: '3300.00' });
      expect(figures.vat_now).toMatchObject({ exempt: false, agreed_vat: '450.00', agreed_total_incl_vat: '3450.00' });
      expect((await bill(plan.id, { scope: 'phase', phase_id: plan.phases[1] })).status).toBe(409);
    });

    it('the other way: taxed first, then the patient becomes an exempt citizen', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 15, vat_exempt_citizens: true } });
      const country = (await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId } })).country ?? 'SA';
      const patientId = await newPatient('EG');
      const plan = await presentedPlan(patientId);
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '3000' });
      const first = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[0] });
      await send('post', ctx.receptionist.token, `invoices/${first.body.data.id}/issue`);
      expect(await taxOf(first.body.data.id)).toEqual({ tax: 150, total: 1150 });
      await prisma.patient.update({ where: { id: patientId }, data: { nationality: country } });
      const second = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[1] });
      await send('post', ctx.receptionist.token, `invoices/${second.body.data.id}/issue`);
      expect(await taxOf(second.body.data.id)).toEqual({ tax: 0, total: 2000 });
      expect(await taxOf(first.body.data.id)).toEqual({ tax: 150, total: 1150 });
      expect(await readFigures(plan.id)).toMatchObject({ billed_net: '3000.00', remaining_to_bill: '0.00', vat_billed: '150.00', total_billed: '3150.00' });
    });
  });

  describe('the cap cannot be got round through the draft (owner walk 2026-10-31, D1)', () => {
    const draftOf = async (agreed = '1000') => {
      const plan = await presentedPlan(await newPatient());
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: agreed });
      const first = await bill(plan.id, { scope: 'plan' });
      expect(first.status).toBe(201);
      return { plan, invoiceId: first.body.data.id as string, itemId: first.body.data.items[0].id as string };
    };

    it('turning the line into another kind or changing its amount is refused, and billing again is still refused', async () => {
      const { plan, itemId } = await draftOf();
      const asOther = await send('put', ctx.receptionist.token, `invoice-items/${itemId}`, { line_kind: 'other', unit_price: 1200 });
      expect(asOther.status).toBe(409);
      expect(asOther.body.message).toBe(msg('plan.agreement_line_locked'));
      expect((await send('put', ctx.receptionist.token, `invoice-items/${itemId}`, { unit_price: 1 })).status).toBe(409);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${itemId}`, { quantity: 2 })).status).toBe(409);
      expect((await send('put', ctx.receptionist.token, `invoice-items/${itemId}`, { discount: 10 })).status).toBe(409);
      // Saving the dialog as it was (same amount) and rewording are allowed.
      expect((await send('put', ctx.receptionist.token, `invoice-items/${itemId}`, { unit_price: 1000, description: 'Root canal (agreed)' })).status).toBe(200);
      const kept = await prisma.invoiceItem.findUniqueOrThrow({ where: { id: itemId } });
      expect(kept.line_kind).toBe('plan_agreement');
      expect(kept.plan_agreement_id).not.toBeNull();
      expect((await readFigures(plan.id)).billed_net).toBe('1000.00');
      expect((await bill(plan.id, { scope: 'plan' })).status).toBe(409);
    });

    it('a plan_agreement line cannot be added by hand, the draft cannot be switched to the coverage, and deleting the line frees the cap only as cancelling does', async () => {
      const { plan, invoiceId, itemId } = await draftOf();
      expect((await send('post', ctx.receptionist.token, `invoices/${invoiceId}/items`, { line_kind: 'plan_agreement', description: 'Extra', unit_price: 500 })).status).toBe(422);
      const coverage = await send('put', ctx.receptionist.token, `invoices/${invoiceId}`, { bill_as: 'coverage' });
      expect(coverage.status).toBe(409);
      expect(coverage.body.message).toBe(msg('plan.agreement_cash_only'));
      // Refresh keeps the line and the count.
      expect((await send('post', ctx.receptionist.token, `invoices/${invoiceId}/refresh`)).status).toBe(200);
      expect((await readFigures(plan.id)).billed_net).toBe('1000.00');
      // Deleting the line takes it out of the count: billing again then makes exactly one line of the full amount.
      expect((await send('delete', ctx.receptionist.token, `invoice-items/${itemId}`)).status).toBe(200);
      expect((await readFigures(plan.id)).billed_net).toBe('0.00');
      const again = await bill(plan.id, { scope: 'plan' });
      expect(again.status).toBe(201);
      expect(again.body.data.items.map((i: { unit_price: string }) => i.unit_price)).toEqual(['1000.00']);
      expect((await readFigures(plan.id)).billed_net).toBe('1000.00');
    });
  });

  describe('visits and old plans', () => {
    it('SC-002: a fixed plan\'s planned work is covered by the agreement; an unplanned filling is billed on the visit', async () => {
      const patientId = await newPatient();
      const plan = await presentedPlan(patientId);
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '3000' });
      const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Crown visit' });
      await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { service_id: serviceId, name: 'Crown', unit_price: 350, planned_procedure_id: plan.items[0] });
      await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: 120 });
      const done = await send('post', ctx.doctor.token, `encounters/${visit.id}/complete`);
      expect(done.status).toBe(200);
      const invoice = await prisma.invoice.findFirstOrThrow({ where: { encounter_id: visit.id, status: { not: 'cancelled' } }, include: { items: true } });
      expect(invoice.items.filter((i) => i.line_kind === 'procedure').map((i) => i.description)).toEqual(['Filling']);
    });

    it('v1.63.8 (§12 rule 44): a procedure of a fixed-price plan is never locked, even once the plan is billed and issued - its money is on the agreement line, not on the procedure', async () => {
      const patientId = await newPatient();
      const plan = await presentedPlan(patientId);
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '3000' });
      const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Crown visit' });
      const crown = await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { service_id: serviceId, name: 'Crown', unit_price: 350, planned_procedure_id: plan.items[0] });
      const whole = await bill(plan.id, { scope: 'plan' });
      expect(whole.status).toBe(201);
      expect((await send('post', ctx.accountant.token, `invoices/${whole.body.data.id}/issue`)).status).toBe(200);
      const read = (await send('get', ctx.doctor.token, `encounters/${visit.id}/billing`)).body.data;
      expect(read.rows[crown.body.data.id]).toMatchObject({ covered_by_agreement: true, locked: false, locked_invoice: null });
      expect((await send('put', ctx.doctor.token, `procedures/${crown.body.data.id}`, { unit_price: 360 })).status).toBe(200);
      expect((await send('put', ctx.doctor.token, `procedures/${crown.body.data.id}`, { status: 'cancelled' })).status).toBe(200);
    });

    it('the visit billing read marks the covered crown (walk D4): covered by the agreement, never counted as unbilled', async () => {
      const patientId = await newPatient();
      const plan = await presentedPlan(patientId);
      await accept(plan.id, { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '3000' });
      const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Crown visit' });
      const crown = await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { service_id: serviceId, name: 'Crown', unit_price: 350, planned_procedure_id: plan.items[0] });
      const filling = await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: 120 });
      const read = (await send('get', ctx.doctor.token, `encounters/${visit.id}/billing`)).body.data;
      expect(read.rows[crown.body.data.id]).toMatchObject({ covered_by_agreement: true, invoice_id: null });
      expect(read.rows[filling.body.data.id]).toMatchObject({ covered_by_agreement: false });
      expect(read.unbilled_count).toBe(1);
    });

    it('SC-004 / #11: a per-session plan, new or old, bills item by item exactly as before', async () => {
      const plan = await presentedPlan(await newPatient());
      await accept(plan.id);
      const res = await bill(plan.id, { scope: 'phase', phase_id: plan.phases[1] });
      expect(res.status).toBe(201);
      expect(res.body.data.items.map((i: { line_kind: string; unit_price: string }) => [i.line_kind, i.unit_price])).toEqual([['procedure', '350.00'], ['procedure', '350.00']]);
      // An old accepted plan (accepted before v1.57: no agreement row) reads and bills the same way.
      const old = await presentedPlan(await newPatient());
      await accept(old.id);
      await prisma.planAgreement.deleteMany({ where: { treatment_plan_id: old.id } });
      expect((await bill(old.id, { scope: 'plan' })).status).toBe(201);
      expect((await send('get', ctx.doctor.token, `treatment-plans/${old.id}`)).body.data).toMatchObject({ pricing_mode: 'per_session', agreement: null });
      expect(msg('plan.agreement_exceeded')).toBeDefined();
    });
  });
});
