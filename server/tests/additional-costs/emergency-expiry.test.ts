import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { expireDue } from '../../src/modules/additional-cost/additional-cost.expiry';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * 058 (MVP v1.58 §12 rule 33; US4, US5, US6, SC-004): emergency work recorded before its cost is approved stays off the visit invoice until
 * the approval (and for good after a rejection), then bills once; a request is withdrawn while pending; one nobody decides in 30 days expires.
 */
describe('additional cost: emergency work, withdrawal and expiry (058)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let serviceId: string;

  const send = (method: 'post' | 'get' | 'put', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };
  const newPatient = async () => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-EMG-${seq}`, first_name: 'Urgent', last_name: `Patient${seq}`, phone: `+9665000591${String(seq).padStart(2, '0')}` } })).id;
  };
  const acceptedPlan = async (patientId: string) => {
    const made = await send('post', ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title: 'Crowns' });
    const id = made.body.data.id as string;
    const phase = await send('post', ctx.doctor.token, `treatment-plans/${id}/phases`, { name: 'Prepare' });
    await send('post', ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
    await send('post', ctx.doctor.token, `treatment-plans/${id}/present`);
    expect((await send('post', ctx.doctor.token, `treatment-plans/${id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    return id;
  };
  const ask = async (planId: string, amount = '400.00') => {
    const res = await send('post', ctx.doctor.token, `treatment-plans/${planId}/additional-costs`, { kind: 'extra_procedure', description: 'Emergency root canal', clinical_reason: 'Acute pain, the tooth could not wait', proposed_amount: amount });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const agree = async (id: string) => expect((await send('post', ctx.receptionist.token, `additional-costs/${id}/consent`, { outcome: 'agreed', given_by: 'patient', method: 'in_person' })).status).toBe(200);
  const decide = (id: string, decision = 'approved', note?: string) => send('post', ctx.accountant.token, `additional-costs/${id}/decision`, { decision, ...(note ? { note } : {}) });

  /** A completed visit of the patient with the emergency procedure linked to the request. */
  const visitWithEmergency = async (patientId: string, requestId: string, planId: string) => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patientId, chief_complaint: 'Pain' });
    // 056: a visit of a patient with an open plan is classified before it can be completed.
    expect((await send('put', ctx.doctor.token, `encounters/${visit.id}/classification`, { as: 'treatment_session', treatment_plan_id: planId })).status).toBe(200);
    const proc = await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Root canal', unit_price: '300.00', additional_cost_request_id: requestId });
    expect(proc.status).toBe(201);
    const done = await send('post', ctx.doctor.token, `encounters/${visit.id}/complete`);
    if (done.status !== 200) throw new Error('complete: ' + done.status + ' ' + JSON.stringify(done.body));
    return { visitId: visit.id, procedureId: proc.body.data.id as string };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 0, follow_up_fee: 0 } });
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 60, default_price: 350, dental_kind: 'crown' } })).id;
  });
  afterAll(disconnectDb);

  describe('emergency work (SC-004)', () => {
    it('before approval the procedure is left off the visit invoice; after approval it is billed once at the approved amount', async () => {
      const patientId = await newPatient();
      const plan = await acceptedPlan(patientId);
      const id = await ask(plan, '400.00');
      const { visitId, procedureId } = await visitWithEmergency(patientId, id, plan);

      // Held: nothing billable on the visit, whoever asks.
      expect(await prisma.invoice.count({ where: { encounter_id: visitId } })).toBe(0);
      await agree(id);
      expect(await prisma.invoice.count({ where: { encounter_id: visitId } })).toBe(0);

      expect((await decide(id)).status).toBe(200);
      const item = await prisma.plannedProcedure.findFirstOrThrow({ where: { additional_cost_request_id: id } });
      expect(item).toMatchObject({ status: 'completed', procedure_id: procedureId });
      const procedure = await prisma.procedure.findUniqueOrThrow({ where: { id: procedureId } });
      expect(procedure.planned_procedure_id).toBe(item.id);
      expect(procedure.unit_price.toString()).toBe('400');

      const made = await send('post', ctx.accountant.token, `encounters/${visitId}/invoice`);
      expect(made.status).toBe(201);
      const line = made.body.data.items.find((i: { procedure_id: string | null }) => i.procedure_id === procedureId);
      expect(line).toMatchObject({ unit_price: '400.00' });

      // The plan never bills the same work a second time.
      await send('post', ctx.accountant.token, `treatment-plans/${plan}/invoices`, { scope: 'plan' });
      const billed = await prisma.invoiceItem.findMany({ where: { OR: [{ procedure_id: procedureId }, { planned_procedure_id: item.id }], invoice: { status: { not: 'cancelled' } } } });
      expect(billed).toHaveLength(1);
    });

    it('after a rejection the work stays recorded and is never billed by this request', async () => {
      const patientId = await newPatient();
      const plan = await acceptedPlan(patientId);
      const id = await ask(plan);
      const { visitId, procedureId } = await visitWithEmergency(patientId, id, plan);
      await agree(id);
      expect((await decide(id, 'rejected', 'Not covered by the plan')).status).toBe(200);
      // Charging anyway makes a draft, but the rejected work is never on it.
      await send('post', ctx.accountant.token, `encounters/${visitId}/invoice`);
      expect(await prisma.invoiceItem.count({ where: { procedure_id: procedureId } })).toBe(0);
      expect((await prisma.procedure.findUniqueOrThrow({ where: { id: procedureId } })).status).toBe('completed');
      // The visit read shows the request state on the procedure.
      const read = await send('get', ctx.doctor.token, `encounters/${visitId}`);
      expect(read.body.data.procedures.find((p: { id: string }) => p.id === procedureId).additional_cost_request).toMatchObject({ id, status: 'rejected' });
    });

    it('an approved cost with no emergency work becomes a planned item the plan invoice bills at the approved amount (T015)', async () => {
      const patientId = await newPatient();
      const plan = await acceptedPlan(patientId);
      const id = await ask(plan, '400.00');
      await agree(id);
      expect((await decide(id)).status).toBe(200);
      const item = await prisma.plannedProcedure.findFirstOrThrow({ where: { additional_cost_request_id: id } });
      const res = await send('post', ctx.accountant.token, `treatment-plans/${plan}/invoices`, { scope: 'items', planned_procedure_ids: [item.id] });
      expect(res.status).toBe(201);
      expect(res.body.data.items).toHaveLength(1);
      expect(res.body.data.items[0]).toMatchObject({ unit_price: '400.00' });
    });

    it('the link is refused for a quantity above 1, a second procedure, another patients request and a decided request (400)', async () => {
      const patientId = await newPatient();
      const plan = await acceptedPlan(patientId);
      const id = await ask(plan);
      const visit = await startVisit(app, ctx.doctor.token, { patient_id: patientId, chief_complaint: 'Pain' });
      const add = (body: Record<string, unknown>, requestId = id) => send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Root canal', unit_price: '300.00', additional_cost_request_id: requestId, ...body });
      expect((await add({ quantity: 2 })).status).toBe(400);
      expect((await add({})).status).toBe(201);
      const second = await add({});
      expect(second.status).toBe(400);
      expect(second.body.message).toBeDefined();

      const otherPatient = await newPatient();
      const foreign = await ask(await acceptedPlan(otherPatient));
      expect((await add({}, foreign)).status).toBe(400);

      await agree(id);
      await decide(id);
      const decided = await ask(plan);
      await agree(decided);
      await decide(decided, 'rejected', 'No budget this month');
      expect((await add({}, decided)).status).toBe(400);
    });
  });

  describe('withdrawal (US6)', () => {
    it('the requester withdraws a pending request; it can no longer be consented to or decided; a decided one cannot be withdrawn', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = await ask(plan);
      const res = await send('post', ctx.doctor.token, `additional-costs/${id}/withdraw`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'withdrawn' });
      expect(res.body.data.withdrawn.by.id).toBe(ctx.doctor.id);
      expect((await send('post', ctx.receptionist.token, `additional-costs/${id}/consent`, { outcome: 'agreed', given_by: 'patient', method: 'phone' })).status).toBe(409);
      expect((await decide(id)).status).toBe(409);

      const decided = await ask(plan);
      await agree(decided);
      await decide(decided);
      const late = await send('post', ctx.doctor.token, `additional-costs/${decided}/withdraw`);
      expect(late.status).toBe(409);
      expect(late.body.message).toBe(msg('additional_cost.stale_state'));
    });

    it('another doctor cannot withdraw it (403); the Owner can', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = await ask(plan);
      const refused = await send('post', ctx.otherDoctor.token, `additional-costs/${id}/withdraw`);
      expect(refused.status).toBe(403);
      expect((await send('post', ctx.ownerToken, `additional-costs/${id}/withdraw`)).status).toBe(200);
    });
  });

  describe('expiry (FR-006)', () => {
    it('a request not decided within 30 days of the consent is refused a decision (409), then moved to expired by the daily step, and the doctor is told', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = await ask(plan);
      await agree(id);
      const row = await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id } });
      const thirtyDays = row.expires_at!.getTime() - row.consent_recorded_at!.getTime();
      expect(thirtyDays).toBe(30 * 86_400_000);

      await prisma.additionalCostRequest.update({ where: { id }, data: { expires_at: new Date(Date.now() - 60_000) } });
      const late = await decide(id);
      expect(late.status).toBe(409);
      expect(late.body.message).toBe(msg('additional_cost.expired'));

      const counts = await expireDue(new Date());
      expect(counts.expired).toBeGreaterThanOrEqual(1);
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id } })).status).toBe('expired');
      expect(await prisma.notification.count({ where: { user_id: ctx.doctor.id, event_key: `additional-cost:${id}:expired` } })).toBe(1);
      expect((await decide(id)).status).toBe(409);
      // A second run changes nothing.
      expect((await expireDue(new Date())).expired).toBe(0);
    });

    it('a request still waiting for the patient never expires, and a decided one is left alone', async () => {
      const plan = await acceptedPlan(await newPatient());
      const waiting = await ask(plan);
      await prisma.additionalCostRequest.update({ where: { id: waiting }, data: { expires_at: new Date(Date.now() - 60_000) } });
      const approved = await ask(plan);
      await agree(approved);
      await decide(approved);
      await prisma.additionalCostRequest.update({ where: { id: approved }, data: { expires_at: new Date(Date.now() - 60_000) } });
      await expireDue(new Date());
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id: waiting } })).status).toBe('pending_patient_consent');
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id: approved } })).status).toBe('approved');
    });
  });
});
