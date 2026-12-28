import request from 'supertest';
import type { Prisma } from '@prisma/client';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import * as time from '../../src/shared/time';
import { seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';
import { currentVersion } from '../setup/fresh-put';

interface Line { id: string; description: string; procedure_id: string | null; planned_procedure_id: string | null; patient_share: string; patient_tax: string }
interface InvoiceBody { id: string; status: string; invoice_number: string | null; patient_total: string; patient_balance: string; tax_amount: string; cancellation_reason: string | null; items: Line[] }

/**
 * 022 review fixes (2026-10-07): cancel with insurer money or credit notes, double billing across amendment chains and under
 * concurrency, credit-note amounts with an invoice discount or no VAT, a cancelled visit's draft, the issue year, the percentage
 * discount check, the audit trail of invoice writes and financial reads, and the receptionist issuing a draft (Invoices Create).
 */
describe('billing: review fixes', () => {
  let ctx: CycleContext;
  let companyId: string;
  let serviceId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  // 079: an invoice header save names the version it read.
  const put = async (token: string, url: string, body: Record<string, unknown> = {}) =>
    request(app).put(`/api/v1/${url}`).set(bearer(token)).send(url.startsWith('invoices/') ? { ...body, expected_updated_at: await currentVersion(app, token, `/api/v1/${url}`) } : body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const invoiceOf = async (id: string) => (await get(ctx.accountant.token, `invoices/${id}`)).body.data as InvoiceBody;
  const settle = () => new Promise((r) => setTimeout(r, 500));
  const auditCount = (where: Prisma.AuditLogWhereInput) => prisma.auditLog.count({ where });
  /** Waits until one more entry than `before` matches. */
  const waitForMore = async (where: Prisma.AuditLogWhereInput, before: number) => {
    const started = Date.now();
    for (;;) {
      const n = await auditCount(where);
      if (n > before) return n;
      if (Date.now() - started > 4000) throw new Error(`No new audit entry matching ${JSON.stringify(where)}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  const newPatient = async (extra: Record<string, unknown> = {}) => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-RVW-${seq}`, first_name: 'Review', last_name: `Patient${seq}`, phone: `+9665000061${String(seq).padStart(2, '0')}`, ...extra },
    });
  };

  const draftFor = async (patientId: string, items: Record<string, unknown>[]) => {
    const res = await post(ctx.accountant.token, 'invoices', { patient_id: patientId, items });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };

  const issuedFor = async (patientId: string, items: Record<string, unknown>[] = [{ description: 'Filling', unit_price: 100 }]) => {
    const id = await draftFor(patientId, items);
    expect((await post(ctx.accountant.token, `invoices/${id}/issue`)).status).toBe(200);
    return id;
  };

  const insured = async () => {
    const patient = await newPatient();
    const set = await put(ctx.ownerToken, `patients/${patient.id}/coverage`, { file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2099-01-01', copay_pct: 20, national_id: '1000000099', national_id_type: 'national_id' });
    expect(set.status).toBe(200);
    return patient;
  };

  /** A visit of `otherDoctor` (no fee of their own, clinic default 0: no consultation line) with the given procedures, completed. */
  const completeVisit = async (procedures: Record<string, unknown>[], patientId?: string) => {
    const patient = patientId ?? (await newPatient()).id;
    const visit = await startVisit(app, ctx.otherDoctor.token, { patient_id: patient, chief_complaint: 'Pain' });
    const procedureIds: string[] = [];
    for (const p of procedures) {
      const res = await post(ctx.otherDoctor.token, `encounters/${visit.id}/procedures`, p);
      expect(res.status).toBe(201);
      procedureIds.push(res.body.data.id);
    }
    // 056: a patient with an open plan arrives unlinked = pending classification; these visits are consultations.
    await put(ctx.otherDoctor.token, `encounters/${visit.id}/classification`, { as: 'consultation' });
    const done = await post(ctx.otherDoctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    return { id: visit.id as string, patientId: patient, procedureIds, invoiceId: done.body.data.invoice_id as string };
  };

  interface Built { planId: string; patientId: string; items: { id: string; name: string }[] }

  const buildPlan = async (prices: number[], patientId?: string): Promise<Built> => {
    const patient = patientId ?? (await newPatient()).id;
    const plan = await post(ctx.ownerToken, 'treatment-plans', { patient_id: patient, title: 'Review plan' });
    expect(plan.status).toBe(201);
    const phase = await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Phase 1' });
    const items: Built['items'] = [];
    for (const [n, price] of prices.entries()) {
      const item = await post(ctx.ownerToken, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId, name: `Item ${n + 1}`, estimated_price: price });
      expect(item.status).toBe(201);
      items.push({ id: item.body.data.id, name: `Item ${n + 1}` });
    }
    await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/present`);
    expect((await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    return { planId: plan.body.data.id, patientId: patient, items };
  };

  /** Amends an accepted plan and accepts the amendment; returns its items by name. */
  const amendAndAccept = async (planId: string) => {
    const amended = await post(ctx.ownerToken, `treatment-plans/${planId}/amend`);
    expect(amended.status).toBe(201);
    await post(ctx.ownerToken, `treatment-plans/${amended.body.data.id}/present`);
    expect((await post(ctx.ownerToken, `treatment-plans/${amended.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    const items = (amended.body.data.phases as { procedures: { id: string; name: string }[] }[]).flatMap((p) => p.procedures);
    return { planId: amended.body.data.id as string, itemNamed: (name: string) => items.find((i) => i.name === name)?.id as string };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // Visits here start as doctor walk-ins; payment before the waiting room (039, MVP v1.37 §8 rule 22) is not under test.
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required: false } });
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Review Insurer' } })).id;
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Review service', duration: 30, default_price: 100 } })).id;
  });
  afterAll(disconnectDb);
  afterEach(() => jest.restoreAllMocks());

  describe('cancel (rule 19): any money that moved blocks it', () => {
    it('refuses an invoice an insurer paid towards', async () => {
      const patient = await insured();
      const id = await issuedFor(patient.id);
      const paid = await post(ctx.accountant.token, 'insurer-payments', {
        insurance_company_id: companyId, amount: '50.00', payment_date: today(), method: 'bank_transfer', allocations: [{ invoice_id: id, amount: '50.00' }],
      });
      expect(paid.status).toBe(201);
      const res = await post(ctx.accountant.token, `invoices/${id}/cancel`, { reason: 'Too late' });
      expect(res.status).toBe(409);
      // Audit FIN-14 (D2): an issued invoice is never cancelled, whatever moved on it.
      expect(res.body.message).toBe(msg('invoice.issued_not_cancellable'));
    });

    it('refuses an invoice that carries a credit note', async () => {
      const id = await issuedFor((await newPatient()).id);
      expect((await post(ctx.accountant.token, `invoices/${id}/credit-notes`, { reason: 'Goodwill', patient_amount: '10.00' })).status).toBe(201);
      const res = await post(ctx.accountant.token, `invoices/${id}/cancel`, { reason: 'Too late' });
      expect(res.status).toBe(409);
      // Audit FIN-14 (D2): an issued invoice is never cancelled, whatever moved on it.
      expect(res.body.message).toBe(msg('invoice.issued_not_cancellable'));
    });
  });

  describe('double billing across an amendment chain (rule 14, rule 21)', () => {
    it('an item invoiced on the original plan is billed neither by a twice-amended plan nor by a visit that performs its copy', async () => {
      const plan = await buildPlan([100, 200]);
      const first = await post(ctx.accountant.token, `treatment-plans/${plan.planId}/invoices`, { scope: 'items', planned_procedure_ids: [plan.items[0].id] });
      expect(first.status).toBe(201);

      const once = await amendAndAccept(plan.planId);
      const twice = await amendAndAccept(once.planId);
      const copyOfFirst = twice.itemNamed('Item 1');
      expect(copyOfFirst).toEqual(expect.any(String));

      const res = await post(ctx.accountant.token, `treatment-plans/${twice.planId}/invoices`, { scope: 'plan' });
      expect(res.status).toBe(201);
      expect((res.body.data.items as Line[]).map((i) => i.description)).toEqual(['Item 2']);
      expect(res.body.data.skipped).toEqual([expect.objectContaining({ planned_procedure_id: copyOfFirst, reason: 'already_invoiced' })]);

      // The plan page lists what is already invoiced (the dialog disables those items).
      const figures = await get(ctx.accountant.token, `treatment-plans/${twice.planId}/invoices`);
      expect(figures.body.data.invoiced_item_ids).toEqual(expect.arrayContaining([copyOfFirst, twice.itemNamed('Item 2')]));

      const visit = await completeVisit([{ name: 'Item 1 done', unit_price: '100.00', planned_procedure_id: copyOfFirst }], plan.patientId);
      if (visit.invoiceId) {
        expect((await invoiceOf(visit.invoiceId)).items.some((i) => i.procedure_id === visit.procedureIds[0])).toBe(false);
      }
    });

    it('two plan invoices raised at once bill each item once (the second answers 409)', async () => {
      const plan = await buildPlan([100, 200]);
      const calls = await Promise.all(Array.from({ length: 4 }, () => post(ctx.accountant.token, `treatment-plans/${plan.planId}/invoices`, { scope: 'plan' })));
      expect(calls.map((c) => c.status).sort()).toEqual([201, 409, 409, 409]);
      const lines = await prisma.invoiceItem.count({ where: { planned_procedure_id: { in: plan.items.map((i) => i.id) }, invoice: { status: { not: 'cancelled' } } } });
      expect(lines).toBe(2);
    });
  });

  describe('credit notes (rule 20)', () => {
    it('a credit for a procedure takes what the line added to the patient total after the invoice discount', async () => {
      const v = await completeVisit([{ name: 'Crown A', unit_price: '100.00' }, { name: 'Crown B', unit_price: '100.00' }]);
      const discounted = await put(ctx.accountant.token, `invoices/${v.invoiceId}`, { discount_type: 'fixed', discount_amount: 50 });
      expect(discounted.status).toBe(200);
      // 200 shares + 30 VAT; a 50 discount leaves 150 + 22.50 VAT.
      expect(discounted.body.data.patient_total).toBe('172.50');
      expect((await post(ctx.accountant.token, `invoices/${v.invoiceId}/issue`)).status).toBe(200);

      const note = await post(ctx.accountant.token, `invoices/${v.invoiceId}/credit-notes`, { reason: 'Procedure cancelled', procedure_id: v.procedureIds[0] });
      expect(note.status).toBe(201);
      expect(note.body.data).toMatchObject({ patient_amount: '86.25', patient_tax: '11.25', invoice: { patient_balance: '86.25' } });
    });

    it('a credit by amount carries no VAT when the invoice charged none', async () => {
      const id = await issuedFor((await newPatient()).id, [{ description: 'Exempt work', unit_price: 100, vat_exempt: true }]);
      expect((await invoiceOf(id)).tax_amount).toBe('0.00');
      const note = await post(ctx.accountant.token, `invoices/${id}/credit-notes`, { reason: 'Goodwill', patient_amount: '50.00' });
      expect(note.status).toBe(201);
      expect(note.body.data).toMatchObject({ patient_amount: '50.00', patient_tax: '0.00' });
    });
  });

  describe('a cancelled visit (rule 13)', () => {
    it('cancelling a reopened visit cancels its draft, recorded in the audit trail', async () => {
      const v = await completeVisit([{ name: 'Filling', unit_price: '100.00' }]);
      expect((await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
      expect((await post(ctx.ownerToken, `encounters/${v.id}/cancel`, { reason: 'Patient left' })).status).toBe(200);
      expect(await invoiceOf(v.invoiceId)).toMatchObject({ status: 'cancelled', cancellation_reason: 'visit cancelled' });
      const entry = await waitForAudit({ action: 'update', entity_type: 'invoice', entity_id: v.invoiceId, user_id: ctx.userId });
      expect(entry.changes).toMatchObject({ status: { before: 'draft', after: 'cancelled' } });
    });

    it('refresh and issue refuse a draft whose visit is cancelled (409)', async () => {
      const v = await completeVisit([{ name: 'Filling', unit_price: '100.00' }]);
      await prisma.encounter.update({ where: { id: v.id }, data: { status: 'cancelled' } });
      const refresh = await post(ctx.accountant.token, `invoices/${v.invoiceId}/refresh`);
      expect(refresh.status).toBe(409);
      expect(refresh.body.message).toBe(msg('invoice.encounter_cancelled'));
      const issue = await post(ctx.accountant.token, `invoices/${v.invoiceId}/issue`);
      expect(issue.status).toBe(409);
      expect(issue.body.message).toBe(msg('invoice.encounter_cancelled'));
      expect((await invoiceOf(v.invoiceId)).status).toBe('draft');
    });
  });

  describe('the invoice discount', () => {
    it('checks a percentage against the stored type and amount when the body leaves one out (422)', async () => {
      const id = await draftFor((await newPatient()).id, [{ description: 'Filling', unit_price: 100 }]);
      expect((await put(ctx.accountant.token, `invoices/${id}`, { discount_type: 'percentage', discount_amount: 10 })).status).toBe(200);
      expect((await put(ctx.accountant.token, `invoices/${id}`, { discount_amount: 150 })).status).toBe(422);
      expect((await put(ctx.accountant.token, `invoices/${id}`, { discount_type: 'fixed', discount_amount: 150 })).status).toBe(200);
      expect((await put(ctx.accountant.token, `invoices/${id}`, { discount_type: 'percentage' })).status).toBe(422);
    });
  });

  describe('the audit trail (§17)', () => {
    it('POST /invoices records exactly one create', async () => {
      const id = await draftFor((await newPatient()).id, [{ description: 'Filling', unit_price: 100 }]);
      await waitForAudit({ action: 'create', entity_type: 'invoice', entity_id: id });
      await settle();
      expect(await auditCount({ action: 'create', entity_type: 'invoice', entity_id: id })).toBe(1);
    });

    it('POST /treatment-plans/:id/invoices records exactly one create', async () => {
      const plan = await buildPlan([100]);
      const res = await post(ctx.accountant.token, `treatment-plans/${plan.planId}/invoices`, { scope: 'plan' });
      expect(res.status).toBe(201);
      await waitForAudit({ action: 'create', entity_type: 'invoice', entity_id: res.body.data.id });
      await settle();
      expect(await auditCount({ action: 'create', entity_type: 'invoice', entity_id: res.body.data.id })).toBe(1);
      expect(await auditCount({ action: 'create', entity_type: 'invoice', entity_id: plan.planId })).toBe(0);
    });

    it('records the sensitive financial reads', async () => {
      const patient = await newPatient();
      const id = await issuedFor(patient.id);
      const patientReads = { action: 'read' as const, entity_type: 'patient', entity_id: patient.id };

      let before = await auditCount(patientReads);
      expect((await get(ctx.accountant.token, `patients/${patient.id}/balance`)).status).toBe(200);
      before = await waitForMore(patientReads, before);
      expect((await get(ctx.accountant.token, `patients/${patient.id}/outstanding`)).status).toBe(200);
      await waitForMore(patientReads, before);

      const invoiceReads = { action: 'read' as const, entity_type: 'invoice', entity_id: id };
      const invoiceBefore = await auditCount(invoiceReads);
      expect((await get(ctx.accountant.token, `invoices/${id}/credit-notes`)).status).toBe(200);
      await waitForMore(invoiceReads, invoiceBefore);

      const plan = await buildPlan([100]);
      const planReads = { action: 'read' as const, entity_type: 'treatment_plan', entity_id: plan.planId };
      const planBefore = await auditCount(planReads);
      expect((await get(ctx.accountant.token, `treatment-plans/${plan.planId}/invoices`)).status).toBe(200);
      await waitForMore(planReads, planBefore);

      const companyReads = { action: 'read' as const, entity_type: 'insurance_company', entity_id: companyId };
      const companyBefore = await auditCount(companyReads);
      expect((await get(ctx.accountant.token, `insurance-companies/${companyId}/receivables`)).status).toBe(200);
      await waitForMore(companyReads, companyBefore);
    });

    it('POST /encounters/:id/invoice answering with the existing invoice records a read of it', async () => {
      const v = await completeVisit([{ name: 'Filling', unit_price: '100.00' }]);
      const reads = { action: 'read' as const, entity_type: 'invoice', entity_id: v.invoiceId, user_id: ctx.accountant.id };
      const before = await auditCount(reads);
      const res = await post(ctx.accountant.token, `encounters/${v.id}/invoice`);
      expect(res.status).toBe(200);
      await waitForMore(reads, before);
    });

    it('DELETE /invoice-items/:id keeps the removed line in the entry', async () => {
      const id = await draftFor((await newPatient()).id, [{ description: 'Filling', unit_price: 100 }, { description: 'Gel', unit_price: 25 }]);
      const gel = (await invoiceOf(id)).items.find((i) => i.description === 'Gel') as Line;
      expect((await request(app).delete(`/api/v1/invoice-items/${gel.id}`).set(bearer(ctx.accountant.token))).status).toBe(200);
      const entry = await waitForAudit({ action: 'delete', entity_type: 'invoice_item', entity_id: gel.id });
      expect(entry.changes).toMatchObject({ description: { before: 'Gel', after: null }, invoice_id: { before: id, after: null } });
    });

    it('refresh and re-completion record the lines they rebuilt, once per refresh', async () => {
      const v = await completeVisit([{ name: 'Filling', unit_price: '100.00' }]);
      expect((await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
      await post(ctx.otherDoctor.token, `encounters/${v.id}/procedures`, { name: 'Extra', unit_price: '25' });
      expect((await post(ctx.otherDoctor.token, `encounters/${v.id}/complete`)).body.data.invoice_id).toBe(v.invoiceId);

      type Rebuilt = { items?: { before: { description: string }[]; after: { description: string }[] } };
      const rebuiltEntries = async () =>
        (await prisma.auditLog.findMany({ where: { action: 'update', entity_type: 'invoice', entity_id: v.invoiceId } })).filter((e) => !!(e.changes as Rebuilt | null)?.items);
      const started = Date.now();
      while ((await rebuiltEntries()).length < 1 && Date.now() - started < 4000) await new Promise((r) => setTimeout(r, 50));
      const [onCompletion] = await rebuiltEntries();
      expect((onCompletion.changes as Rebuilt).items?.before.map((i) => i.description)).toEqual(['Filling']);
      expect((onCompletion.changes as Rebuilt).items?.after.map((i) => i.description)).toEqual(['Filling', 'Extra']);

      const updatesBefore = await auditCount({ action: 'update', entity_type: 'invoice', entity_id: v.invoiceId });
      expect((await post(ctx.accountant.token, `invoices/${v.invoiceId}/refresh`)).status).toBe(200);
      await waitForMore({ action: 'update', entity_type: 'invoice', entity_id: v.invoiceId }, updatesBefore);
      await settle();
      expect(await auditCount({ action: 'update', entity_type: 'invoice', entity_id: v.invoiceId })).toBe(updatesBefore + 1);
      expect((await rebuiltEntries()).length).toBe(2);
    });
  });

  describe('the front desk issues and collects (owner decision 2026-10-07, SC-001)', () => {
    it('a receptionist opens the automatic draft, edits it, issues it and records the payment', async () => {
      const v = await completeVisit([{ name: 'Filling', unit_price: '100.00' }]);
      const desk = ctx.receptionist.token;
      expect((await get(desk, `invoices/${v.invoiceId}`)).status).toBe(200);
      const added = await post(desk, `invoices/${v.invoiceId}/items`, { description: 'Mouthwash', unit_price: 10 });
      expect(added.status).toBe(201);
      expect((await put(desk, `invoice-items/${added.body.data.id}`, { unit_price: 12 })).status).toBe(200);
      expect((await request(app).delete(`/api/v1/invoice-items/${added.body.data.id}`).set(bearer(desk))).status).toBe(200);
      expect((await put(desk, `invoices/${v.invoiceId}`, { notes: 'Front desk' })).status).toBe(200);
      expect((await post(desk, `invoices/${v.invoiceId}/refresh`)).status).toBe(200);

      const issued = await post(desk, `invoices/${v.invoiceId}/issue`);
      expect(issued.status).toBe(200);
      expect(issued.body.data.status).toBe('issued');
      const paid = await post(desk, `invoices/${v.invoiceId}/payments`, { amount: issued.body.data.patient_balance, payment_method: 'cash' });
      expect(paid.status).toBe(201);
      expect(paid.body.data.invoice.status).toBe('paid');

      // Cancel, credit notes, refunds and insurer payments stay with Invoices Update / Payments Refund.
      expect((await post(desk, `invoices/${v.invoiceId}/credit-notes`, { reason: 'No', patient_amount: '1' })).status).toBe(403);
      expect((await post(desk, `invoices/${v.invoiceId}/cancel`, { reason: 'No way' })).status).toBe(403);
      const reissue = await post(ctx.doctor.token, `invoices/${v.invoiceId}/issue`);
      expect([reissue.status, reissue.body.message]).toEqual([409, msg('invoice.invalid_transition')]); // The Doctor has Invoices Create, but this invoice is already paid.
    });
  });

  describe('refund rows carry what was refunded of each payment', () => {
    it('GET /payments and the invoice detail answer `refunded` per payment', async () => {
      const id = await issuedFor((await newPatient()).id);
      const pay = await post(ctx.accountant.token, `invoices/${id}/payments`, { amount: '115.00', payment_method: 'cash' });
      expect(pay.status).toBe(201);
      expect((await post(ctx.accountant.token, `payments/${pay.body.data.id}/refund`, { amount: '40.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' })).status).toBe(201);
      const list = await get(ctx.accountant.token, `payments?invoice_id=${id}`);
      const row = (list.body.data.items as { id: string; refunded: string }[]).find((p) => p.id === pay.body.data.id);
      expect(row?.refunded).toBe('40.00');
      const detail = (await get(ctx.accountant.token, `invoices/${id}`)).body.data as { payments: { id: string; refunded: string }[] };
      expect(detail.payments.find((p) => p.id === pay.body.data.id)?.refunded).toBe('40.00');
    });
  });

  describe('what the client needs to name and list things', () => {
    it('the invoice detail names the visit category; provider income marks its consultation rows', async () => {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 80 } });
      const patient = await newPatient();
      const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Pain' });
      const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
      const id = done.body.data.invoice_id as string;
      expect((await get(ctx.accountant.token, `invoices/${id}`)).body.data.encounter).toMatchObject({ visit_category: 'new_consultation', status: 'completed' });
      expect((await post(ctx.accountant.token, `invoices/${id}/issue`)).status).toBe(200);

      const income = await get(ctx.accountant.token, `billing/provider-income?provider_id=${ctx.doctor.id}`);
      expect(income.status).toBe(200);
      expect(income.body.data.by_service).toEqual(expect.arrayContaining([expect.objectContaining({ description: 'New consultation', visit_category: 'new_consultation', amount: '80.00' })]));
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: null } });
    });

    it('GET /patients/:id/credit-notes lists the credit notes of the patient (a doctor sees none)', async () => {
      const patient = await newPatient();
      const id = await issuedFor(patient.id);
      const note = await post(ctx.accountant.token, `invoices/${id}/credit-notes`, { reason: 'Goodwill', patient_amount: '10.00' });
      expect(note.status).toBe(201);
      const res = await get(ctx.accountant.token, `patients/${patient.id}/credit-notes`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ total: 1, items: [{ id: note.body.data.id, credit_number: note.body.data.credit_number, invoice_id: id, patient_amount: '10.00' }] });
      expect(res.body.data.items[0].invoice_number).toMatch(/^INV-/);
      expect((await get(ctx.doctor.token, `patients/${patient.id}/credit-notes`)).body.data).toEqual({ items: [], total: 0 });
      expect((await get(ctx.accountant.token, 'patients/6f1d2c3b-0000-4000-8000-000000000000/credit-notes')).status).toBe(404);
    });
  });

  describe('a reason too short (422)', () => {
    it('answers with the minimum length message', async () => {
      const id = await issuedFor((await newPatient()).id);
      const res = await post(ctx.accountant.token, `invoices/${id}/cancel`, { reason: 'no' });
      expect(res.status).toBe(422);
      expect(res.body.error).toEqual([{ field: 'reason', message: expect.stringMatching(/at least 3/) }]);
      const refund = await post(ctx.accountant.token, `payments/${'6f1d2c3b-0000-4000-8000-000000000000'}/refund`, { amount: '1', reason: 'no' });
      expect(refund.status).toBe(422);
      expect(refund.body.error).toEqual([{ field: 'reason', message: expect.stringMatching(/at least 3/) }]);
      const credit = await post(ctx.accountant.token, `invoices/${id}/credit-notes`, { reason: 'no', patient_amount: '1' });
      expect(credit.status).toBe(422);
      expect(credit.body.error).toEqual([{ field: 'reason', message: expect.stringMatching(/at least 3/) }]);
    });
  });

  // Last: the mocked clock below also drives the lazy overdue sweep of the detail read.
  describe('issue numbering (rule 17)', () => {
    it('takes the counter name and the printed year from the same instant', async () => {
      const id = await draftFor((await newPatient()).id, [{ description: 'Filling', unit_price: 100 }]);
      jest.spyOn(time, 'nowInZone').mockReturnValue({ date: '2031-06-15', minutes: 600 });
      const res = await post(ctx.accountant.token, `invoices/${id}/issue`);
      jest.restoreAllMocks();
      expect(res.status).toBe(200);
      const [, year, n] = /^INV-(\d{4})-(\d{5})$/.exec(res.body.data.invoice_number as string) ?? [];
      const counter = await prisma.sequenceCounter.findFirst({ where: { organization_id: ctx.organizationId, name: `invoice:${year}` } });
      expect(counter?.value).toBe(Number(n));
    });
  });
});
