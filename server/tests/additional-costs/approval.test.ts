import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 058 (MVP v1.58 §11 rules 23-26, §20; owner decisions 2026-10-30 #5, #8, #9): an additional cost is asked by the doctor, consented to by
 * the patient (recorded by staff - recorder and consenter are separate facts) and approved by finance. Consent comes first; nothing is billed
 * before both; a repeated approval makes one planned item or one agreement version (SC-001, SC-002, SC-003, SC-005).
 */
describe('additional cost approval (058)', () => {
  let ctx: CycleContext;
  let admin: { userId: string; token: string };
  let seq = 0;
  let serviceId: string;

  const send = (method: 'post' | 'get', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };
  const newPatient = async () => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-ACR-${seq}`, first_name: 'Extra', last_name: `Patient${seq}`, phone: `+9665000581${String(seq).padStart(2, '0')}` } })).id;
  };

  /** An accepted plan of the doctor: two phases, one 350 item each; per session unless a fixed agreement is given. */
  const acceptedPlan = async (patientId: string, agreement: Record<string, unknown> = {}) => {
    const made = await send('post', ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title: 'Crowns' });
    const id = made.body.data.id as string;
    const one = await send('post', ctx.doctor.token, `treatment-plans/${id}/phases`, { name: 'Prepare' });
    const two = await send('post', ctx.doctor.token, `treatment-plans/${id}/phases`, { name: 'Fit' });
    for (const phase of [one, two]) await send('post', ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
    await send('post', ctx.doctor.token, `treatment-plans/${id}/present`);
    const accepted = await send('post', ctx.doctor.token, `treatment-plans/${id}/accept`, { acknowledgment_method: 'verbal', ...agreement });
    expect(accepted.status).toBe(200);
    return { id, phases: [one.body.data.id as string, two.body.data.id as string] };
  };
  const ask = (planId: string, body: Record<string, unknown> = {}, token = ctx.doctor.token) =>
    send('post', token, `treatment-plans/${planId}/additional-costs`, { kind: 'extra_procedure', description: 'Extra crown', clinical_reason: 'A second tooth cracked under the first', proposed_amount: '400.00', ...body });
  const consent = (id: string, body: Record<string, unknown> = {}, token = ctx.receptionist.token) =>
    send('post', token, `additional-costs/${id}/consent`, { outcome: 'agreed', given_by: 'patient', method: 'in_person', ...body });
  const decide = (id: string, token: string, decision = 'approved', note?: string) => send('post', token, `additional-costs/${id}/decision`, { decision, ...(note ? { note } : {}) });
  const approvedRequest = async (planId: string, amount = '400.00') => {
    const requested = await ask(planId, { proposed_amount: amount });
    expect(requested.status).toBe(201);
    expect((await consent(requested.body.data.id)).status).toBe(200);
    return requested.body.data.id as string;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    admin = await createUserWithRoles(app, ctx, ['admin']);
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 60, default_price: 350, dental_kind: 'crown' } })).id;
  });
  afterAll(disconnectDb);

  describe('asking', () => {
    it('the doctor asks on an accepted plan: pending patient consent, the amount at the clinic digits, the currency kept', async () => {
      const plan = await acceptedPlan(await newPatient());
      const res = await ask(plan.id);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: 'pending_patient_consent', proposed_amount: '400.00', kind: 'extra_procedure', consent: null, financial: null });
      expect(res.body.data.currency).toEqual(expect.any(String));
      expect(res.body.data.requested_by.id).toBe(ctx.doctor.id);
      const audit = await waitForAudit({ entity_type: 'additional_cost_request', entity_id: res.body.data.id, action: 'create' });
      expect(audit.user_id).toBe(ctx.doctor.id);
    });

    it('refuses a plan that is not accepted or in progress (409), a zero amount and a short reason (422); the receptionist cannot ask (403)', async () => {
      const patientId = await newPatient();
      const draft = await send('post', ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title: 'Draft only' });
      const closed = await ask(draft.body.data.id);
      expect(closed.status).toBe(409);
      expect(closed.body.message).toBe(msg('additional_cost.plan_not_open'));

      const plan = await acceptedPlan(await newPatient());
      expect((await ask(plan.id, { proposed_amount: '0' })).status).toBe(422);
      expect((await ask(plan.id, { clinical_reason: 'no' })).status).toBe(422);
      expect((await ask(plan.id, {}, ctx.receptionist.token)).status).toBe(403);
      expect((await ask(plan.id, {}, ctx.accountant.token)).status).toBe(403);
      expect(await prisma.additionalCostRequest.count({ where: { treatment_plan_id: plan.id } })).toBe(0);
    });

    it('a doctor asks only on their own plans (403 on another doctors plan); the Admin may ask', async () => {
      const plan = await acceptedPlan(await newPatient());
      expect((await ask(plan.id, {}, ctx.otherDoctor.token)).status).toBe(403);
      expect((await ask(plan.id, {}, admin.token)).status).toBe(201);
    });
  });

  describe('consent first, then finance (SC-001, SC-002, SC-003)', () => {
    it('finance cannot decide before the consent (409) - the request stays waiting', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = (await ask(plan.id)).body.data.id as string;
      const early = await decide(id, ctx.accountant.token);
      expect(early.status).toBe(409);
      expect(early.body.message).toBe(msg('additional_cost.stale_state'));
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id } })).status).toBe('pending_patient_consent');
      expect(await prisma.plannedProcedure.count({ where: { additional_cost_request_id: id } })).toBe(0);
    });

    it('the consent record names who recorded it and who consented, apart; the audit entry carries the recorder', async () => {
      const patientId = await newPatient();
      const plan = await acceptedPlan(patientId);
      const id = (await ask(plan.id)).body.data.id as string;
      const document = await prisma.document.create({
        data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, patient_id: patientId, uploaded_by: ctx.receptionist.id, file_name: 'consent.pdf', file_path: 'x/consent.pdf', file_size: 10, mime_type: 'application/pdf', category: 'consent_form' },
      });
      const res = await consent(id, { given_by: 'guardian', giver_name: 'Hamad the father', method: 'signed_document', document_id: document.id });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('pending_financial_approval');
      expect(res.body.data.consent).toMatchObject({ outcome: 'agreed', given_by: 'guardian', giver_name: 'Hamad the father', method: 'signed_document' });
      expect(res.body.data.consent.recorded_by.id).toBe(ctx.receptionist.id);
      expect(res.body.data.consent.document.id).toBe(document.id);
      expect(res.body.data.expires_at).toEqual(expect.any(String));
      const row = await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id } });
      expect(row.consent_recorded_by).toBe(ctx.receptionist.id);
      expect(row.requested_by).toBe(ctx.doctor.id);
      const audit = await waitForAudit({ entity_type: 'additional_cost_request', entity_id: id, action: 'update', user_id: ctx.receptionist.id });
      expect(audit.description).toContain('guardian');
    });

    it('a guardian must be named (422), a document of another patient is refused (422), a second consent is stale (409)', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = (await ask(plan.id)).body.data.id as string;
      expect((await consent(id, { given_by: 'guardian' })).status).toBe(422);
      const foreign = await prisma.document.create({
        data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, patient_id: await newPatient(), uploaded_by: ctx.receptionist.id, file_name: 'other.pdf', file_path: 'x/other.pdf', file_size: 10, mime_type: 'application/pdf', category: 'consent_form' },
      });
      expect((await consent(id, { document_id: foreign.id })).status).toBe(400);
      expect((await consent(id)).status).toBe(200);
      expect((await consent(id)).status).toBe(409);
    });

    it('the doctor of the plan and the Owner may record the consent; the accountant and a doctor of another plan may not', async () => {
      const plan = await acceptedPlan(await newPatient());
      const a = (await ask(plan.id)).body.data.id as string;
      expect((await consent(a, {}, ctx.accountant.token)).status).toBe(403);
      expect((await consent(a, {}, ctx.otherDoctor.token)).status).toBe(403);
      expect((await consent(a, {}, ctx.doctor.token)).status).toBe(200);
      const b = (await ask(plan.id)).body.data.id as string;
      expect((await consent(b, {}, ctx.ownerToken)).status).toBe(200);
    });

    it('the doctor, the receptionist and the Admin cannot decide (403); the accountant and the Owner can', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = await approvedRequest(plan.id);
      for (const token of [ctx.doctor.token, ctx.receptionist.token, admin.token]) expect((await decide(id, token)).status).toBe(403);
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id } })).status).toBe('pending_financial_approval');
      const done = await decide(id, ctx.accountant.token);
      expect(done.status).toBe(200);
      expect(done.body.data).toMatchObject({ status: 'approved', financial: { decision: 'approved' } });
      expect(done.body.data.financial.decided_by.id).toBe(ctx.accountant.id);

      const other = await approvedRequest((await acceptedPlan(await newPatient())).id);
      expect((await decide(other, ctx.ownerToken)).status).toBe(200);
    });

    it('a patient who declines ends the request: rejected, no finance step', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = (await ask(plan.id)).body.data.id as string;
      const res = await consent(id, { outcome: 'declined' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'rejected', consent: { outcome: 'declined' }, financial: null, expires_at: null });
      expect((await decide(id, ctx.accountant.token)).status).toBe(409);
    });

    it('a rejection needs a note (422) and creates nothing; a rejected request is final (409)', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = await approvedRequest(plan.id);
      expect((await decide(id, ctx.accountant.token, 'rejected')).status).toBe(422);
      const res = await decide(id, ctx.accountant.token, 'rejected', 'Over the plan budget');
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'rejected', financial: { decision: 'rejected', note: 'Over the plan budget' } });
      expect(await prisma.plannedProcedure.count({ where: { additional_cost_request_id: id } })).toBe(0);
      expect((await decide(id, ctx.accountant.token)).status).toBe(409);
    });
  });

  describe('what an approval writes', () => {
    it('per session: one planned item at the approved amount in the plan, marked with the request; the plan total follows', async () => {
      const plan = await acceptedPlan(await newPatient());
      const before = await prisma.treatmentPlan.findUniqueOrThrow({ where: { id: plan.id } });
      const id = await approvedRequest(plan.id, '400.00');
      expect((await decide(id, ctx.accountant.token)).status).toBe(200);
      const items = await prisma.plannedProcedure.findMany({ where: { additional_cost_request_id: id } });
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ status: 'planned', name: 'Extra crown' });
      expect(items[0].final_price.toString()).toBe('400');
      expect(items[0].treatment_phase_id).toBe(plan.phases[1]);
      const after = await prisma.treatmentPlan.findUniqueOrThrow({ where: { id: plan.id } });
      expect(Number(after.total_final)).toBe(Number(before.total_final) + 400);
      const row = await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id } });
      expect(row.planned_procedure_id).toBe(items[0].id);
      expect(row.plan_agreement_id).toBeNull();
    });

    it('SC-005: two approvals at once (double click) make exactly one planned item - the second answers 409', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = await approvedRequest(plan.id);
      const answers = await Promise.all([decide(id, ctx.accountant.token), decide(id, ctx.accountant.token), decide(id, ctx.ownerToken)]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect(await prisma.plannedProcedure.count({ where: { additional_cost_request_id: id } })).toBe(1);
    });

    it('fixed full plan: agreement version 2 with the total raised, version 1 superseded, no planned item', async () => {
      const plan = await acceptedPlan(await newPatient(), { pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '3000' });
      const id = await approvedRequest(plan.id, '400.00');
      expect((await decide(id, ctx.accountant.token)).status).toBe(200);
      const versions = await prisma.planAgreement.findMany({ where: { treatment_plan_id: plan.id }, orderBy: { version: 'asc' } });
      expect(versions.map((v) => [v.version, v.agreed_total.toString(), v.superseded_at !== null])).toEqual([[1, '3000', true], [2, '3400', false]]);
      expect(versions[1].reason).toContain(id);
      expect(await prisma.plannedProcedure.count({ where: { additional_cost_request_id: id } })).toBe(0);
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id } })).plan_agreement_id).toBe(versions[1].id);
      expect((await send('get', ctx.doctor.token, `treatment-plans/${plan.id}`)).body.data.agreement).toMatchObject({ version: 2, agreed_total: '3400.00' });
    });

    it('fixed by-phase plan: the amount goes to the last phase so the phase amounts still add up to the total', async () => {
      const plan = await acceptedPlan(await newPatient(), { pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '3000' });
      const id = await approvedRequest(plan.id, '400.00');
      expect((await decide(id, ctx.accountant.token)).status).toBe(200);
      const live = await prisma.planAgreement.findFirstOrThrow({ where: { treatment_plan_id: plan.id, superseded_at: null } });
      const phases = live.phase_amounts as { phase_id: string; amount: string }[];
      expect(live.agreed_total.toString()).toBe('3400');
      expect(phases.reduce((sum, p) => sum + Number(p.amount), 0)).toBe(3400);
      expect(phases.find((p) => p.phase_id === plan.phases[1])?.amount).toBe('1900.00');
    });

    it('a request cannot be approved once its plan is cancelled (409) - the request keeps waiting', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = await approvedRequest(plan.id);
      await prisma.treatmentPlan.update({ where: { id: plan.id }, data: { status: 'cancelled' } });
      const res = await decide(id, ctx.accountant.token);
      expect(res.status).toBe(409);
      expect((await prisma.additionalCostRequest.findUniqueOrThrow({ where: { id } })).status).toBe('pending_financial_approval');
    });
  });

  describe('reading', () => {
    it('the plan lists its requests with the recorder and the decider; the queue shows what waits for the caller', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = await approvedRequest(plan.id);
      const listed = await send('get', ctx.receptionist.token, `treatment-plans/${plan.id}/additional-costs`);
      expect(listed.status).toBe(200);
      expect(listed.body.data[0]).toMatchObject({ id, status: 'pending_financial_approval' });
      expect(listed.body.data[0].consent.recorded_by.id).toBe(ctx.receptionist.id);

      const finance = await send('get', ctx.accountant.token, 'additional-costs');
      expect(finance.status).toBe(200);
      expect(finance.body.data.items.map((r: { id: string }) => r.id)).toContain(id);
      expect(finance.body.data.items.every((r: { status: string }) => r.status === 'pending_financial_approval')).toBe(true);

      const desk = await send('get', ctx.receptionist.token, 'additional-costs');
      expect(desk.body.data.items.every((r: { status: string }) => r.status === 'pending_patient_consent')).toBe(true);
      // A doctor sees the requests on their own plans only.
      const pending = (await ask((await acceptedPlan(await newPatient())).id)).body.data.id as string;
      const mine = await send('get', ctx.doctor.token, 'additional-costs');
      expect(mine.body.data.items.map((r: { id: string }) => r.id)).toContain(pending);
      expect((await send('get', ctx.otherDoctor.token, 'additional-costs')).body.data.items).toEqual([]);
      expect((await send('get', ctx.doctor.token, 'additional-costs?status=bogus')).status).toBe(422);
    });

    it('the bell: consent tells the approvers, the decision tells the doctor', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = (await ask(plan.id)).body.data.id as string;
      await consent(id);
      const approverNotice = await prisma.notification.findFirst({ where: { user_id: ctx.accountant.id, event_key: `additional-cost:${id}:consent_agreed` } });
      expect(approverNotice).not.toBeNull();
      expect(approverNotice?.action_url).toBe('/billing/approvals');
      expect(await prisma.notification.count({ where: { user_id: ctx.doctor.id, event_key: `additional-cost:${id}:consent_agreed` } })).toBe(0);
      await decide(id, ctx.accountant.token);
      const doctorNotice = await prisma.notification.findFirst({ where: { user_id: ctx.doctor.id, event_key: `additional-cost:${id}:approved` } });
      expect(doctorNotice?.action_url).toBe(`/treatment-plans/${plan.id}`);
    });

    it('an Arabic reader gets the amount in Arabic-Indic digits and the currency by name, an English reader the plain amount', async () => {
      const plan = await acceptedPlan(await newPatient());
      const id = (await ask(plan.id, { proposed_amount: '1250.50' })).body.data.id as string;
      await consent(id);
      const read = (lang: string) => request(app).get('/api/v1/notifications').set(bearer(ctx.accountant.token)).set('Accept-Language', lang);
      const bodyOf = async (lang: string) => {
        const res = await read(lang);
        const item = (res.body.data.items as { body: string; action_url: string }[]).find((n) => n.action_url === '/billing/approvals' && n.body.includes(lang === 'ar' ? '١٢٥٠٫٥٠' : '1250.50'));
        return item?.body ?? '';
      };
      expect(await bodyOf('ar')).toMatch(/١٢٥٠٫٥٠ ريال/);
      expect(await bodyOf('en')).toContain('1250.50 SAR');
    });
  });
});
