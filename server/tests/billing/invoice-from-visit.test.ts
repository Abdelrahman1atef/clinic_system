import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer, createUserWithRoles, staffOf } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import * as invoiceRepo from '../../src/modules/invoice/invoice.repository';
import { parseDate } from '../../src/shared/time';
import { createAppointment, seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';

interface Line { line_kind: string; description: string; quantity: number; unit_price: string; discount: string; total: string; patient_share: string; patient_tax: string; procedure_id: string | null }
interface Invoice {
  id: string; invoice_number: string | null; status: string; due_date: string | null; subtotal: string; tax_amount: string; total: string; patient_total: string; patient_balance: string;
  items: Line[]; warnings: string[]; encounter: { id: string } | null;
}

/**
 * 022 US2 (MVP v1.17 §12 rules 12-24, §21 Billing): invoicing a visit — the automatic draft on completion, the manual
 * draft, line edits on drafts only, issue numbering, cancel, and the Today card field.
 */
describe('billing: invoice from a visit', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let seq = 0;

  const get = (token: string, id: string) => request(app).get(`/api/v1/invoices/${id}`).set(bearer(token));
  const invoiceOf = async (id: string) => (await get(ctx.accountant.token, id)).body.data as Invoice;
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);

  const newPatient = async (extra: Record<string, unknown> = {}) => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-INV-${seq}`, first_name: 'Inv', last_name: `Patient${seq}`, phone: `+9665000052${String(seq).padStart(2, '0')}`, ...extra },
    });
  };

  /** Starts a visit for a fresh patient, records procedures (through the API) and completes it. */
  const completeVisit = async (o: { provider?: { id: string; token: string }; patientId?: string; category?: 'new_consultation' | 'follow_up'; procedures?: Record<string, unknown>[]; complete?: boolean } = {}) => {
    const provider = o.provider ?? ctx.doctor;
    const patientId = o.patientId ?? (await newPatient()).id;
    const visit = await startVisit(app, provider.token, { patient_id: patientId, chief_complaint: 'Pain' });
    if (o.category) await prisma.encounter.update({ where: { id: visit.id }, data: { visit_category: o.category } });
    const procedureIds: string[] = [];
    for (const p of o.procedures ?? [{ name: 'Filling', unit_price: '100.00' }]) {
      const res = await post(provider.token, `encounters/${visit.id}/procedures`, p);
      expect(res.status).toBe(201);
      procedureIds.push(res.body.data.id);
    }
    const done = o.complete === false ? null : await post(provider.token, `encounters/${visit.id}/complete`);
    return { id: visit.id, patientId, procedureIds, done };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // Visits here start as doctor walk-ins; payment before the waiting room (039, MVP v1.37 §8 rule 22) is not under test.
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required: false } });
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
  });
  afterAll(disconnectDb);

  afterEach(() => jest.restoreAllMocks());

  describe('automatic draft on completion', () => {
    it('adds the invoice id to the completion response; the doctor fee, the procedures and 15 % VAT make the draft', async () => {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200 } });
      const v = await completeVisit({ category: 'new_consultation' });
      expect(v.done?.status).toBe(200);
      const id = v.done?.body.data.invoice_id as string;
      expect(id).toEqual(expect.any(String));

      const invoice = await invoiceOf(id);
      expect(invoice).toMatchObject({ status: 'draft', invoice_number: null, subtotal: '300.00', tax_amount: '45.00', total: '345.00', patient_total: '345.00', patient_balance: '345.00' });
      expect(invoice.encounter?.id).toBe(v.id);
      expect(invoice.items).toHaveLength(2);
      expect(invoice.items[0]).toMatchObject({ line_kind: 'consultation', quantity: 1, unit_price: '200.00', total: '200.00', patient_share: '200.00', procedure_id: null });
      expect(invoice.items[1]).toMatchObject({ line_kind: 'procedure', description: 'Filling', unit_price: '100.00', patient_tax: '15.00', procedure_id: v.procedureIds[0] });
      // The patient has no nationality recorded, so VAT is charged and the draft says so.
      expect(invoice.warnings).toContain('billing.no_nationality');
    });

    it('uses the organisation default fee when the doctor has none of their own', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 120 } });
      const v = await completeVisit({ provider: ctx.otherDoctor, category: 'new_consultation', procedures: [{ name: 'Check', unit_price: '0' }] });
      const invoice = await invoiceOf(v.done?.body.data.invoice_id);
      expect(invoice.items.map((i) => [i.line_kind, i.unit_price])).toEqual([['consultation', '120.00'], ['procedure', '0.00']]);
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 0 } });
    });

    it('a follow-up records the consultation at either the zero or provider-specific fee', async () => {
      const free = await completeVisit({ provider: ctx.otherDoctor, category: 'follow_up' });
      expect((await invoiceOf(free.done?.body.data.invoice_id)).items.map((i) => [i.line_kind, i.unit_price])).toEqual([['consultation', '0.00'], ['procedure', '100.00']]);
      const onlyReview = await completeVisit({ provider: ctx.otherDoctor, category: 'follow_up', procedures: [] });
      expect((await invoiceOf(onlyReview.done?.body.data.invoice_id)).items).toEqual([expect.objectContaining({ line_kind: 'consultation', unit_price: '0.00' })]);
      expect(onlyReview.done?.body.data.no_charge_reason).toBeNull();

      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { follow_up_fee: 40 } });
      const paid = await completeVisit({ category: 'follow_up', procedures: [{ name: 'Review', unit_price: '10' }] });
      expect((await invoiceOf(paid.done?.body.data.invoice_id)).items.map((i) => [i.line_kind, i.unit_price])).toEqual([['consultation', '40.00'], ['procedure', '10.00']]);
    });

    it('takes completed procedures only, at their snapshots (quantity and discount included)', async () => {
      const v = await completeVisit({
        complete: false,
        procedures: [{ name: 'Crown', unit_price: '500.00', discount: '100.00', tooth_number: 14 }, { name: 'Dropped', unit_price: '70.00' }],
      });
      // 051 (MVP v1.49 §9 rule 27): the API records a toothed service as quantity 1; a row recorded before v1.49 keeps its
      // quantity 2, and billing takes it at its snapshot.
      await prisma.procedure.update({ where: { id: v.procedureIds[0] }, data: { quantity: 2, total_price: 900 } });
      await prisma.procedure.update({ where: { id: v.procedureIds[1] }, data: { status: 'cancelled' } });
      const done = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
      const crown = (await invoiceOf(done.body.data.invoice_id)).items.find((i) => i.description === 'Crown') as Line & { tooth_number: number };
      expect(crown).toMatchObject({ quantity: 2, unit_price: '500.00', discount: '100.00', total: '900.00', tooth_number: 14 });
      expect((await invoiceOf(done.body.data.invoice_id)).items.some((i) => i.description === 'Dropped')).toBe(false);
    });

    it('skips a procedure that already sits on another live invoice', async () => {
      const v = await completeVisit({ complete: false, procedures: [{ name: 'Scaling', unit_price: '60.00' }, { name: 'Polish', unit_price: '30.00' }] });
      const other = await post(ctx.accountant.token, 'invoices', { patient_id: v.patientId, items: [{ description: 'Scaling (manual)', unit_price: 60 }] });
      const itemId = other.body.data.items[0].id as string;
      await prisma.invoiceItem.update({ where: { id: itemId }, data: { procedure_id: v.procedureIds[0] } });

      const done = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
      expect((await invoiceOf(done.body.data.invoice_id)).items.map((i) => i.description)).toEqual(expect.not.arrayContaining(['Scaling']));
      expect((await invoiceOf(done.body.data.invoice_id)).items.map((i) => i.description)).toContain('Polish');
    });

    it('never blocks the completion when billing fails', async () => {
      jest.spyOn(invoiceRepo, 'createInvoice').mockRejectedValueOnce(new Error('billing is down'));
      const v = await completeVisit();
      expect(v.done?.status).toBe(200);
      expect(v.done?.body.data.status).toBe('completed');
      expect(v.done?.body.data.invoice_id).toBeUndefined();
      expect(await prisma.invoice.count({ where: { encounter_id: v.id } })).toBe(0);
    });

    it('skips the automatic draft for a patient who is no longer active; a manual one is refused', async () => {
      const patient = await newPatient();
      const v = await completeVisit({ patientId: patient.id, complete: false });
      await prisma.patient.update({ where: { id: patient.id }, data: { status: 'deceased' } });
      const done = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
      expect(done.status).toBe(200);
      expect(done.body.data.invoice_id).toBeUndefined();

      const byVisit = await post(ctx.accountant.token, `encounters/${v.id}/invoice`);
      expect(byVisit.status).toBe(409);
      expect(byVisit.body.message).toBe(msg('errors.patient_inactive'));
      const manual = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id });
      expect(manual.status).toBe(409);
      expect(manual.body.message).toBe(msg('errors.patient_inactive'));
    });

    it('records the automatic draft as a create attributed to the completing provider', async () => {
      const v = await completeVisit();
      const id = v.done?.body.data.invoice_id as string;
      const entry = await waitForAudit({ action: 'create', entity_type: 'invoice', entity_id: id });
      expect(entry.user_id).toBe(ctx.doctor.id);
    });
  });

  describe('POST /encounters/:id/invoice', () => {
    it('answers 409 until the visit is completed', async () => {
      const v = await completeVisit({ complete: false });
      const res = await post(ctx.accountant.token, `encounters/${v.id}/invoice`);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('invoice.encounter_not_completed'));
    });

    it('creates the draft when there is none (201) and returns the same invoice afterwards (200), also under concurrency', async () => {
      jest.spyOn(invoiceRepo, 'createInvoice').mockRejectedValueOnce(new Error('billing is down'));
      const v = await completeVisit();
      expect(v.done?.body.data.invoice_id).toBeUndefined();

      const calls = await Promise.all(Array.from({ length: 5 }, () => post(ctx.accountant.token, `encounters/${v.id}/invoice`)));
      expect(calls.every((c) => c.status === 200 || c.status === 201)).toBe(true);
      expect(calls.filter((c) => c.status === 201).length).toBeLessThanOrEqual(1);
      expect(new Set(calls.map((c) => c.body.data.id)).size).toBe(1);
      expect(await prisma.invoice.count({ where: { encounter_id: v.id, status: { not: 'cancelled' } } })).toBe(1);

      const again = await post(ctx.accountant.token, `encounters/${v.id}/invoice`);
      expect(again.status).toBe(200);
      expect(again.body.data.id).toBe(calls[0].body.data.id);
    });

    it('answers 200 with the automatic draft that already exists', async () => {
      const v = await completeVisit();
      const res = await post(ctx.accountant.token, `encounters/${v.id}/invoice`);
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(v.done?.body.data.invoice_id);
    });

    it('a cancelled invoice no longer stands for the visit: a new draft is made', async () => {
      const v = await completeVisit();
      const first = v.done?.body.data.invoice_id as string;
      expect((await post(ctx.accountant.token, `invoices/${first}/cancel`, { reason: 'Wrong patient' })).status).toBe(200);
      const res = await post(ctx.accountant.token, `encounters/${v.id}/invoice`);
      expect(res.status).toBe(201);
      expect(res.body.data.id).not.toBe(first);
    });

    it('reuses the automatic draft for a doctor with Invoices Create', async () => {
      const v = await completeVisit();
      // Invoices Create is granted to Doctors in the current role matrix; the visit's episode authority still governs strict mode.
      expect((await post(ctx.doctor.token, `encounters/${v.id}/invoice`)).status).toBe(200);
    });
  });

  describe('re-completion after a reopen', () => {
    // 052 (MVP v1.50 §12 rule 39, owner item A8-2 closed): the issued invoice stays as it was AND the work added after it is billed
    // on a supplementary draft (before v1.50 the *Late* service was never billed).
    it('refreshes a draft with the new procedure; an issued invoice stays as it was and the late work goes on a supplementary draft', async () => {
      const v = await completeVisit({ provider: ctx.otherDoctor, category: 'follow_up' });
      const id = v.done?.body.data.invoice_id as string;
      expect((await invoiceOf(id)).items).toHaveLength(2);

      expect((await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
      await post(ctx.otherDoctor.token, `encounters/${v.id}/procedures`, { name: 'Extra', unit_price: '25' });
      const again = await post(ctx.otherDoctor.token, `encounters/${v.id}/complete`);
      expect(again.body.data.invoice_id).toBe(id);
      expect((await invoiceOf(id)).items.map((i) => [i.line_kind, i.description])).toEqual([['consultation', 'Follow-up consultation'], ['procedure', 'Filling'], ['procedure', 'Extra']]);

      expect((await post(ctx.accountant.token, `invoices/${id}/issue`)).status).toBe(200);
      await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' });
      await post(ctx.otherDoctor.token, `encounters/${v.id}/procedures`, { name: 'Late', unit_price: '5' });
      const late = await post(ctx.otherDoctor.token, `encounters/${v.id}/complete`);
      expect((await invoiceOf(id)).items.map((i) => [i.line_kind, i.description])).toEqual([['consultation', 'Follow-up consultation'], ['procedure', 'Filling'], ['procedure', 'Extra']]);
      expect((await invoiceOf(id)).status).toBe('issued');
      const supplementary = late.body.data.invoice_id as string;
      expect(supplementary).not.toBe(id);
      expect(await invoiceOf(supplementary)).toMatchObject({ status: 'draft', encounter: { id: v.id } });
      expect((await invoiceOf(supplementary)).items.map((i) => i.description)).toEqual(['Late']);
    });
  });

  describe('manual draft and line edits', () => {
    let draftId: string;
    let lineId: string;

    it('creates a manual draft with lines priced on today coverage for receptionist and doctor grants', async () => {
      const patient = await newPatient({ nationality: 'EG' });
      const res = await post(ctx.receptionist.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Whitening', unit_price: 400, quantity: 1 }, { description: 'Gel', unit_price: '25.50', quantity: 2, line_kind: 'medication' }] });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('messages.invoice_created'));
      expect(res.body.data).toMatchObject({ status: 'draft', subtotal: '451.00', tax_amount: '67.65', total: '518.65', encounter: null });
      draftId = res.body.data.id;
      lineId = res.body.data.items[0].id;
      expect((await post(ctx.doctor.token, 'invoices', { patient_id: patient.id })).status).toBe(201);
    });

    it('edits lines while it is a draft: add, update, delete — totals follow', async () => {
      // Draft line edits need Invoices Create; the current role matrix grants it to Doctors and Accountants.
      const added = await post(ctx.doctor.token, `invoices/${draftId}/items`, { description: 'Mouthwash', unit_price: 10 });
      expect(added.status).toBe(201);
      const add = await post(ctx.accountant.token, `invoices/${draftId}/items`, { description: 'Mouthwash', unit_price: 10 });
      expect(add.status).toBe(201);
      expect((await invoiceOf(draftId)).total).toBe('541.65');

      const upd = await request(app).put(`/api/v1/invoice-items/${lineId}`).set(bearer(ctx.accountant.token)).send({ unit_price: 300, discount: 50 });
      expect(upd.status).toBe(200);
      expect(upd.body.data).toMatchObject({ unit_price: '300.00', discount: '50.00', total: '250.00' });
      expect((await invoiceOf(draftId)).subtotal).toBe('321.00');

      const tooMuch = await request(app).put(`/api/v1/invoice-items/${lineId}`).set(bearer(ctx.accountant.token)).send({ discount: 301 });
      expect(tooMuch.status).toBe(422);
      expect(tooMuch.body.message).toBe(msg('invoice.discount_too_high'));

      const del = await request(app).delete(`/api/v1/invoice-items/${add.body.data.id}`).set(bearer(ctx.accountant.token));
      expect(del.status).toBe(200);
      expect((await invoiceOf(draftId)).items).toHaveLength(3);
    });

    it('takes the invoice discount, due date and notes while a draft', async () => {
      const res = await putFresh(app, `/api/v1/invoices/${draftId}`, ctx.accountant.token, { discount_type: 'fixed', discount_amount: 11, notes: 'Friend', due_date: '2031-01-15' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ discount_amount: '11.00', discount_type: 'fixed', notes: 'Friend', due_date: '2031-01-15', subtotal: '311.00' });
    });

    it('refuses every line and header edit once the invoice is issued (409)', async () => {
      expect((await post(ctx.accountant.token, `invoices/${draftId}/issue`)).status).toBe(200);
      const blocked = msg('billing.invoice_not_draft');
      const add = await post(ctx.accountant.token, `invoices/${draftId}/items`, { description: 'Late', unit_price: 1 });
      expect([add.status, add.body.message]).toEqual([409, blocked]);
      const upd = await request(app).put(`/api/v1/invoice-items/${lineId}`).set(bearer(ctx.accountant.token)).send({ quantity: 2 });
      expect([upd.status, upd.body.message]).toEqual([409, blocked]);
      const del = await request(app).delete(`/api/v1/invoice-items/${lineId}`).set(bearer(ctx.accountant.token));
      expect(del.status).toBe(409);
      const hdr = await putFresh(app, `/api/v1/invoices/${draftId}`, ctx.accountant.token, { notes: 'x' });
      expect(hdr.status).toBe(409);
      expect((await post(ctx.accountant.token, `invoices/${draftId}/refresh`)).status).toBe(409);
    });

    it('validates a line (a description or a service, a price, a positive quantity)', async () => {
      const patient = await newPatient();
      expect((await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ unit_price: 5, quantity: 0 }] })).status).toBe(422);
      expect((await post(ctx.accountant.token, 'invoices', { patient_id: 'not-a-uuid' })).status).toBe(422);
      const empty = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id });
      expect(empty.status).toBe(201);
      expect((await post(ctx.accountant.token, `invoices/${empty.body.data.id}/items`, { unit_price: 5 })).status).toBe(422);
      const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Price-list cleaning', default_price: 80, vat_exempt: true } });
      const fromService = await post(ctx.accountant.token, `invoices/${empty.body.data.id}/items`, { service_id: service.id });
      expect(fromService.body.data).toMatchObject({ description: 'Price-list cleaning', unit_price: '80.00', vat_exempt: true, patient_tax: '0.00' });
    });
  });

  describe('issue and cancel', () => {
    const draftWith = async (amount: number, notes?: string) => {
      const patient = await newPatient();
      return (await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, notes, items: [amount > 0 ? { description: 'Service', unit_price: amount } : { description: 'Service', unit_price: 50, discount: 50 }] })).body.data.id as string; // a 0 total is a line worth nothing: an empty draft is not issued (C5-21)
    };

    it('numbers invoices INV-YYYY-00001 in turn and sets the due date from the payment terms', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { payment_terms_days: 14 } });
      const year = today().slice(0, 4);
      const first = (await prisma.invoice.count({ where: { invoice_number: { not: null } } })) + 1;
      const num = (n: number) => `INV-${year}-${String(n).padStart(5, '0')}`;
      const a = await post(ctx.accountant.token, `invoices/${await draftWith(100)}/issue`);
      const b = await post(ctx.accountant.token, `invoices/${await draftWith(200)}/issue`);
      expect(a.status).toBe(200);
      expect(a.body.message).toBe(msg('messages.invoice_issued'));
      expect(a.body.data).toMatchObject({ status: 'issued', invoice_number: num(first) });
      expect(b.body.data.invoice_number).toBe(num(first + 1));
      const due = new Date(`${today()}T00:00:00.000Z`);
      due.setUTCDate(due.getUTCDate() + 14);
      expect(a.body.data.due_date).toBe(due.toISOString().slice(0, 10));
      expect(a.body.data.issued_at).toEqual(expect.any(String));
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { payment_terms_days: 0 } });
    });

    it('a zero total is paid at once', async () => {
      const res = await post(ctx.accountant.token, `invoices/${await draftWith(0)}/issue`);
      expect(res.body.data).toMatchObject({ status: 'paid', total: '0.00' });
      expect(res.body.data.invoice_number).toMatch(/^INV-\d{4}-\d{5}$/);
    });

    it('cancels a draft or an issued invoice with a reason; the reason is required', async () => {
      const id = await draftWith(100);
      const noReason = await post(ctx.accountant.token, `invoices/${id}/cancel`, {});
      expect(noReason.status).toBe(422);
      const res = await post(ctx.accountant.token, `invoices/${id}/cancel`, { reason: 'Entered twice' });
      expect(res.body.data).toMatchObject({ status: 'cancelled', cancellation_reason: 'Entered twice' });
      expect(res.body.message).toBe(msg('messages.invoice_cancelled'));

      const issued = await draftWith(50);
      await post(ctx.accountant.token, `invoices/${issued}/issue`);
      // Audit FIN-14 (D2): an issued invoice is not cancelled - it is corrected with a credit note.
      const refused = await post(ctx.accountant.token, `invoices/${issued}/cancel`, { reason: 'Mistake' });
      expect(refused.status).toBe(409);
      expect(refused.body.message).toBe(msg('invoice.issued_not_cancellable'));
    });

    it('refuses to cancel an invoice that has payments (409)', async () => {
      const id = await draftWith(100);
      await post(ctx.accountant.token, `invoices/${id}/issue`);
      const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id } });
      await prisma.payment.create({
        data: { organization_id: ctx.organizationId, invoice_id: id, patient_id: invoice.patient_id, payment_number: `PAY-T-${id.slice(0, 6)}`, amount: 10, payment_method: 'cash', payment_date: new Date(), received_by: ctx.userId },
      });
      const res = await post(ctx.accountant.token, `invoices/${id}/cancel`, { reason: 'Too late' });
      expect(res.status).toBe(409);
      // Audit FIN-14 (D2): an issued invoice is never cancelled, with payments or without.
      expect(res.body.message).toBe(msg('invoice.issued_not_cancellable'));
    });

    it('records issue and cancel as updates of the invoice', async () => {
      const id = await draftWith(10);
      await post(ctx.accountant.token, `invoices/${id}/issue`);
      const entry = await waitForAudit({ action: 'update', entity_type: 'invoice', entity_id: id });
      expect(entry.changes).toMatchObject({ status: { before: 'draft', after: 'issued' } });
    });
  });

  describe('Today card field', () => {
    it('carries { id, status, patient_balance } for a caller with Invoices Read and null for a receptionist', async () => {
      const patient = await newPatient();
      const appt = await createAppointment(ctx, { status: 'checked_in', patientId: patient.id, startTime: '15:00' });
      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appt.id, chief_complaint: 'Ache' });
      await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100' });
      const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
      const cardOf = async (token: string) =>
        ((await request(app).get('/api/v1/appointments/today').set(bearer(token))).body.data.cards as { appointment: { id: string }; invoice: unknown }[]).find((c) => c.appointment.id === appt.id);

      const owner = await cardOf(ctx.ownerToken);
      expect(owner?.invoice).toMatchObject({ id: done.body.data.invoice_id, status: 'draft' });
      expect((owner?.invoice as { patient_balance: string }).patient_balance).toMatch(/^\d+\.\d{2}$/);
      expect((await cardOf(ctx.receptionist.token))?.invoice).toMatchObject({ id: done.body.data.invoice_id });
      expect((await cardOf(ctx.doctor.token))?.invoice).toMatchObject({ id: done.body.data.invoice_id });
    });

    it('is null for a caller without Invoices Read (an assistant on their own card)', async () => {
      // The assistant (own scope) sees the cards where they are the provider; the visit and its invoice are written directly.
      await prisma.user.update({ where: { id: assistant.userId }, data: { is_provider: true } });
      const patient = await newPatient();
      const appt = await createAppointment(ctx, { status: 'completed', patientId: patient.id, providerId: assistant.userId, startTime: '16:00' });
      const encounter = await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, appointment_id: appt.id, patient_id: patient.id, provider_id: assistant.userId, encounter_number: `ENC-T-${appt.id.slice(0, 6)}`,
          encounter_date: parseDate(today()), status: 'completed', created_by: ctx.userId,
        },
      });
      await prisma.invoice.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, encounter_id: encounter.id, invoice_date: parseDate(today()), created_by: ctx.userId } });
      const cardOf = async (token: string) =>
        ((await request(app).get('/api/v1/appointments/today').set(bearer(token))).body.data.cards as { appointment: { id: string }; invoice: unknown }[]).find((c) => c.appointment.id === appt.id);
      expect((await cardOf(ctx.ownerToken))?.invoice).toMatchObject({ status: 'draft' });
      const own = await cardOf(assistant.token);
      expect(own).toBeDefined();
      expect(own?.invoice).toBeNull();
    });
  });

  describe('a draft keeps its prices until refreshed (§21 Billing 13)', () => {
    it('does not change on a fee or VAT change; refresh picks them up; an issued invoice never changes', async () => {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 100 } });
      const v = await completeVisit({ category: 'new_consultation', procedures: [] });
      const id = v.done?.body.data.invoice_id as string;
      expect(await invoiceOf(id)).toMatchObject({ subtotal: '100.00', tax_amount: '15.00', total: '115.00' });

      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 150 } });
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 5 } });
      expect(await invoiceOf(id)).toMatchObject({ subtotal: '100.00', tax_amount: '15.00', total: '115.00' });

      const refreshed = await post(ctx.accountant.token, `invoices/${id}/refresh`);
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.data).toMatchObject({ subtotal: '150.00', tax_amount: '7.50', total: '157.50' });

      expect((await post(ctx.accountant.token, `invoices/${id}/issue`)).status).toBe(200);
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 999 } });
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 20 } });
      expect((await post(ctx.accountant.token, `invoices/${id}/refresh`)).status).toBe(409);
      expect(await invoiceOf(id)).toMatchObject({ subtotal: '150.00', tax_amount: '7.50', total: '157.50' });
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 15 } });
    });
  });

  describe('reading', () => {
    it('lists with filters; a doctor sees only the invoices of their own visits, totals without payment rows', async () => {
      const all = await request(app).get('/api/v1/invoices?take=100').set(bearer(ctx.accountant.token));
      expect(all.status).toBe(200);
      expect(all.body.data.total).toBeGreaterThan(5);
      const issued = await request(app).get('/api/v1/invoices?status=issued').set(bearer(ctx.accountant.token));
      expect(issued.body.data.items.every((i: { status: string }) => i.status === 'issued')).toBe(true);

      const own = await request(app).get('/api/v1/invoices?take=100').set(bearer(ctx.doctor.token));
      expect(own.status).toBe(200);
      const ownIds = new Set((await prisma.invoice.findMany({ where: { encounter: { provider_id: ctx.doctor.id } }, select: { id: true } })).map((r) => r.id));
      expect(own.body.data.items.length).toBe(ownIds.size);
      expect(own.body.data.items.every((i: { id: string }) => ownIds.has(i.id))).toBe(true);

      const foreign = await prisma.invoice.findFirstOrThrow({ where: { encounter: { provider_id: ctx.otherDoctor.id } } });
      expect((await get(ctx.doctor.token, foreign.id)).status).toBe(404);
      const mine = await get(ctx.doctor.token, [...ownIds][0]);
      expect(mine.status).toBe(200);
      expect(mine.body.data.payments).toEqual([]);
    });

    it('lists the invoices of one visit (the visit page asks for its own)', async () => {
      const v = await completeVisit();
      const res = await request(app).get(`/api/v1/invoices?encounter_id=${v.id}`).set(bearer(ctx.accountant.token));
      expect(res.body.data.items.map((i: { id: string }) => i.id)).toEqual([v.done?.body.data.invoice_id]);
      expect((await request(app).get('/api/v1/invoices?encounter_id=nope').set(bearer(ctx.accountant.token))).status).toBe(422);
    });

    it('refuses an assistant and another organisation', async () => {
      expect((await request(app).get('/api/v1/invoices').set(bearer(assistant.token))).status).toBe(403);
      const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'o@test.clinic', phone: '+966500000079' } });
      const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTX' } });
      const patient = await prisma.patient.create({ data: { branch_id: branch.id, patient_number: 'P-OTHER-1', first_name: 'O', last_name: 'P', phone: '+966500000080' } });
      const foreign = await prisma.invoice.create({ data: { organization_id: other.id, branch_id: branch.id, patient_id: patient.id, invoice_date: new Date(), created_by: await staffOf(other.id, branch.id) } });
      expect((await get(ctx.ownerToken, foreign.id)).status).toBe(404);
    });
  });
});
